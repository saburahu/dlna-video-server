import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
/** HDR always shares the selected normal FFmpeg. Old independent paths cannot override it. */
export function hdrWorkerPath(root,config={},env=process.env){
 return path.resolve(root,env.PT3_FFMPEG||path.join(config.ffmpegDirectory||env.PT3_FFMPEG_DIR||path.join(root,'runtime'),'ffmpeg.exe'));
}
async function inspectAcceleration(file,options){
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'pt3-hdr-probe-'));
 const sample=path.join(directory,'sample.hevc');
 const metadata='range=limited:color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc';
 const header=['-hide_banner','-nostdin','-v','verbose'];
 try{
  await exec(file,['-hide_banner','-nostdin','-v','error','-f','lavfi','-i','color=s=3840x2160:r=60',
   '-vf','format=yuv420p10le,setparams='+metadata,'-frames:v','2','-c:v','libx265','-preset','ultrafast',
   '-x265-params','pools=1:frame-threads=1:log-level=error:colorprim=9:transfer=18:colormatrix=9:range=limited',
   '-f','hevc',sample],options);
  const output=['-i',sample,'-an','-frames:v','1'];
  const direct=await exec(file,[...header,'-nostats','-init_hw_device','vulkan=hdr:0','-filter_hw_device','hdr',
   '-hwaccel','vulkan','-hwaccel_device','hdr','-hwaccel_output_format','vulkan','-i',sample,'-an',
   '-filter_complex','[0:v]showinfo=checksum=0,split[render][depth];'+
    '[render]libplacebo=w=1920:h=1080:format=yuv420p:colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv:'+
    'tonemapping=bt.2446a:gamut_mode=perceptual:peak_detect=0:apply_dolbyvision=0:contrast_recovery=0:'+
    'upscaler=lanczos:downscaler=lanczos:dither_temporal=0,hwdownload,format=yuv420p[video];'+
    '[depth]hwdownload,format=p010le,showinfo=checksum=0[depthcheck]',
   '-map','[video]','-map','[depthcheck]','-frames:v:0','1','-frames:v:1','1',
   '-c:v:0','libx264','-preset','veryfast','-c:v:1','wrapped_avframe','-f','null','-'],options).catch(()=>null);
  if(direct&&/fmt:vulkan[^\r\n]*s:3840x2160/.test(direct.stderr)&&/fmt:p010le[^\r\n]*s:3840x2160/.test(direct.stderr)&&
     /Video: h264[^\r\n]*yuv420p\(tv, bt709/.test(direct.stderr)&&!/Failed setup for format vulkan/.test(direct.stderr))
   return {acceleration:'vulkan-video-lanczos-v1',accelerationReason:'Vulkan HEVC Main 10/P010, direct libplacebo and libx264 probe passed'};
  const amf=await exec(file,[...header,'-hwaccel','amf','-hwaccel_output_format','amf',...output,
   '-vf','vpp_amf=w=1920:h=1080:format=p010le,hwdownload,format=p010le,showinfo=checksum=0,'+
    'libplacebo=w=1920:h=1080:format=yuv420p:colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv:tonemapping=bt.2446a:upscaler=bilinear:downscaler=bilinear',
   '-c:v','libx264','-preset','veryfast','-f','null','-'],options);
  if(!/hevc \(hevc_amf\) -> h264 \(libx264\)/.test(amf.stderr)||!/fmt:p010le[^\r\n]*s:1920x1080/.test(amf.stderr))
   throw Error('AMF probe did not verify hardware HEVC decoding and P010 scaling');
  return {acceleration:'amf-hlg-pq-p010-bilinear-v1',accelerationReason:'AMF HEVC/P010, libplacebo and libx264 probe passed'};
 }catch(error){
  const tail=String(error.stderr??'').split(/\r?\n/).find(line=>/failed|not support|unavailable|error/i.test(line));
  return {accelerationReason:tail??error.message};
 }finally{
  await fs.rm(sample,{force:true});
  await fs.rmdir(directory);
 }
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
  const acceleration=gpu&&process.platform==='win32'?
   await inspectAcceleration(file,options).catch(error=>({accelerationReason:String(error.message)})):{};
  return {...common,ready:true,sha256,gpuChecked:gpu,...acceleration,colour:'BT.2446A/perceptual; HLG and PQ; no RPU'};
 }catch(e){return {...common,ready:false,reason:String(e.message),sdrUnaffected:true};}
}
