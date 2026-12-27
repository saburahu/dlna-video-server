import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {catalogSourceKey,INDEX_FILE,openMediaIndex} from '../src/media-catalog-index.js';
import {createCatalogBackground} from '../src/catalog-background.js';

test('batch import publishes visible headers first and allows immediate priority playback before cadence sweep',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'catalog-priority-'));
 const directory=path.join(root,'cache'),media=path.join(root,'sources');
 await fs.mkdir(media);
 const index=await openMediaIndex(directory);
 await fs.writeFile(path.join(directory,'automatic.json'),JSON.stringify({enabled:true}));
 const probe={format:{duration:'60',format_name:'mov,mp4'},streams:[
  {codec_type:'video',codec_name:'h264',width:1920,height:1080,pix_fmt:'yuv420p',field_order:'progressive'},
  {codec_type:'audio',codec_name:'aac',sample_rate:'48000',channels:2}]};
 let changeDuringProbe=false;
 let headers=0,observations=0,busy=false;
 const worker=createCatalogBackground(directory,()=>[media],()=>{},{
  busy:()=>busy,
  probe:async(_,fp)=>{headers++;if(changeDuringProbe)await fs.appendFile(fp.path,"changed");return {probe,cacheHit:false}},
  observeCadence:async()=>{observations++;return {version:1,cadence:'low',frames:96,spanSeconds:3.2}}
 });
 t.after(async()=>{await worker.stop();index.close();await fs.rm(root,{recursive:true,force:true})});
 await worker.scanNow();
 // Only the stat identity matters here. No video fixtures or encoder calls.
 const db=new DatabaseSync(path.join(directory,INDEX_FILE));
 try{
  const insert=db.prepare("INSERT INTO media(id,path_key,source_path,root,filename,container,size,mtime,analysis_key,availability,indexed_at,updated_at) VALUES(?,?,?,?,?,'mp4',?,?,?,'available','now','now')");
  for(let i=0;i<20;i++){
   const file=path.join(media,i+'.txt');
   await fs.writeFile(file,'stat');
   const {size,mtimeMs}=await fs.stat(file);
   insert.run('entry'+i,file,file,media,path.basename(file),size,mtimeMs,catalogSourceKey({path:file,size,mtimeMs}));
  }
 }finally{db.close()}
 const late=worker.beginPage('tv');
 late(['entry2']);
 worker.beginPage('player')(['entry18','entry19']);
 worker.beginPage('tv')(['deleted','entry19','entry17','entry19']);
 late(['entry1']);
 assert.equal(headers,0);
 busy=true;await worker.runOnce();assert.equal(headers,0);busy=false;
 await worker.runOnce();
 const row=index.get('entry19')!;
 assert.equal(row.durationSeconds,60);assert.equal(row.probeStatus,'pending');
 assert.equal(headers,1);assert.equal(observations,0);
 await Promise.all([worker.prioritize(index,row),worker.prioritize(index,row)]);
 assert.equal(observations,1);assert.equal(index.get('entry19')?.probeStatus,'ready');
 await worker.runOnce();
 assert.equal(index.get('entry18')?.durationSeconds,60);
 const oldMetadata=worker.beginPage('tv',true);
 worker.beginPage('tv',true)(['entry16']);
 oldMetadata(['entry15']);
 await worker.runOnce();
 assert.equal(index.get('entry16')?.durationSeconds,60);
 for(let i=0;i<17;i++)await worker.runOnce();
 assert.equal(observations,1);assert.equal(index.nextHeader(),undefined);
 for(let i=0;i<19;i++)await worker.runOnce();
 assert.equal(index.probeQueue(),0);assert.equal(observations,20);assert.equal(headers,20);
 const changed=index.get('entry16')!;
 const writer=new DatabaseSync(path.join(directory,INDEX_FILE));
 try{
  writer.prepare("UPDATE media SET metadata=NULL,probe_status='pending' WHERE id=?").run(changed.objectId);
  changeDuringProbe=true;
  await worker.runOnce();
  assert.equal(index.get(changed.objectId)?.probeStatus,'failed');
  assert.ok(!index.get(changed.objectId)?.metadata);
  const {size,mtimeMs}=await fs.stat(changed.path);
  const key=catalogSourceKey({path:changed.path,size,mtimeMs});
  writer.prepare("UPDATE media SET size=?,mtime=?,analysis_key=?,probe_status='pending',probe_retry_at=0 WHERE id=?").run(size,mtimeMs,key,changed.objectId);
  changeDuringProbe=false;
  await worker.runOnce();
  assert.equal(index.get(changed.objectId)?.probeStatus,'ready');
  assert.equal(headers,22);
 }finally{writer.close()}
});
