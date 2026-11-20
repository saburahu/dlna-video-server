import test from 'node:test';import assert from 'node:assert/strict';import path from 'node:path';import fs from 'node:fs/promises';import os from 'node:os';import {hdrWorkerPath,inspectHdrWorker} from './hdr-worker.mjs';
test('unified HDR uses normal FFmpeg and ignores both valid and missing legacy colour settings',()=>{
 const root=path.resolve('fixture'),native=path.join(root,'runtime','ffmpeg.exe');assert.equal(hdrWorkerPath(root,{},{}),native);
 for(const hdrFfmpegPath of ['old711/ffmpeg.exe','missing/colour.exe'])assert.equal(hdrWorkerPath(root,{hdrFfmpegPath},{PT3_HDR_FFMPEG:'stale-override'}),native);
 assert.equal(hdrWorkerPath(root,{ffmpegDirectory:'tools/full'},{}),path.join(root,'tools/full/ffmpeg.exe'));
 assert.equal(hdrWorkerPath(root,{hdrFfmpegPath:'old'},{PT3_FFMPEG:'selected/ffmpeg.exe'}),path.join(root,'selected/ffmpeg.exe'));
});
test('missing unified dependency reports an actionable reason without blocking SDR',async()=>{const r=await inspectHdrWorker(path.resolve('missing-hdr-fixture'),{},{});assert.equal(r.ready,false);assert.equal(r.sdrUnaffected,true);assert(r.help.includes('8.1.2 full'));assert(r.reason);});
test('validated shared runtime works despite stale 7.1.1 paths; wrong build and absent executable fail closed',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'hdr-shared-runtime-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.copyFile(new URL('./hdr-runtime-lock.json',import.meta.url),path.join(root,'hdr-runtime-lock.json'));
 const native=process.env.PT3_FFMPEG;assert(native,'Full regression requires an explicitly selected validated FFmpeg');
 const r=await inspectHdrWorker(root,{hdrFfmpegPath:'old711/ffmpeg.exe'},{PT3_FFMPEG:native});assert.equal(r.ready,true,r.reason);assert.equal(r.unified,true);assert.equal(r.legacySettingIgnored,true);assert.equal(r.file,path.resolve(native));
 const missing=await inspectHdrWorker(root,{}, {PT3_FFMPEG:path.join(root,'absent.exe')});assert.equal(missing.ready,false);
 const wrong=await inspectHdrWorker(root,{}, {PT3_FFMPEG:process.execPath});assert.equal(wrong.ready,false);assert.match(wrong.reason,/Unvalidated HDR build/);
});
