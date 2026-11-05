import test from 'node:test';
import assert from 'node:assert/strict';
import {jitArguments} from '../src/jit-stream.js';
import {mpeg2JitArguments,mpeg2Seek} from '../src/mpeg2-jit-target.js';
import {aviOriginSeek,type SeekCache} from '../src/jit-seek.js';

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
 assert.equal(aviOriginSeek(seek,'avi',cache,true).decodeFromStart,true);
 const later={...mpeg2Seek(12),decodeFromStart:undefined};
 assert.equal(aviOriginSeek(later,'avi',cache,true),later);
 assert.equal(aviOriginSeek(seek,'avi',{...cache,checkpoints:[]},true),seek);
});
