import test from 'node:test';import assert from 'node:assert/strict';import {promises as fs} from 'node:fs';import path from 'node:path';import os from 'node:os';import {createHash} from 'node:crypto';
import {checkpointSelection,seekCheckpoints} from '../src/jit-seek.js';import {pictureBytes,IncrementalSelection,FULL_ANALYSIS_VERSION,type PictureRecord} from '../src/full-cadence.js';import {selectCompatiblePictures} from '../src/cadence-normalization.js';import {snapshotHash} from '../src/playback-shadow.js';import {jitArguments} from '../src/jit-stream.js';import {parseTimeSeek} from '../src/time-seek.js';import {JIT_FEATURES} from '../src/jit-server.js';
import {seekTrackTimeBase,seekPacketPicture,SEEK_CHECKPOINT_VERSION,resolveJitSeek,JitSeekUnavailableError,jitSeekFailureStatus,packetPictures,decodedPictures} from '../src/jit-seek.js';
test('legal unknown packet duration preserves exact VFR PTS and checkpoint selection',()=>{
 const fields=[{pts:'0',duration:'N/A',flags:'K__'},{pts:'4004',duration:'N/A',flags:'___'},{pts:'8008',flags:'___'}];
 const p=fields.map(f=>seekPacketPicture(f,1));assert.deepEqual(p.map(x=>x.pts),[0,4004,8008]);assert.ok(p.every(x=>x.duration===0));assert.equal(checkpointSelection(p,2989)[0].pts,0);
 for(const f of [{pts:'N/A'},{pts:'4',duration:'-1'},{pts:'4',duration:'bad'}])assert.throws(()=>seekPacketPicture(f,1));
});
test('time-seek range rejection is416 only with an explicit request and source picture evidence',()=>{
 const tail=new JitSeekUnavailableError(59,{pts:58*90000,duration:0});
 assert.equal(jitSeekFailureStatus(tail,true),416);
 assert.equal(jitSeekFailureStatus(tail,false),503);
 assert.equal(jitSeekFailureStatus(new JitSeekUnavailableError(59),true),503);
 assert.equal(jitSeekFailureStatus(new Error('Decoder failed'),true),503);
});
function pictures(){let pts=0;return Array.from({length:1000},(_,index)=>{pts+=index%7===0?1502:4504;return {pts,duration:3003,index,key:index%60===0,retained:false};});}
test('Every keyframe checkpoint restores exact greedy selection, including a dropped anchor',()=>{const p=pictures(),minimum=2989,c=checkpointSelection(p,minimum),expected=selectCompatiblePictures(p.map(q=>q.pts),minimum).retained;for(const anchor of c){let last=anchor.lastRetainedTimestamp;const got=[];for(const q of p.slice(anchor.index)){if(last===undefined||q.pts-last>=minimum){last=q.pts;got.push(q.index);}}assert.deepEqual(got,expected.filter(q=>q.index>=anchor.index).map(q=>q.index));}});
test('Seeded incremental selector and a simple reset differ; checkpoint restores full result',()=>{const p=[0,2000,4000,6000,8000].map((pts,index)=>({pts,index,duration:2000,key:index===1,retained:false}));const c=checkpointSelection(p,3000);assert.equal(c[1].lastRetainedTimestamp,0);assert.deepEqual(selectCompatiblePictures(p.slice(1).map(q=>q.pts),3000).retained.map(q=>q.pts),[2000,6000]);assert.deepEqual(selectCompatiblePictures(p.map(q=>q.pts),3000).retained.map(q=>q.pts),[0,4000,8000]);});
test('Compact checkpoint cache is source/policy fingerprinted and reused without probe or encode',async()=>{const dir=await fs.mkdtemp(path.join(os.tmpdir(),'jit-seek-test-'));try{const source=path.join(dir,'source.mp4');await fs.writeFile(source,'synthetic read-only source');const st=await fs.stat(source),fingerprint={path:source,size:st.size,mtimeMs:st.mtimeMs},aDir=path.join(dir,'analysis'),root=path.join(aDir,snapshotHash(JSON.stringify({fingerprint,version:FULL_ANALYSIS_VERSION})));await fs.mkdir(root,{recursive:true});const timeline=path.join(root,'pictures.bin'),bytes=Buffer.concat(pictures().map(pictureBytes));await fs.writeFile(timeline,bytes);await fs.writeFile(path.join(root,'analysis.json'),JSON.stringify({fingerprint,durationSeconds:60,timeline:{path:timeline,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}}));const out=path.join(dir,'seek'),a=await seekCheckpoints(source,2989,'policy1',out,aDir),b=await seekCheckpoints(source,2989,'policy1',out,aDir),c=await seekCheckpoints(source,6000,'policy2',out,aDir);assert.deepEqual(a,b);assert.equal(a.frames,1000);assert.notDeepEqual(a.checkpoints,c.checkpoints);assert.equal((await fs.readdir(out)).length,2);const files=await fs.readdir(out);let originalPath='';for(const name of files){const f=path.join(out,name),record=JSON.parse(await fs.readFile(f,'utf8'));if(record.policyFingerprint==='policy1'){record.checkpoints[1].lastRetainedTimestamp+=123;await fs.writeFile(f,JSON.stringify(record));originalPath=f;}}assert.ok(originalPath);assert.deepEqual(await seekCheckpoints(source,2989,'policy1',out,aDir),a);assert.equal(await fs.readFile(source,'utf8'),'synthetic read-only source');const after=await fs.stat(source);assert.equal(after.mtimeMs,st.mtimeMs);}finally{await fs.rm(dir,{recursive:true,force:true});}});
test('Seek encoder preserves absolute timestamps and restores state before output trimming',()=>{const a=jitArguments('source.mp4',2989,960,{requested:900,anchor:{pts:800*90000,index:100,lastRetainedTimestamp:800*90000-2000},firstVideoTicks:900*90000+1502,audioTrimTicks:900*90000,minimumTicks:2989,policyFingerprint:'p',preRollSeconds:100});const vf=a[a.indexOf('-vf')+1];assert.ok(vf.includes('71998000'));assert.ok(vf.indexOf('prev_selected_t')<vf.lastIndexOf("select='gte"));assert.ok(!vf.includes('setpts'));assert.ok(!a.includes('-start_at_zero'));assert.equal(a[a.indexOf('-af')+1],'atrim=start=900,asettb=1/48000,ashowinfo,asetpts=STARTPTS+N');assert.equal(a[a.indexOf('-t')+1],'960');assert.ok(a.includes('-copyts'));assert.equal(a[a.indexOf('-force_key_frames')+1],'expr:if(isnan(prev_forced_t),1,gte(t,prev_forced_t+2.002))');});
test('Time-only seek contract: OP10, strict NPT bounds, no byte seek advertisement',()=>{assert.ok(JIT_FEATURES.includes('OP=10'));assert.deepEqual(parseTimeSeek('npt=00:15:00-00:16:00',1800),{start:900,end:960});for(const x of ['npt=1800-','npt=-1-','bytes=0-1','npt=900-800'])assert.throws(()=>parseTimeSeek(x,1800));});

test('Ambiguous-packet display cache seeks from decoder origin, not a later keyframe',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'jit-decoded-seek-'));
 try{
  const source=path.join(dir,'source.mp4');await fs.writeFile(source,'fixture');const st=await fs.stat(source),fingerprint={path:source,size:st.size,mtimeMs:st.mtimeMs};
  const timeline=path.join(dir,'display.bin'),p=pictures();await fs.writeFile(timeline,Buffer.concat(p.map(pictureBytes)));
  const fp={path:timeline,size:(await fs.stat(timeline)).size,sha256:createHash('sha256').update(await fs.readFile(timeline)).digest('hex')};
  const cache={version:SEEK_CHECKPOINT_VERSION,fingerprint,minimumTicks:2989,policyFingerprint:'test',duration:60,frames:p.length,checkpoints:checkpointSelection(p,2989),origin:'decoded fixture',scannedThrough:25,timestampSource:'decoded' as const,decodedTimeline:fp};
  const key=snapshotHash(JSON.stringify({fingerprint,policyFingerprint:'test',minimumTicks:2989,version:SEEK_CHECKPOINT_VERSION}));
  const body={...cache,checksum:snapshotHash(JSON.stringify(cache))};await fs.writeFile(path.join(dir,key+'.json'),JSON.stringify(body));
  const reused=await seekCheckpoints(source,2989,'test',dir,path.join(dir,'absent-analysis'),undefined,undefined,24);assert.equal(reused.timestampSource,'decoded');await assert.rejects(resolveJitSeek(source,reused,30),/coverage/);
  const requested=20,plan=await resolveJitSeek(source,reused,requested),selected=selectCompatiblePictures(p.map(q=>q.pts),2989).retained.find(q=>q.pts>=requested*90000)!;
  await assert.rejects(resolveJitSeek(source,{...reused,scannedThrough:60},59),(e:any)=>e.name==='JitSeekUnavailableError'&&jitSeekFailureStatus(e,true)===416&&e.code==='jit-seek-no-video-picture'&&e.requested===59&&e.lastPicture.pts===p.at(-1)!.pts&&e.lastPicture.duration===3003,'A shorter video is not rewound or turned into a server failure');
  assert.deepEqual(plan.anchor,JSON.parse(JSON.stringify(cache.checkpoints[0])));assert.equal(plan.firstVideoTicks,selected.pts);
  const args=jitArguments(source,2989,25,plan),vf=args[args.indexOf('-vf')+1];assert.equal(args[args.indexOf('-ss')+1],String(Math.max(0,p[0].pts/90000-.001)));assert.ok(vf.includes(String(plan.firstVideoTicks)));
  const abort=new AbortController();abort.abort();await assert.rejects(resolveJitSeek(source,reused,requested,abort.signal),{name:'AbortError'});
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('Aborted packet/decoded scans do not start a subprocess',async()=>{
 const c=new AbortController();c.abort();for(const read of [packetPictures,decodedPictures]){await assert.rejects(async()=>{for await(const _ of read('missing-source.mp4',undefined,c.signal)){}},{name:'AbortError'});}
});

test('Seek reuses only an unambiguous MOV/MP4 track timescale',()=>{
 const video={codec_type:'video',time_base:'1/60000'};
 const probe={format:{format_name:'mov,mp4,m4a,3gp,3g2,mj2'},streams:[video,{codec_type:'audio',time_base:'1/48000'}]};
 assert.equal(seekTrackTimeBase(probe),'1/60000');
 for(const streams of [[video,video],[{...video,time_base:'1/0'}],[{...video,time_base:'N/A'}],
  [{...video,time_base:'1/999999999999999999999'}],[{...video,disposition:{attached_pic:1}}]]){
  assert.equal(seekTrackTimeBase({...probe,streams}),undefined);
 }
 assert.equal(seekTrackTimeBase({...probe,format:{format_name:'mpegts'}}),undefined);
});

test('Seek reuses a non-ISO video clock only when the bounded decode and track metadata agree',()=>{
 const video={codec_type:'video',time_base:'1/1000'};
 const probe={format:{format_name:'matroska,webm'},streams:[video],displayCadence:{decodedTimeBase:'1/1000'}};
 assert.equal(seekTrackTimeBase(probe),'1/1000');
 assert.equal(seekTrackTimeBase({...probe,displayCadence:{quantized60:true}}),undefined);
 assert.equal(seekTrackTimeBase({...probe,displayCadence:{decodedTimeBase:'1/90000'}}),undefined);
 assert.equal(seekTrackTimeBase({...probe,streams:[video,video]}),undefined);
});
