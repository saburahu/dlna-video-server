import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {inspectHdrWorker} from '../packaging/hdr-worker.mjs';

const {values}=parseArgs({options:{
 inputs:{type:'string'},runtime:{type:'string'},build:{type:'string'},out:{type:'string'}
}});
assert(values.inputs&&values.runtime&&values.build&&values.out,
 'Usage: node tools/compare-hdr-compatibility.mjs --inputs INPUTS.json --runtime FFMPEG_DIR --build DIST_SRC --out NEW_DIRECTORY');
const runtime=await fs.realpath(values.runtime),build=await fs.realpath(values.build),out=path.resolve(values.out);
const entries=JSON.parse(await fs.readFile(values.inputs,'utf8'));
assert(Array.isArray(entries)&&entries.length,'Specify HDR files as an array');
for(const entry of entries){
 assert(path.isAbsolute(entry.path),'Input paths must be absolute');
 assert(entry.seek===undefined||Array.isArray(entry.seek)&&entry.seek.every(v=>Number.isFinite(v)&&v>0),'Invalid Seek start');
 const relative=path.relative(path.dirname(entry.path),out);
 assert(relative.startsWith('..'+path.sep)||relative==='..'||path.isAbsolute(relative),'Results must be outside the media folder');
}
await fs.mkdir(out);
const tool=fileURLToPath(new URL('../packaging/',import.meta.url));
const ready=await inspectHdrWorker(tool,{}, {PT3_FFMPEG:path.join(runtime,'ffmpeg.exe')},{gpu:true});
await fs.writeFile(path.join(out,'host.json'),JSON.stringify(ready,null,2));
assert(ready.ready&&ready.gpuChecked,ready.reason??'Vulkan colour probe did not complete');
const hdrRuntime={unified:true,ready:true,gpuChecked:true};
const cases=entries.flatMap((entry,index)=>[undefined,...(entry.seek??[])].flatMap(seek=>
 ['pipe','single-process'].map(mode=>({
  label:'input-'+(index+1)+'-'+(seek===undefined?'origin':seek)+'-'+mode,
  path:entry.path,full:true,...(seek!==undefined?{seek}:{}),hdrRuntime,
  hdrCompatibility:mode==='pipe'?'two-process':'single-process',
  expectHdrRoute:mode==='single-process'?'vulkan-cpu-single-process':'vulkan-two-process-compatibility',
 }))));
const manifest=path.join(out,'cases.json');
await fs.writeFile(manifest,JSON.stringify(cases,null,2));
const audit=fileURLToPath(new URL('./library-http-audit.mjs',import.meta.url));
const child=spawn(process.execPath,[audit,'--cases',manifest,'--build',build,'--runtime',runtime,'--out',path.join(out,'http')],{stdio:'inherit'});
const [code]=await once(child,'exit');
process.exitCode=code??1;
