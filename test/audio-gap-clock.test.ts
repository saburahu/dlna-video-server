import assert from 'node:assert/strict';
import test from 'node:test';
import {avcAudioNormalization,AvcInputAudioAudit,recoverableAudioOpening} from '../src/jit-audio-clock.js';
import {execute,ffmpeg} from '../src/prepare-executor.js';

test('native audio audit distinguishes rounding, gaps, overlaps and clock resets',()=>{
 const audit=new AvcInputAudioAudit(2/44100);
 audit.push(0,0,44100,1024);
 audit.push(1,1025,44100,1024);
 audit.push(2,2042,44100,1024);
 audit.push(3,3360,44100,1024);
 assert.deepEqual([audit.gaps,audit.overlaps],[1,1]);
 assert.throws(()=>audit.push(4,3000,44100,1024),/restarted or reversed/);
 assert.throws(()=>audit.push(4,50000,44100,1024),/live repair window/);
 assert.equal(recoverableAudioOpening('0,1024\n1017,1024',44100,'1/44100'),true);
 assert.equal(recoverableAudioOpening('0,1024\n900000,1024',44100,'1/44100'),false);
});

test('FFmpeg AVC normalization leaves continuous PCM intact and fills a real PTS gap',async t=>{
 try{await execute(ffmpeg(),['-version']);}catch{t.skip('FFmpeg required');return;}
 const run=(rate:number,filter:string)=>execute(ffmpeg(),['-nostdin','-hide_banner','-v','info','-copyts','-f','lavfi','-i',`sine=frequency=440:sample_rate=${rate}:duration=0.1`,
  '-af',filter,'-c:a','pcm_f32le','-f','f32le','pipe:1'],{windowsHide:true,encoding:'buffer',maxBuffer:512*1024,timeout:10000});
 const shape='aformat=sample_fmts=fltp:channel_layouts=stereo,asettb=1/sr';
 const raw=await run(48000,shape);
 const repair=avcAudioNormalization(2/48000);
 const normal=await run(48000,shape+','+repair);
 assert.ok(raw.stdout.equals(normal.stdout),'Continuous samples changed');
 const padded=await run(48000,shape+",asetpts='PTS+746*gte(N,1024)',"+repair);
 const split=1024*8;
 assert.ok(padded.stdout.equals(Buffer.concat([raw.stdout.subarray(0,split),Buffer.alloc(746*8),raw.stdout.subarray(split)])),'PTS gap should insert exact silence');
 const clean44=await run(44100,shape+','+avcAudioNormalization(2/44100));
 const overlap=await run(44100,shape+",asetpts='PTS-7*gte(N,1024)',"+avcAudioNormalization(2/44100));
 assert.ok(Math.abs((clean44.stdout.length-overlap.stdout.length)/8-7*48000/44100)<=1,'Only the overlapping interval should be removed');
});
