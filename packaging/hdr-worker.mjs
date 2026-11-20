import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
/** HDR always shares the selected normal FFmpeg. Old independent paths cannot override it. */
export function hdrWorkerPath(root,config={},env=process.env){
 return path.resolve(root,env.PT3_FFMPEG||path.join(config.ffmpegDirectory||env.PT3_FFMPEG_DIR||path.join(root,'runtime'),'ffmpeg.exe'));
}
export async function inspectHdrWorker(root,config={},env=process.env,{gpu=false}={}){
 const file=hdrWorkerPath(root,config,env),common={file,unified:true,legacySettingIgnored:Boolean(config.hdrFfmpegPath||env.PT3_HDR_FFMPEG),help:'HDRにはFFmpeg 8.1.2 full（libplacebo/Vulkan）と対応GPUドライバーが必要です。Public版は通常のFFmpegのbinフォルダーをSetupで指定し、再起動してください。Private版は同梱版を使用します。HDR専用7.1.1の設定は不要です。'};
 try{
  const lock=JSON.parse(await fs.readFile(path.join(root,'hdr-runtime-lock.json'),'utf8'));
  const sha256=createHash('sha256').update(await fs.readFile(file)).digest('hex');
  if(sha256!==lock.sha256)throw Error('Unvalidated HDR build: use the documented FFmpeg 8.1.2 full build');
  const options={windowsHide:true,timeout:15000,maxBuffer:4*1024*1024};
  const v=await exec(file,['-version'],options);
  if(!v.stdout.includes('8.1.2-full_build')||v.stdout.includes('--enable-nonfree'))throw Error('Unified HDR worker version/build mismatch');
  const filters=await exec(file,['-hide_banner','-filters'],options);
  if(!/\blibplacebo\b/.test(filters.stdout))throw Error('FFmpeg has no libplacebo');
  if(gpu)await exec(file,['-hide_banner','-v','error','-init_hw_device','vulkan=hdr:0','-filter_hw_device','hdr','-f','lavfi','-i','color=s=64x64:r=1:d=1','-vf','libplacebo=w=64:h=64:format=yuv420p:colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv:tonemapping=bt.2446a:gamut_mode=perceptual:peak_detect=0:apply_dolbyvision=0:contrast_recovery=0','-frames:v','1','-f','null','-'],options);
  return {...common,ready:true,sha256,gpuChecked:gpu,colour:'BT.2446A/perceptual; HLG-compatible base layer; no RPU'};
 }catch(e){return {...common,ready:false,reason:String(e.message),sdrUnaffected:true};}
}
