import test from 'node:test';
import assert from 'node:assert/strict';
import {checkHost,mediaTools,hlgDiagnostic} from './mac/start.mjs';
import * as mac from './mac/media-version.mjs';
import * as windows from './external-ffmpeg.mjs';

test('Apple Silicon and external directory checks fail closed',()=>{
 checkHost('darwin','arm64','24.24.0');
 assert.throws(()=>checkHost('darwin','x64','24.24.0'));
 assert.throws(()=>mediaTools('../relative'));
});
test('Mac and Windows external build checks agree',()=>{
 const build=v=>'ffmpeg version '+v+'\nbuilt with clang\nconfiguration: --enable-gpl';
 for(const v of ['7.1.1','7.1.2','8.1.2-full_build','9.1','unknown']){
  assert.equal(mac.acceptableVersion(build(v)),windows.acceptableVersion(build(v)));
  for(const p of [v,'9.1']){
   const pair=[build(v),build(p).replace('ffmpeg','ffprobe')];
   assert.equal(mac.sameBuild(...pair),windows.sameBuild(...pair));
  }
 }
});
test('failed GPU probe retains SDR and recording guidance',async()=>{
 const report=await hlgDiagnostic('unused',async()=>{throw Error('GPU unavailable')});
 assert.equal(report.ready,false);
 assert.match(report.help,/SDR/);
});
