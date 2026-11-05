import test from 'node:test';
import assert from 'node:assert/strict';
import {JitAudioClock} from '../src/jit-audio-clock.js';
test('sample clock accepts bounded MKV timestamp rounding without hiding gaps or accumulating drift',()=>{
 const clock=new JitAudioClock(48000,.002);
 for(let i=0;i<10000;i++)clock.push(Math.round(i*1024/48)/1000,1024,48000);
 assert.equal(clock.samples,10240000);assert.ok(clock.maxErrorSeconds<.000501);
 assert.throws(()=>clock.push(clock.samples/48000+.021,1024,48000),/gap\/drift/);
});
test('audio clock preserves nonzero seek origin and refuses invalid rate/sample metadata',()=>{
 const clock=new JitAudioClock(48000,2/48000);clock.push(900.032,1024,48000);clock.push(900.032+1024/48000,512,48000);
 assert.equal(clock.samples,1536);assert.throws(()=>clock.push(900.064,1024,44100),/Invalid/);
});

import {promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execute,ffmpeg,ffprobe} from '../src/prepare-executor.js';
import {AAC_ORIGIN_FILTER,inspectMp4AacOrigin,mp4AacOriginCandidate,verifyMp4AacOrigin} from '../src/mp4-aac-origin.js';
import {jitArguments} from '../src/jit-stream.js';

test('AAC origin proof rejects changed PCM, packet order, skip metadata and other clock patterns',()=>{
 const pcm=Buffer.alloc(3*1024*2*4);pcm.writeFloatLE(.25,8192);
 const packets=Array.from({length:4},(_,i)=>({dts:i*1024,pts:Math.max(i,1)*1024,duration:1024,flags:'K__'}));
 const trace=packets.slice(0,3).map((p,i)=>`n:${i} pts:${p.pts} pts_time:0 fmt:fltp channels:2 chlayout:stereo rate:48000 nb_samples:1024`).join('\n');
 assert.ok(verifyMp4AacOrigin(packets,pcm,trace));
 assert.equal(verifyMp4AacOrigin([{...packets[0],side_data_list:[{skip_samples:1024}]},...packets.slice(1)],pcm,trace),false);
 assert.equal(verifyMp4AacOrigin(packets.map((p,i)=>i===2?{...p,pts:1024}:p),pcm,trace),false);
 assert.equal(verifyMp4AacOrigin(packets,pcm,trace.replace('n:1 pts:1024','n:1 pts:2048')),false);
 pcm.writeFloatLE(.25,4);assert.equal(verifyMp4AacOrigin(packets,pcm,trace),false);
 pcm.fill(0);assert.equal(verifyMp4AacOrigin(packets,pcm,trace),false);
 const args=jitArguments('synthetic.mp4',2989,2,undefined,undefined,undefined,{repairMp4AacOrigin:true});
 assert.equal(args[args.indexOf('-af')+1].startsWith(AAC_ORIGIN_FILTER+',asettb=1/48000,ashowinfo,'),true);
});

test('MP4 ctts overlap is repaired without changing PCM bytes or retiming subsequent AAC frames',async t=>{
 try{await execute(ffmpeg(),['-version']);await execute(ffprobe(),['-version']);}catch{t.skip('FFmpeg and ffprobe required');return;}
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mp4-aac-origin-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const silence=path.join(dir,'silence.aac'),tone=path.join(dir,'tone.aac'),joined=path.join(dir,'joined.aac');
 const clean=path.join(dir,'clean.mp4'),overlap=path.join(dir,'overlap.mp4');
 const run=(args:string[])=>execute(ffmpeg(),['-v','error','-y',...args],{windowsHide:true,timeout:10000});
 await run(['-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-frames:a','1','-c:a','aac',silence]);
 await run(['-f','lavfi','-i','sine=frequency=997:sample_rate=48000:duration=0.5','-ac','2','-c:a','aac',tone]);
 const silent=await fs.readFile(silence),sound=await fs.readFile(tone);
 const adtsLength=(b:Buffer)=>((b[3]&3)<<11)|(b[4]<<3)|(b[5]>>5);
 await fs.writeFile(joined,Buffer.concat([silent.subarray(0,adtsLength(silent)),sound.subarray(adtsLength(sound))]));
 await run(['-i',joined,'-c:a','copy','-use_editlist','0',clean]);
 const buf=await fs.readFile(clean);
 const find=(start:number,end:number,name:string)=>{
  for(let pos=start;pos+8<=end;){
   const size=buf.readUInt32BE(pos);
   assert.ok(size>=8&&pos+size<=end);
   if(buf.toString('ascii',pos+4,pos+8)===name)return {pos,size};
   pos+=size;
  }
  throw Error('Missing synthetic MP4 box '+name);
 };
 const moov=find(0,buf.length,'moov');
 assert.equal(moov.pos+moov.size,buf.length);
 const parents=[moov];
 for(const name of ['trak','mdia','minf','stbl']){
  const last=parents.at(-1)!;
  parents.push(find(last.pos+8,last.pos+last.size,name));
 }
 const stbl=parents.at(-1)!,stsz=find(stbl.pos+8,stbl.pos+stbl.size,'stsz');
 const ctts=Buffer.alloc(32);
 ctts.writeUInt32BE(32);ctts.write('ctts',4);ctts.writeUInt32BE(2,12);ctts.writeUInt32BE(1,16);
 ctts.writeUInt32BE(1024,20);ctts.writeUInt32BE(buf.readUInt32BE(stsz.pos+16)-1,24);
 for(const box of parents)buf.writeUInt32BE(box.size+ctts.length,box.pos);
 const at=stbl.pos+stbl.size;
 await fs.writeFile(overlap,Buffer.concat([buf.subarray(0,at),ctts,buf.subarray(at)]));
 const probe=async(file:string)=>JSON.parse((await execute(ffprobe(),['-v','error','-show_streams','-show_format','-of','json',file])).stdout);
 assert.equal(mp4AacOriginCandidate(await probe(clean)),false);
 assert.equal(mp4AacOriginCandidate(await probe(overlap)),true);
 assert.equal(await inspectMp4AacOrigin(clean),false);
 assert.equal(await inspectMp4AacOrigin(overlap),true);
 const decode=(file:string,af:string)=>execute(ffmpeg(),['-hide_banner','-v','info','-copyts','-i',file,'-af',af,'-c:a','pcm_f32le','-f','f32le','pipe:1'],
  {encoding:'buffer',maxBuffer:1024*1024,timeout:10000});
 const original=await decode(overlap,'ashowinfo');
 const corrected=await decode(overlap,AAC_ORIGIN_FILTER+',ashowinfo');
 assert.deepEqual(corrected.stdout,original.stdout);
 assert.deepEqual(corrected.stdout,(await decode(clean,'ashowinfo')).stdout);
 const clock=(log:Buffer)=>[...log.toString().matchAll(/\bn:\d+ pts:(\d+) pts_time:/g)].map(m=>Number(m[1]));
 const old=clock(original.stderr),actual=clock(corrected.stderr);
 assert.equal(old[0],1024);
 assert.deepEqual(actual,[0,...old.slice(1)]);
 assert.ok(actual.every((p,i)=>p===i*1024));
});
