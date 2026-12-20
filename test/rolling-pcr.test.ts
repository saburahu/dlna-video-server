import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {variablePcrTs,syntheticTs} from './ts-fixture.js';
import {createPcrBackground} from '../src/pcr-background.js';
import {previewRecording} from '../src/eit-scanner.js';
import {recordingClock,refine,rollingSource} from '../src/rolling-pcr.js';
import {timeSeekSlice,packetTime} from '../src/time-seek.js';
import {pcrIndexCacheStatus} from '../src/pcr-index.js';

test('listing probe precedes full work and never certifies a partial EIT timeline',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'ts-preview-'));
 const media=path.join(root,'media');await fs.mkdir(media);
 const file=path.join(media,'a.ts');
 await fs.writeFile(file,variablePcrTs());
 let done:ReturnType<typeof previewRecording>|undefined;
 const worker=createPcrBackground(path.join(root,'state'),()=>[media],()=>{},{
  free:async()=>10*1024**3,preview:async(source,rate)=>{done=previewRecording(source,rate);await done;}
 });
 t.after(async()=>{await worker.stop();await fs.rm(root,{recursive:true,force:true});});
 await worker.configure({settleMs:0,idleGraceMs:0,readBytesPerSecond:64*1024**2});
 const builds=pcrIndexCacheStatus().builds;
 worker.accept({roots:[media],entries:[{file,stat:await fs.stat(file)}],failedPaths:[]});
 await worker.runOnce();
 assert.equal(worker.status().reason,'listing');
 const info=await done;
 assert.ok(info);assert.equal(info.complete,false);
 assert.equal(info.readBytes,4*1024**2);
 assert.ok(Math.abs(info.durationSeconds!-8)<0.00001);
 worker.accept({roots:[media],entries:[{file,stat:await fs.stat(file)}],failedPaths:[]});
 for(let n=0;n<4;n++)await worker.runOnce();
 assert.equal(worker.status().reason,'listing-complete');
 assert.equal(pcrIndexCacheStatus().builds,builds);
});

test('rolling VBR seek resolves rounded boundaries and both NPT targets',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'ts-seek-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const file=path.join(root,'b.ts'),b=variablePcrTs();
 await fs.writeFile(file,b);
 for(const h of ['npt=1.1-3.7','npt=4-6','npt=7.8-']){
  const c=await recordingClock(file,b.length,256);
  await refine(file,c,5000*192,h,()=>false);
  const s=timeSeekSlice(c,5000*192,h);
  for(const n of [s.firstPacket,s.endPacket])
   assert.ok(Math.abs(packetTime(c,n)-(n<=20000?n/10000:2+(n-20000)*.0003))<.00001);
 }
});

test('PCR loss, restart and backward jump preserve bytes and monotonic local pacing',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'ts-loss-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const file=path.join(root,'c.ts'),b=syntheticTs(120000);
 for(let i=20000;i<32000;i+=100)b[i*188+5]=0;
 b[55000*188+6]^=64;
 await fs.writeFile(file,b);
 const c=await recordingClock(file,b.length,256),stats={bridges:0};
 let n=0,last=-1;
 for await(const chunk of rollingSource(file,c,0,c.packetCount,stats)){
  assert.ok(b.subarray(n*188,n*188+chunk.length).equals(chunk));
  for(let j=0;j<chunk.length;j+=188){
   const sec=packetTime(c,n++);
   assert.ok(sec>last&&Math.abs(sec-(n-1)/5000)<.001);last=sec;
  }
 }
 assert.ok(stats.bridges>=2);assert.equal(n,c.packetCount);
 assert.ok(c.points.length<900);
});
