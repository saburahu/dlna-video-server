import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {promises as fs} from 'node:fs';
import {openMediaIndex} from '../src/media-catalog-index.js';
import {createCatalogBackground} from '../src/catalog-background.js';
import {createExperimentalCatalog} from '../src/experimental-catalog.js';
import {browseDIDL} from '../src/upnp.js';
import {profiles} from '../src/core.js';

const probe={format:{duration:'1800',format_name:'matroska'},streams:[{codec_type:'video',codec_name:'hevc',profile:'Main',level:123,width:1920,height:1080,pix_fmt:'yuv420p',field_order:'progressive'},{codec_type:'audio',codec_name:'aac',sample_rate:'48000',channels:2}]};
test('5000 asynchronous metadata transitions: bounded SQL queue, restart/cache reuse and zero Browse probes',async t=>{
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'catalog-jobs-')),media=path.join(root,'media'),directory=path.join(root,'cache');
 await fs.mkdir(media);await fs.mkdir(directory);await fs.writeFile(path.join(directory,'automatic.json'),JSON.stringify({enabled:true,scanIntervalMs:3600000}));
 await Promise.all(Array.from({length:5000},(_,i)=>fs.writeFile(path.join(media,`日本語-${String(i).padStart(5,'0')}.mkv`),'fixture')));
 let calls=0,details=0,active=0,max=0;
 const headers=new Set<string>(),observed=new Set<string>();
 const start=()=>createCatalogBackground(directory,()=>[media],()=>{},{
  probe:async(_dir,fp)=>{
   calls++;headers.add(fp.path);max=Math.max(max,++active);
   await Promise.resolve();active--;
   return {probe,cacheHit:calls%2===0};
  },
  observeCadence:async file=>{
   details++;observed.add(file);max=Math.max(max,++active);
   await Promise.resolve();active--;
   return {version:1,cadence:'unknown',frames:0,spanSeconds:0};
  }
 });
 let jobs=start();
 let browseProbeStarts=0;
 const catalog=createExperimentalCatalog(directory,()=>{},()=>[media],{
  inspect:async()=>{browseProbeStarts++;throw Error('Unexpected synchronous Browse probe');}
 });
 let db=await openMediaIndex(directory);
 t.after(async()=>{await jobs.stop();await catalog.closeIndex();db.close();await fs.rm(root,{recursive:true,force:true});});
 const began=performance.now();await jobs.runOnce();assert.equal(jobs.status().queued,5000);
 const first=db.page(0,1).entries[0];
 assert.equal(first.probeStatus,'pending');assert.equal(first.durationSeconds,1800);
 assert.ok(first.metadata);assert.equal(details,0);
 const before=calls,at=performance.now();const page=await catalog.browse({objectId:'experimental',start:2500,count:125,metadata:false},'', 'http://test',m=>browseDIDL('0',0,0,[],'http://test',profiles.standard,m));
 assert.equal(page?.numberReturned,125);assert.equal(calls,before);assert.equal(browseProbeStarts,0);
 const browseMs=performance.now()-at;
 await Promise.all([jobs.runOnce(),jobs.runOnce(),jobs.runOnce()]);assert.equal(max,1);
 // Bound both loops even if the queue stops advancing.
 for(let i=calls;i<5000;i++)await jobs.runOnce();
 assert.equal(headers.size,5000);assert.equal(calls,5000);assert.equal(details,0);
 assert.equal(db.nextHeader(),undefined);assert.equal(db.probeQueue(),5000);
 const simulatedCacheHits=jobs.status().cacheHits;
 assert.equal(simulatedCacheHits,2500);
 let reuses=0;
 async function restart(){
  reuses+=jobs.status().headerReuses;
  await jobs.stop();await catalog.closeIndex();db.close();
  db=await openMediaIndex(directory);jobs=start();
 }
 await restart();
 for(let i=0;i<2500;i++)await jobs.runOnce();
 assert.equal(db.probeQueue(),2500);assert.equal(details,2500);assert.equal(calls,5000);
 await restart();
 for(let i=0;i<2500;i++)await jobs.runOnce();
 assert.equal(db.nextProbe(),undefined);assert.equal(db.get(first.objectId)?.probeStatus,'ready');
 await restart();await jobs.runOnce();
 assert.equal(jobs.status().queued,0);assert.equal(calls,5000);assert.equal(reuses,5000);
 assert.equal(details,5000);assert.equal(observed.size,5000);assert.equal(max,1);
 console.log('CATALOG_METADATA_5000 '+JSON.stringify({elapsedMs:performance.now()-began,browseMs,initialQueue:5000,
  maxConcurrent:max,calls,details,reuses,simulatedCacheHits,restartQueue:jobs.status().queued,browseProbeStarts}));
 const file=first.path;
 await fs.appendFile(file,'changed');await jobs.runOnce(true);
 assert.equal(db.find(file)?.objectId,first.objectId);
 assert.notEqual(db.find(file)?.analysisKey,first.analysisKey);
 assert.equal(calls,5001);assert.equal(details,5001);assert.equal(db.probeQueue(),0);

});

test('failed probe retry budget, source changes, deletion, busy pause and cancellation are isolated',async t=>{
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'catalog-job-errors-')),media=path.join(root,'media'),directory=path.join(root,'cache');await fs.mkdir(media);await fs.mkdir(directory);
 const file=path.join(media,'source.mp4');await fs.writeFile(file,'original');await fs.writeFile(path.join(directory,'automatic.json'),JSON.stringify({enabled:true}));
 const db=await openMediaIndex(directory);let busy=true,calls=0;
 const worker=createCatalogBackground(directory,()=>[media],()=>{},{busy:()=>busy,probe:async()=>{calls++;throw Error('broken header');}});
 t.after(async()=>{await worker.stop();db.close();await fs.rm(root,{recursive:true,force:true});});
 await worker.runOnce();assert.equal(calls,0);busy=false;await worker.runOnce();assert.equal(calls,1);await worker.runOnce();assert.equal(calls,1);assert.equal(db.find(file)?.probeStatus,'failed');
 await fs.appendFile(file,'changed');await worker.runOnce(true);assert.equal(calls,2);
 await fs.unlink(file);await worker.runOnce(true);assert.equal(db.find(file)?.availability,'missing');assert.equal(worker.status().queued,0);await worker.stop();
 await fs.writeFile(file,'returned');const cancelling=createCatalogBackground(directory,()=>[media],()=>{},{probe:async(_d,_f,signal)=>new Promise((_r,reject)=>signal!.addEventListener('abort',()=>reject(Error('aborted')),{once:true}))});
 const running=cancelling.runOnce();while(!cancelling.status().active)await new Promise(r=>setTimeout(r,5));await cancelling.stop();await running;assert.equal(cancelling.status().active,0);assert.equal(db.find(file)?.probeStatus,'pending');
});

test('catalog refresh publishes observed cadence once for old conflicting source metadata', async t => {
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'catalog-display-rate-'));
 const media=path.join(root,'media'),directory=path.join(root,'cache');
 await fs.mkdir(media);
 const file=path.join(media,'source.mkv');
 await fs.writeFile(file,'synthetic fixture');
 const db=await openMediaIndex(directory);
 await fs.writeFile(path.join(directory,'automatic.json'),JSON.stringify({enabled:true}));
 await db.scan([media],directory);
 const original=db.find(file)!;
 const metadata=structuredClone(probe);
 Object.assign(metadata.streams[0],{avg_frame_rate:'120000/1001',r_frame_rate:'24000/1001'});
 db.setMetadata(original.objectId,original,metadata,1800);
 let observations=0;
 const worker=createCatalogBackground(directory,()=>[media],()=>{},{
  probe:async()=>({probe:metadata,cacheHit:true}),
  observeCadence:async()=>{observations++;return {version:1,cadence:'low',frames:96,spanSeconds:3.96};},
 });
 t.after(async()=>{await worker.stop();db.close();await fs.rm(root,{recursive:true,force:true});});
 const revision=db.updateId;
 await worker.runOnce();
 const updated=db.find(file)!;
 assert.equal(updated.objectId,original.objectId);
 assert.deepEqual((updated.metadata as {displayCadence:unknown}).displayCadence,{version:1,cadence:'low',frames:96,spanSeconds:3.96});
 assert.ok(db.updateId>revision);
 assert.equal(observations,1);
 db.queueCadenceRefresh();
 assert.equal(db.probeQueue(),0);
});

test('playback observes a pending source ahead of the worker and shares HEAD/GET waiters',async t=>{
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'cadence-demand-')),media=path.join(root,'media'),directory=path.join(root,'cache');
 await fs.mkdir(media);const db=await openMediaIndex(directory);
 const a=path.join(media,'a.mkv'),b=path.join(media,'b.mkv');
 for(const file of [a,b])await fs.writeFile(file,'fixture');
 await fs.writeFile(path.join(directory,'automatic.json'),JSON.stringify({enabled:true}));
 await db.scan([media],directory);
 for(const file of [a,b]){const r=db.find(file)!;db.setMetadata(r.objectId,r,probe,1800);}
 const source=db.find(b)!;
 let release!:()=>void;
 const gate=new Promise<void>(r=>release=r),started:string[]=[];
 let active=0,max=0;
 const worker=createCatalogBackground(directory,()=>[media],()=>{},{
  probe:async()=>({probe,cacheHit:true}),
  observeCadence:async(file,signal)=>{
   started.push(file);max=Math.max(max,++active);
   try{
    if(file===a)await new Promise<void>((_,reject)=>signal!.addEventListener('abort',()=>reject(signal!.reason),{once:true}));
    else await gate;
    return {version:1,cadence:'low',frames:96,spanSeconds:3.9};
   }finally{active--;}
  },
 });
 t.after(async()=>{release();await worker.stop();db.close();await fs.rm(root,{recursive:true,force:true});});
 const bg=worker.runOnce();
 const wait=async(pred:()=>boolean)=>{for(let i=0;i<100&&!pred();i++)await new Promise(r=>setTimeout(r,10));assert.ok(pred());};
 await wait(()=>started.length===1);
 const first=worker.prioritize(db,source),second=worker.prioritize(db,source);
 await wait(()=>started.length===2);
 assert.deepEqual(started,[a,b]);assert.equal(max,1);
 const processing=worker.cadenceProgress(db);assert.equal(processing.processing,1);assert.equal(processing.pending,1);assert.equal(processing.priorityActive,true);
 release();
 const [x,y]=await Promise.all([first,second]);await bg;
 assert.deepEqual(x,y);assert.equal(x?.cadence,'low');assert.equal((await worker.prioritize(db,source))?.cadence,'low');
 assert.equal(started.length,2);assert.equal(worker.cadenceProgress(db).completed,1);
 await fs.appendFile(b,'change');await worker.scanNow();
 await assert.rejects(worker.prioritize(db,source),/Catalog source changed/);
 assert.equal(worker.cadenceProgress(db).completed,0);
});


test('observed failure cools down, retries once and persists a terminal fallback',async t=>{
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'cadence-retry-')),media=path.join(root,'media'),directory=path.join(root,'cache');
 await fs.mkdir(media);const db=await openMediaIndex(directory);
 const file=path.join(media,'source.mkv');await fs.writeFile(file,'fixture');await db.scan([media],directory);
 const r=db.find(file)!;db.setMetadata(r.objectId,r,probe,1800);
 let calls=0;
 const worker=createCatalogBackground(directory,()=>[media],()=>{},{
  observeCadence:async()=>{calls++;return {version:1,cadence:'unknown',frames:0,spanSeconds:0,failure:'timeout'};},
 });
 t.after(async()=>{await worker.stop();db.close();await fs.rm(root,{recursive:true,force:true});});
 await assert.rejects(worker.prioritize(db,db.find(file)!),/retry pending/);
 assert.equal(worker.cadenceProgress(db).timeout,1);
 await assert.rejects(worker.prioritize(db,db.find(file)!),/cooling down/);
 assert.equal(calls,1);
 const failed=db.find(file)!,m=failed.metadata as {displayCadence:{retryAfter:number}};
 db.setMetadata(failed.objectId,failed,{...m,displayCadence:{...m.displayCadence,retryAfter:Date.now()-1}},1800);
 assert.equal((await worker.prioritize(db,db.find(file)!))?.failure,'timeout');
 assert.equal((await worker.prioritize(db,db.find(file)!))?.retryAfter,undefined);
 assert.equal(calls,2);assert.equal(worker.cadenceProgress(db).timeout,1);assert.equal(worker.cadenceProgress(db).completed,0);
});

test('foreground playback retries a cold cadence timeout without another request',async t=>{
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'cadence-foreground-retry-')),media=path.join(root,'media'),directory=path.join(root,'cache');
 await fs.mkdir(media);const db=await openMediaIndex(directory);
 const file=path.join(media,'source.mkv');await fs.writeFile(file,'fixture');await db.scan([media],directory);
 const row=db.find(file)!;db.setMetadata(row.objectId,row,probe,1800);
 const limits:(number|undefined)[]=[];
 const worker=createCatalogBackground(directory,()=>[media],()=>{},{
  observeCadence:async(_source,_signal,_frames,limit)=>{
   limits.push(limit);
   return limits.length===1?{version:1,cadence:'unknown',frames:0,spanSeconds:0,failure:'timeout'}:{version:1,cadence:'low',frames:96,spanSeconds:3.8};
  },
 });
 t.after(async()=>{await worker.stop();db.close();await fs.rm(root,{recursive:true,force:true});});
 const measured=await worker.prioritize(db,db.find(file)!,new AbortController().signal);
 assert.equal(measured?.cadence,'low');
 assert.deepEqual(limits,[6000,6000]);
 assert.equal((await worker.prioritize(db,db.find(file)!))?.cadence,'low');
 assert.equal(limits.length,2);
});

test('deferred headers survive cancellation, retry and foreground races but not stale versions or source changes',async t=>{
 const root=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'header-restart-'));
 const media=path.join(root,'media'),dir=path.join(root,'index');
 await fs.mkdir(media);
 for(let i=0;i<20;i++)await fs.writeFile(path.join(media,i+'.mkv'),'stat only');
 const db=await openMediaIndex(dir);
 await fs.writeFile(path.join(dir,'automatic.json'),JSON.stringify({enabled:true}));
 let headers=0,attempts=0,completed=0;
 let mode:'cancel'|'fail'|'share'|'finish'='cancel';
 let release!:()=>void;
 const start=()=>createCatalogBackground(dir,()=>[media],()=>{},{
  probe:async()=>{headers++;return {probe,cacheHit:false};},
  observeCadence:async(_file,signal)=>{
   attempts++;
   if(mode==='cancel')await new Promise<void>((_,reject)=>signal!.addEventListener('abort',()=>reject(signal!.reason),{once:true}));
   if(mode==='fail')throw Error('temporary observation failure');
   if(mode==='share')await new Promise<void>(resolve=>{release=resolve;});
   completed++;
   return {version:1,cadence:'low',frames:96,spanSeconds:3.9};
  }
 });
 let worker=start();
 t.after(async()=>{release?.();await worker.stop();db.close();await fs.rm(root,{recursive:true,force:true});});
 for(let i=0;i<20;i++)await worker.runOnce();
 assert.equal(headers,20);assert.equal(attempts,0);
 const first=db.nextProbe()!;
 assert.equal(first.probeAttempts,0);
 await worker.stop();worker=start();
 const running=worker.runOnce();
 for(let i=0;i<200&&!attempts;i++)await new Promise(r=>setTimeout(r,5));
 assert.equal(attempts,1);await worker.stop();await running;
 assert.equal(db.get(first.objectId)?.probeStatus,'pending');
 assert.equal(db.get(first.objectId)?.probeAttempts,0);
 mode='fail';worker=start();await worker.runOnce();
 const failed=db.get(first.objectId)!;
 assert.equal(failed.probeStatus,'failed');assert.equal(failed.probeAttempts,1);
 assert.equal(headers,20);
 mode='share';
 const a=worker.prioritize(db,failed),b=worker.prioritize(db,failed);
 await worker.runOnce();release();await Promise.all([a,b]);
 assert.equal(attempts,3);assert.equal(completed,1);assert.equal(headers,20);
 const ready=db.get(first.objectId)!;
 assert.equal(ready.probeStatus,'ready');assert.ok(!('deferredHeaderVersion' in (ready.metadata as object)));
 mode='finish';
 const old=db.nextProbe()!;
 db.setMetadata(old.objectId,old,{...old.metadata!,colorMetadataVersion:1},1800,true);
 await worker.runOnce();
 assert.equal(headers,21);assert.equal(db.get(old.objectId)?.probeStatus,'ready');
 const changed=db.nextProbe()!;
 await fs.appendFile(changed.path,'new revision');
 await worker.runOnce(true);
 assert.equal(headers,22);
 assert.notEqual(db.get(changed.objectId)?.analysisKey,changed.analysisKey);
 assert.equal(db.get(changed.objectId)?.probeStatus,'pending');
 for(let i=0;i<18;i++)await worker.runOnce();
 assert.equal(headers,22);assert.equal(completed,20);assert.equal(db.probeQueue(),0);
});
