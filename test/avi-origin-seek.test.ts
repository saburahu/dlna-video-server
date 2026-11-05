import test from 'node:test';
import assert from 'node:assert/strict';
import {jitArguments} from '../src/jit-stream.js';
import {mpeg2JitArguments,mpeg2Seek} from '../src/mpeg2-jit-target.js';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pictureBytes} from '../src/full-cadence.js';
import {aviOriginSeek,mpeg2AviOriginSeek,type SeekCache} from '../src/jit-seek.js';

const origin={...mpeg2Seek(.1),anchor:{pts:11261,index:0},decodeFromStart:true};
test('validated AVI origin replay omits input seek while retaining absolute trim',()=>{
 const a=jitArguments('source.avi',3003,3,origin);
 assert.ok(!a.includes('-ss'));
 assert.ok(a.includes('-copyts'));
 assert.match(a[a.indexOf('-af')+1],/atrim=start=/);
});
test('MPEG-2 origin replay uses original timestamps and exact requested trim',()=>{
 const a=mpeg2JitArguments('source.avi',3,{sourceAudioCodec:'mp3'},origin);
 assert.ok(!a.includes('-ss'));
 assert.ok(a.includes('-copyts'));
 assert.match(a[a.indexOf('-vf')+1],/trim=start=0.1001,setpts=PTS-/);
 assert.match(a[a.indexOf('-af')+1],/atrim=start=0.1001,asetpts=PTS-/);
});
test('unmarked existing seeks retain their input seek behavior',()=>{
 const seek=mpeg2Seek(12);
 assert.ok(jitArguments('source.mp4',3003,15,seek).includes('-ss'));
 const a=mpeg2JitArguments('source.avi',15,{sourceAudioCodec:'mp3'},seek);
 assert.ok(a.includes('-ss'));assert.ok(!a.includes('-copyts'));
});
test('origin replay requires AVI and validated origin evidence, not a filename',()=>{
 const cache={timestampSource:'decoded',checkpoints:[{pts:11261,index:0}]} as SeekCache;
 assert.equal(aviOriginSeek(origin,'mov,mp4',cache),origin);
 const seek={...origin,decodeFromStart:undefined};
 assert.equal(aviOriginSeek(seek,'avi',cache).decodeFromStart,true);
 assert.equal(aviOriginSeek(seek,'avi',{...cache,timestampSource:'packet'}),seek);
});

test('MPEG-2 AVI replays only an evidenced initial picture interval within the prefix budget',async t=>{
 const dir=await mkdtemp(path.join(tmpdir(),'avi-origin-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const file=path.join(dir,'pictures.bin');
 const pictures=[11261,15015,18769,22523].map((pts,index)=>({pts,index,duration:3754,key:index===0||index===3,retained:true}));
 await writeFile(file,Buffer.concat(pictures.map(pictureBytes)));
 const cache:SeekCache={version:'test',fingerprint:{path:'source.avi',size:1,mtimeMs:0},policyFingerprint:'test',minimumTicks:3003,duration:1800,frames:pictures.length,scannedThrough:3,timestampSource:'decoded',checkpoints:[pictures[0],pictures[3]],decodedTimeline:{path:file,size:pictures.length*24,sha256:'test'},origin:'fixture'};
 assert.equal((await mpeg2AviOriginSeek(mpeg2Seek(.1),cache)).decodeFromStart,true);
 const boundary=mpeg2Seek(.13);
 assert.equal((await mpeg2AviOriginSeek(boundary,cache)).decodeFromStart,true);
 assert.equal(await mpeg2AviOriginSeek(boundary,{...cache,timestampSource:'packet'}),boundary);
 assert.equal(await mpeg2AviOriginSeek(boundary,{...cache,scannedThrough:.12}),boundary);
 const laterInFirstGop=mpeg2Seek(.17);
 assert.equal(await mpeg2AviOriginSeek(laterInFirstGop,cache),laterInFirstGop);
 const nextGop=mpeg2Seek(.22);
 assert.equal(await mpeg2AviOriginSeek(nextGop,cache),nextGop);
 const later=mpeg2Seek(1200);
 assert.equal(await mpeg2AviOriginSeek(later,{...cache,scannedThrough:1800}),later);
 await assert.rejects(mpeg2AviOriginSeek(boundary,cache,AbortSignal.abort()),{name:'AbortError'});
});
