import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';

const [installArg, caseFile, outputArg, ffmpegDirectory] = process.argv.slice(2);
assert(installArg && caseFile && outputArg, 'Usage: node compare-video-amf.mjs INSTALL CASES.json NEW_RESULT_DIRECTORY [FFMPEG_BIN]');
const install = await fs.realpath(installArg);
const cases = JSON.parse((await fs.readFile(caseFile, 'utf8')).replace(/^\uFEFF/, ''));
const output = path.resolve(outputArg);
await fs.mkdir(output);
const binaryDirectory = ffmpegDirectory ? await fs.realpath(ffmpegDirectory) : path.join(install, 'runtime');
const runtime = tool => path.join(binaryDirectory, `${tool}.exe`);
const importApp = name => import(pathToFileURL(path.join(install, 'app/src', `${name}.js`)));
const {jitArguments} = await importApp('jit-stream');
const {COMMON_AVC_CFR} = await importApp('compatible-container-cfr');
const {hdrNormalizationPlan} = await importApp('hdr-normalization');
const {hdrAmfArguments} = await importApp('hdr-jit-pipeline');
const {inspectHdrWorker} = await import(pathToFileURL(path.join(install, 'hdr-worker.mjs')));
const host = await inspectHdrWorker(install, {ffmpegDirectory:binaryDirectory}, {PT3_FFMPEG: runtime('ffmpeg')}, {gpu:true});
await fs.writeFile(path.join(output, 'host.json'), JSON.stringify(host, null, 2));
const reports = [];
const run = (tool, args) => spawnSync(runtime(tool), args,
  {encoding: 'utf8', timeout: 90000, maxBuffer: 16 << 20, windowsHide: true});

for (const item of cases) {
  assert.match(item.label, /^[a-z0-9-]+$/);
  assert(!reports.some(row => row.label === item.label), 'Duplicate case label');
  const file = await fs.realpath(path.resolve(path.dirname(caseFile), item.path));
  const input = run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]);
  assert.equal(input.status, 0, input.stderr);
  const probe = JSON.parse(input.stdout);
  const v = probe.streams.find(s => s.codec_type === 'video');
  assert(Number(probe.format.duration) >= 8.1, 'Use a sample at least 8.1 seconds long');
  const hdr = ['arib-std-b67', 'smpte2084'].includes(v.color_transfer);
  const plan = hdr ? hdrNormalizationPlan(probe) : undefined;
  assert(!hdr || plan?.highRateInput && plan.amfGeometry, 'Use a progressive 4K 16:9 HLG/PQ sample with AAC stereo');
  assert(probe.streams.some(s => s.codec_type === 'audio'), 'Use samples with audio');
  const high = Number(v.avg_frame_rate.split('/')[0]) / Number(v.avg_frame_rate.split('/')[1]) >= 55;
  const amf = high && v.width === 3840 && v.height === 2160 && v.sample_aspect_ratio === '1:1' &&
    ['h264', 'hevc'].includes(v.codec_name) && ['yuv420p', 'yuv420p10le'].includes(v.pix_fmt) && v.field_order === 'progressive';
  const inputArgs = jitArguments(file, high ? 1407 : 2989, 8, undefined, undefined, undefined,
    {receiverCfr: COMMON_AVC_CFR, avcFrameRate: high ? '60000/1001' : undefined,
      normalizeAudioClock: 2 / 48000, hdrNormalization: plan});
  // For HDR the eligible AMF graph is the v0.6.1 stable reference.
  for (const gpu of hdr ? [true] : amf ? [false, true] : [false]) {
    for (const hardwareEncode of [false, true]) {
      const route = `${gpu ? 'amf' : 'cpu'}-${hardwareEncode ? 'h264-amf' : 'x264'}`;
      let args = inputArgs.slice();
      if (gpu && hdr) args = hdrAmfArguments(args);
      if (gpu && !hdr) {
        const filter = args.indexOf('-vf') + 1;
        const surface = v.pix_fmt === 'yuv420p10le' ? 'p010le' : 'nv12';
        args[filter] = `vpp_amf=w=1920:h=1080:format=${surface},showinfo@amf_surface=checksum=0,hwdownload,format=${surface},` +
          args[filter].replace('scale=1920:1080:flags=lanczos,', '');
        args.splice(args.indexOf('-copyts'), 0, '-hwaccel', 'amf', '-hwaccel_output_format', 'amf');
      }
      if (hardwareEncode) {
        args[args.indexOf('-c:v') + 1] = 'h264_amf';
        args[args.indexOf('-preset')] = '-quality';
        args[args.indexOf('-quality') + 1] = 'quality';
        args.splice(args.indexOf('-x264-params'), 2, '-rc', 'vbr_peak', '-enforce_hrd', '1');
      }
      const saved = path.join(output, `${item.label}-${route}`);
      args[args.length - 1] = saved + '.ts';
      const start = performance.now();
      const transcode = run('ffmpeg', ['-nostats', '-benchmark', ...args]);
      const wall = (performance.now() - start) / 1000;
      await fs.writeFile(saved + '.log', transcode.stderr ?? String(transcode.error));
      const times = /utime=([\d.]+)s stime=([\d.]+)s/.exec(transcode.stderr ?? '');
      const row = {label:item.label, route, exit: transcode.status, wall, cpu: times ? +times[1] + +times[2] : null,
        actualAmfSurface: /showinfo@amf_surface.*\bfmt:amf\b/.test(transcode.stderr ?? ''), passed: false};
      if (transcode.status === 0) {
        const verification = run('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', saved + '.ts']);
        if (verification.status === 0 && !verification.stderr) {
          const info = JSON.parse(verification.stdout);
          const video = info.streams.find(s => s.codec_type === 'video');
          const audio = info.streams.find(s => s.codec_type === 'audio');
          Object.assign(row, {rate: video?.r_frame_rate, frames: +video?.nb_read_frames, audioFrames: +audio?.nb_read_frames,
            duration: +info.format.duration, profile: video?.profile, level: video?.level, colour: video?.color_space});
          row.passed = row.frames === (high ? 480 : 240) && row.audioFrames >= 370 && row.audioFrames <= 380 &&
            Math.abs(row.duration - 8) <= .05 && (!gpu || hdr || row.actualAmfSurface);
          row.sha256 = createHash('sha256').update(await fs.readFile(saved + '.ts')).digest('hex');
        }
      }
      reports.push(row);
      await fs.writeFile(path.join(output, 'runs.json'), JSON.stringify(reports, null, 2));
      console.log(row.label, row.route, row.passed ? 'DECODED' : 'UNCONFIRMED', row.wall.toFixed(2));
    }
  }
}
