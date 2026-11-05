// Offline comparison of finite, complete HTTP captures from the existing JIT.
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const mod32 = 2 ** 32;
const pcrWrap = 2 ** 33 * 300;
const maxCaptureBytes = 32 * 2 ** 20;
const forward = (value, previous, modulus) => (value - previous + modulus) % modulus;
const summary = values => ({min: Math.min(...values), max: Math.max(...values), count: values.length});

export function unwrapContentPackets(body, packetsPerBlock) {
  const ts = [], clocks = [], blocks = [];
  let elapsed = 0, previous;
  for (let offset = 0; offset < body.length;) {
    assert.ok(offset + 14 <= body.length, 'Truncated Content Packet header');
    assert.ok(body.subarray(offset, offset + 10).every(byte => byte === 0), 'Content Packet prefix');
    const length = body.readUInt32BE(offset + 10), end = offset + 14 + length;
    assert.ok(length > 0 && length % 192 === 0 && length <= packetsPerBlock * 192 && end <= body.length, 'Content Packet size');
    if (end < body.length) assert.equal(length, packetsPerBlock * 192, 'Short non-final Content Packet');
    for (let i = offset + 14; i < end; i += 192) {
      const raw = body.readUInt32BE(i);
      if (previous !== undefined) {
        const delta = forward(raw, previous, mod32);
        assert.ok(delta > 0 && delta < 2700000, 'TTS progression');
        elapsed += delta;
      }
      previous = raw;
      clocks.push(elapsed);
      ts.push(body.subarray(i + 4, i + 192));
    }
    blocks.push({end, media: elapsed / 27000000});
    offset = end;
  }
  assert.ok(ts.length, 'Empty response body');
  return {ts, clocks, blocks};
}

export function presentationIntervals(pts, exact) {
  assert.ok(pts.length > 2 && pts.every(Number.isSafeInteger), 'Presentation evidence');
  const deltas = pts.slice(1).map((point, i) => point - pts[i]);
  assert.ok(deltas.every(delta => delta >= 2989), 'Output violates AVC removal spacing');
  if (exact) assert.ok(deltas.every(delta => delta === 3003), 'Output violates 3003-tick CFR');
  return {distinctTicks: [...new Set(deltas)].sort((a,b) => a-b), ...summary(deltas)};
}

export function avcAccessUnits(es) {
  const types = [...es.toString('latin1').matchAll(/\x00\x00\x01([\s\S])/g)].map(match => match[1].charCodeAt(0) & 31);
  let headers = new Set(), units = 0, idrs = 0, pictures = 0, hasVcl = false;
  let first;
  for (const type of types) {
    if (type === 9) { units++; headers = new Set(); hasVcl = false; continue; }
    if (type === 7 || type === 8) headers.add(type);
    if (type !== 1 && type !== 5) continue;
    first ??= type;
    if (hasVcl) continue;
    assert.ok(units > 0, 'Missing AUD before picture');
    if (type === 5) {
      assert.ok(headers.has(7) && headers.has(8), 'IDR lacks preceding SPS/PPS within AU');
      idrs++;
    }
    hasVcl = true;
    pictures++;
  }
  assert.equal(first, 5, 'First VCL is not IDR');
  assert.ok(units > 0 && idrs > 0 && pictures === units, 'Missing AVC access units');
  return {units, idrs};
}

export async function auditCapture(spec, body, {ffmpeg, ffprobe, compiled}) {
  assert.ok(body.length <= maxCaptureBytes, 'Use a finite capture no larger than 32 MiB');
  assert.ok(['avc-cfr', 'avc-retained', 'mpeg2'].includes(spec.mode), 'Explicit output contract required');
  assert.ok([1,2].includes(spec.audioTracks), 'Explicit audio count required');
  const mpeg2 = spec.mode === 'mpeg2';
  const load = name => import(pathToFileURL(path.join(compiled, name + '.js')).href);
  const {TsStabilityAudit} = await load('ts-stability-audit');
  const {readPcr} = await load('core');
  const {ENCODE_RECIPE} = await load('prepare-executor');
  const {MPEG2_JIT_FEATURES,MPEG2_BLOCK_PACKETS,MPEG2_MEDIA_SHIFT} = await load('mpeg2-jit-target');
  const {JIT_FEATURES} = await load('jit-server');
  const features = mpeg2 ? MPEG2_JIT_FEATURES : JIT_FEATURES;
  const mime = 'video/vnd.dlna.mpeg-tts';
  assert.equal(spec.status,200);
  assert.equal(spec.headStatus,200);
  assert.equal(spec.headBytes,0);
  assert.equal(spec.protocolInfo,`http-get:*:${mime}:${features}`);
  for (const [key,value] of [['content-type',mime],['contentfeatures.dlna.org',features],['accept-ranges','none']]) {
    assert.equal(spec.head[key],value);
    assert.equal(spec.get[key],value);
  }
  const npt = /^npt=(\d+\.\d+)-(\d+\.\d+)\/(\d+\.\d+)$/.exec(spec.get['timeseekrange.dlna.org'] ?? '');
  assert.ok(npt, 'Invalid TimeSeekRange');
  assert.equal(spec.head['timeseekrange.dlna.org'], npt[0], 'HEAD/GET TimeSeekRange mismatch');
  assert.equal(spec.get['transfer-encoding'],'chunked');
  assert.equal(spec.get['content-length'],undefined);
  const {ts,clocks,blocks} = unwrapContentPackets(body,mpeg2 ? MPEG2_BLOCK_PACKETS : ENCODE_RECIPE.blockBytes/192);
  const video = mpeg2 ? 320 : 256, audio = mpeg2 ? 321 : 257, pmt = mpeg2 ? 257 : 4096;
  const audits = Array.from({length:spec.audioTracks}, (_,i) => new TsStabilityAudit({video,pmt,pcr:256,audio:audio+i}));
  const pcr = [];
  ts.forEach((packet,i) => {
    for (const a of audits) a.feed(packet,i);
    const raw = readPcr(packet,0);
    if (raw !== null) {
      assert.equal(((packet[1] & 31) << 8) | packet[2],256);
      if (pcr.length) {
        const prev = pcr.at(-1), delta = forward(raw, prev.raw, pcrWrap);
        assert.ok(delta > 0 && delta <= 51 * 27000,'PCR interval');
        assert.ok(Math.abs(delta - (clocks[i] - clocks[prev.i])) <= 1, 'TTS/PCR anchor mismatch');
      }
      pcr.push({i,raw});
    }
  });
  const stability = audits.map(a => a.finish());
  for (const a of stability) {
    for (const key of ['malformed','tei','scrambled','ccErrors','crcErrors','pcrBackwards','audioPtsGaps','audioInvalid','signalledDiscontinuities']) assert.equal(a.counts[key],0,key);
    for (const key of ['pat','pmt','pcr','videoPes','audioPes']) assert.ok(Number.isInteger(a.first[key]),`Missing ${key}`);
    assert.ok(a.first.pat < a.first.videoPes && a.first.pmt < a.first.videoPes, 'Missing startup PSI before video PES');
  }
  assert.ok(pcr.length > 2);
  let maxTtsInterpolationErrorTicks = 0;
  for (let n=1; n<pcr.length; n++) {
    const left=pcr[n-1],right=pcr[n],span=forward(right.raw,left.raw,pcrWrap);
    for (let i=left.i+1; i<right.i; i++) {
      const expected=span*(i-left.i)/(right.i-left.i);
      maxTtsInterpolationErrorTicks=Math.max(maxTtsInterpolationErrorTicks,Math.abs(clocks[i]-clocks[left.i]-expected));
    }
  }
  assert.ok(maxTtsInterpolationErrorTicks<=1.000001,'TTS interpolation disagrees with surrounding PCRs');
  const work = mkdtempSync(path.join(tmpdir(),'jit-output-audit-'));
  const file = path.join(work,'http.ts');
  try {
    writeFileSync(file,Buffer.concat(ts));
    const run = (bin,args) => execFileSync(bin,args,{windowsHide:true,timeout:60000,maxBuffer:24*2**20});
    const probe = args => JSON.parse(run(ffprobe,['-v','error',...args,'-of','json',file]));
    const programs = probe(['-show_programs']).programs;
    assert.equal(programs.length,1);
    const program = programs[0], v = program.streams.find(s => s.codec_type === 'video');
    assert.equal(program.pmt_pid,pmt);
    assert.equal(program.pcr_pid,256);
    assert.equal(v.codec_name,mpeg2?'mpeg2video':'h264');
    assert.deepEqual([Number(v.id),v.profile,v.level,v.width,v.height,v.pix_fmt],mpeg2?[320,'Main',4,1440,1080,'yuv420p']:[256,'Main',40,1920,1080,'yuv420p']);
    const a = program.streams.filter(s => s.codec_type === 'audio');
    assert.deepEqual(a.map(s => [Number(s.id),s.codec_name,Number(s.sample_rate),s.channels]),Array.from({length:spec.audioTracks},(_,i)=>[audio+i,'aac',48000,2]));
    const packets = probe(['-show_packets','-show_entries','packet=stream_index,pts,dts,flags,size']).packets;
    const dts = stream => {
      const rows = packets.filter(p => p.stream_index === stream.index);
      assert.ok(rows.length && rows.every((p,i) => Number.isSafeInteger(p.pts) && Number.isSafeInteger(p.dts) && (!i || p.dts > rows[i-1].dts)), 'Decode-order timestamps');
      return rows;
    };
    const videoPackets = dts(v);
    if (!mpeg2) assert.ok(videoPackets.every(p=>p.dts===p.pts),'Unexpected AVC reorder');
    const audioPackets = a.map(dts);
    const frames = probe(['-select_streams','v:0','-show_frames','-show_entries','frame=pts,key_frame,pict_type,interlaced_frame']).frames;
    assert.equal(frames[0].key_frame,1);
    assert.ok(mpeg2 || frames.every(f=>f.interlaced_frame===0&&f.pict_type!=='B'));
    const cadence = presentationIntervals(frames.map(f=>f.pts),spec.mode!=='avc-retained');
    const rap = mpeg2 ? stability[0].first : avcAccessUnits(run(ffmpeg,['-nostdin','-v','error','-i',file,'-map','0:v:0','-c:v','copy','-f','h264','-']));
    if (mpeg2) for (const name of ['sequence','gop','iPicture']) assert.ok(Number.isInteger(rap[name]),name);
    const trace = spawnSync(ffmpeg,['-nostdin','-v','info','-i',file,'-map','0:v:0','-frames:v','1','-c:v','copy','-bsf:v','trace_headers','-f','null','-'],{windowsHide:true,timeout:30000,maxBuffer:4*2**20,encoding:'utf8'});
    assert.equal(trace.status,0,trace.stderr?.slice(-1000));
    const fields = mpeg2 ? ['closed_gop','progressive_sequence','bit_rate_value','vbv_buffer_size_value'] : ['profile_idc','level_idc','frame_mbs_only_flag','max_num_ref_frames','num_units_in_tick','time_scale','fixed_frame_rate_flag','nal_hrd_parameters_present_flag','bit_rate_scale','bit_rate_value_minus1[0]','cpb_size_scale','cpb_size_value_minus1[0]'];
    const syntax = Object.fromEntries(fields.map(name=>{
      const escaped = name.replace(/[\[\]]/g,'\\$&');
      return [name,[...new Set([...trace.stderr.matchAll(new RegExp('\\s'+escaped+'\\s+[01]+\\s+=\\s+(\\d+)','g'))].map(m=>Number(m[1])))]];
    }));
    if (!mpeg2) {
      for (const [name,value] of Object.entries({profile_idc:77,level_idc:40,frame_mbs_only_flag:1,max_num_ref_frames:1,nal_hrd_parameters_present_flag:1})) {
        assert.deepEqual(syntax[name],[value],`Unexpected AVC syntax: ${name}`);
      }
    }
    const shift = mpeg2 ? MPEG2_MEDIA_SHIFT : ENCODE_RECIPE.commonShiftTicks;
    const firstVideo = (frames[0].pts-shift)/90000;
    const firstAudio = audioPackets.map(rows=>(rows[0].pts-shift)/90000);
    assert.ok(firstVideo >= Number(npt[1])-.003 && firstVideo < Number(npt[2]),'Video outside advertised range');
    assert.ok(Math.abs(Math.max(0,Math.min(firstVideo,...firstAudio))-Number(npt[1]))<=.064,'Advertised start vs A/V');
    assert.ok((frames.at(-1).pts-shift)/90000<Number(npt[2])+.003,'Video beyond requested end');
    run(ffmpeg,['-nostdin','-v','error','-xerror','-i',file,'-map','0:v','-map','0:a','-fps_mode','passthrough','-f','null','-']);
    let at = 0;
    const arrivals = spec.arrivals ?? [];
    const leads = blocks.flatMap(block => {
      while (at < arrivals.length && arrivals[at].bytes < block.end) at++;
      return at < arrivals.length && arrivals[at].seconds >= 3 ? [block.media-arrivals[at].seconds] : [];
    });
    return {mode:spec.mode,cadence,firstVideo,firstAudio,firstDtsMinusPcrMs:(forward(videoPackets[0].dts-pcr[0].raw/300,2**32,2**33)-2**32)/90,maxTtsInterpolationErrorTicks,rap,syntax,video:v,audio:a.map(s=>Number(s.id)),gopTicks:frames.filter(f=>f.key_frame===1).map(f=>f.pts),maxVideoAuBytes:Math.max(...videoPackets.map(p=>p.size)),clientLead:leads.length?summary(leads):null,stability,sha256:createHash('sha256').update(body).digest('hex')};
  } finally { rmSync(work,{recursive:true,force:true}); }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const [specPath,bodyPath] = process.argv.slice(2);
  assert.ok(specPath && bodyPath, 'Usage: node tools/verify-jit-output.mjs capture.json body.bin');
  assert.ok(statSync(bodyPath).size <= maxCaptureBytes, 'Use a finite capture no larger than 32 MiB');
  const result = await auditCapture(JSON.parse(readFileSync(specPath,'utf8')),readFileSync(bodyPath),{
    compiled:path.resolve(import.meta.dirname,'../dist/src'),ffmpeg:process.env.PT3_FFMPEG??'ffmpeg',ffprobe:process.env.PT3_FFPROBE??'ffprobe',
  });
  console.log(JSON.stringify(result,null,2));
}
