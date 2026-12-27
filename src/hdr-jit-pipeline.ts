import assert from 'node:assert/strict';
import {amfResize,withHardwareVideoStage} from './video-processing-stage.js';
import {spawn,type ChildProcess} from 'node:child_process';
import {PassThrough} from 'node:stream';
import {FfmpegLogLines} from './ffmpeg-log-lines.js';
import {execute,ffmpeg} from './prepare-executor.js';
import {jitEncoderCancellation} from './jit-cancellation.js';

/** Explicit optional colour worker. Never substitute the audio/encoder binary. */
export const hdrColourTool=()=>process.env.PT3_HDR_FFMPEG||ffmpeg();
const checks=new Map<string,Promise<void>>();
export function requireHdrColourTool(){const tool=hdrColourTool();let p=checks.get(tool);if(!p){p=execute(tool,['-hide_banner','-filters'],{windowsHide:true,timeout:5000,maxBuffer:1024*1024}).then(r=>{assert.match(r.stdout,/\blibplacebo\b/,'HDR v2-A requires a libplacebo/Vulkan colour worker (PT3_HDR_FFMPEG); no v1 fallback');});checks.set(tool,p);p.catch(()=>checks.delete(tool));}return p;}

export const HDR_AMF_RECIPE='amf-hlg-pq-p010-bilinear-v1';
export const HDR_VULKAN_RECIPE='vulkan-video-lanczos-v1';
export const HDR_VT_RECIPE='videotoolbox-p010-vulkan-lanczos-v1';
export type HdrAcceleration=typeof HDR_VT_RECIPE|typeof HDR_AMF_RECIPE|typeof HDR_VULKAN_RECIPE;

export function hdrVulkanArguments(base:readonly string[]){
 return withHardwareVideoStage(base,{surface:'vulkan',device:'hdr'},filter=>{
  assert.ok(filter.includes('libplacebo=')&&filter.includes(',pad='));
  return filter.replace(/,transpose=(c?clock)(?=,)/g,',transpose_vulkan=$1')
   .replace(',hflip,vflip,',',flip_vulkan,').replace(',pad=',',hwdownload,format=yuv420p,pad=');
 });
}

/** Use the same planar CPU input and tone map as the compatibility colour
 * worker. Audio, timestamps and the transport recipe remain on the base input. */
export function hdrCpuVulkanArguments(base:readonly string[]){
 const args=[...base],vf=args.indexOf('-vf')+1;
 assert.ok(vf>0&&args[vf].includes('libplacebo='),'CPU HDR requires its verified colour graph');
 args[vf]='format=yuv420p10le,'+args[vf];
 return ['-init_hw_device','vulkan=hdr:0','-filter_hw_device','hdr',...args];
}

// Download the original 10-bit surface before the common audit, rotation
// and tone map. No scaling or colour conversion in VideoToolbox.
export function hdrVideoToolboxArguments(base:readonly string[]){
 const args=hdrCpuVulkanArguments(base);
 const input=args.indexOf('-i'),vf=args.indexOf('-vf')+1;
 assert(input>0&&vf>input&&!args.includes('-hwaccel'));
 args[vf]=args[vf].replace(/^format=yuv420p10le,/,'hwdownload,format=p010le,');
 args.splice(input,0,'-hwaccel','videotoolbox','-hwaccel_output_format','videotoolbox_vld');
 return args;
}

export function hdrAmfArguments(base:readonly string[]){
 return withHardwareVideoStage(base,{surface:'amf'},filter=>{
  assert.ok(filter.includes('libplacebo=w=1920:h=1080:'));
  // AMF owns the resize device. libplacebo initializes Vulkan for its own filter.
  return amfResize(1920,1080,'p010le')+',hwdownload,format=p010le,'+
   filter.replace('upscaler=lanczos:downscaler=lanczos','upscaler=bilinear:downscaler=bilinear');
 });
}

/** NUT carries raw SDR pixels AND their original 90kHz presentation timestamps.
 * No rawvideo frame-number clock, intermediate movie, audio copy, or PTS reset.
 * The native worker separately demuxes original audio with identical seek options.
 */
export function hdrPipelineArguments(base:string[]){
 const a=[...base],input=a.indexOf('-i'),vf=a.indexOf('-vf'),filter=a[vf+1];assert(input>0&&vf>input&&filter.includes('libplacebo='));assert(a.includes('-copyts'));
 // FFmpeg selects an available decoder (or software); normalize hardware P010
 // storage losslessly before the existing decoded-pixel/colour/PTS audits.
 const colour=['-hide_banner','-nostdin','-nostats','-init_hw_device','vulkan=hdr:0','-filter_hw_device','hdr','-hwaccel','auto',...a.slice(a.indexOf('-copyts'),input+2),'-map','0:v:0','-an','-sn','-dn','-vf','format=yuv420p10le,'+filter,'-c:v','rawvideo','-pix_fmt','yuv420p','-enc_time_base:v','1/90000','-fps_mode','passthrough','-f','nut','pipe:1'];
 // Input-only options are copied to the native audio input, including -ss and
 // explicit -noautorotate. Global copyts retains both inputs' common source origin.
 const audioInput=a.slice(a.indexOf('-copyts')+1,input+2);
 const native=[...a.slice(0,a.indexOf('-copyts')),'-copyts','-f','nut','-i','pipe:0',...audioInput,...a.slice(input+2)];
 // NUT rawvideo does not carry every AVFrame colour field. Reattach only the
 // already-converted SDR facts; this is not a second colour/pixel conversion.
 const n=native.indexOf('-vf');native[n+1]='setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709,setsar=1,setfield=prog';for(let i=0;i<native.length-1;i++)if(native[i]==='-map'&&/^0:(?:a:0|\d+)$/.test(native[i+1]))native[i+1]=native[i+1].replace(/^0:/,'1:');
 assert(native.some((s,i)=>native[i-1]==='-map'&&/^1:(?:a:0|\d+)$/.test(s)));assert(!native.some(s=>s.includes('libplacebo=')));return{colour,native:native.includes('-nostats')?native:['-nostats',...native]};
}

export function startHdrPipeline(args:string[],log:(category:string,detail:unknown)=>void){
 const plan=hdrPipelineArguments(args),colour=spawn(hdrColourTool(),plan.colour,{windowsHide:true,stdio:['ignore','pipe','pipe']}),child=spawn(ffmpeg(),plan.native,{windowsHide:true,stdio:['pipe','pipe','pipe']}),merged=new PassThrough({highWaterMark:64*1024}),nativeStderr=child.stderr;
 const colourCancel=jitEncoderCancellation(colour),nativeCancel=jitEncoderCancellation(child);let cancelled=false,colourFailure:Error|undefined;
 const cancel=()=>{if(cancelled)return;cancelled=true;colourCancel();nativeCancel();child.stdin?.destroy();};
 // Whole log lines from the two workers cannot interleave inside showinfo fields.
 for(const input of [colour.stderr,nativeStderr]){
  const lines=new FfmpegLogLines((line,complete)=>{if(complete&&!merged.destroyed)merged.write(line+'\n');});
  input!.on('data',(chunk:Buffer)=>lines.push(chunk));
  input!.once('end',()=>lines.finish());
 }
 Object.defineProperty(child,'stderr',{value:merged});
 const done=new Promise<void>((resolve,reject)=>{colour.once('error',e=>{colourFailure=e;nativeCancel();});colour.once('close',code=>{log('HDR_COLOUR_EXIT',{pid:colour.pid,code,cancelled});if(code!==0&&!cancelled){colourFailure??=Error('HDR colour worker failed: '+code);nativeCancel();}colourFailure?reject(colourFailure):resolve();});});void done.catch(()=>{});
 child.once('error',()=>colourCancel());child.once('close',()=>{colourCancel();child.stdin?.destroy();merged.end();});
 colour.stdout!.on('error',()=>cancel());child.stdin!.on('error',()=>colourCancel());colour.stdout!.pipe(child.stdin!);
 log('HDR_COLOUR_START',{pid:colour.pid,encoderPid:child.pid,tool:hdrColourTool(),args:plan.colour,nativeArgs:plan.native,transport:'bounded stream pipe, NUT raw SDR with source PTS',dynamicPeak:false,rpuApplied:false});
 return{child:child as ChildProcess,colourStderr:colour.stderr!,done,cancel};
}
