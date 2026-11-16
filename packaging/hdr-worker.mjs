import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
export function hdrWorkerPath(root,config={},env=process.env){
 const selected=env.PT3_HDR_FFMPEG||config.hdrFfmpegPath||'tools/hdr/bin/ffmpeg.exe';
 return path.resolve(root,selected);
}
export async function inspectHdrWorker(root,config={},env=process.env,{gpu=false}={}){
 const file=hdrWorkerPath(root,config,env);
 try{
  const lock=JSON.parse(await fs.readFile(path.join(root,'hdr-runtime-lock.json'),'utf8'));
  const bytes=await fs.readFile(file),sha256=createHash('sha256').update(bytes).digest('hex');
  if(sha256!==lock.sha256)throw Error('Unvalidated HDR worker build; use the documented pinned colour-only build');
  const options={windowsHide:true,timeout:15000,maxBuffer:1024*1024};
  const v=await exec(file,['-version'],options);
  if(!v.stdout.includes('7.1.1-full_build')||v.stdout.includes('--enable-nonfree'))throw Error('HDR worker version/build mismatch');
  const filters=await exec(file,['-hide_banner','-filters'],options);
  if(!/\blibplacebo\b/.test(filters.stdout))throw Error('HDR worker has no libplacebo');
  if(gpu)await exec(file,['-hide_banner','-v','error','-init_hw_device','vulkan=hdr:0','-filter_hw_device','hdr','-f','lavfi','-i','color=s=64x64:r=1:d=1','-vf','libplacebo=w=64:h=64:format=yuv420p','-frames:v','1','-f','null','-'],options);
  return {ready:true,file,sha256,gpuChecked:gpu,colour:'BT.2446A/perceptual; HLG-compatible base layer; no RPU'};
 }catch(e){return {ready:false,file,reason:String(e.message),sdrUnaffected:true};}
}
