import {jitPlaybackProbe} from './mov-audio-selection.js';
import assert from 'node:assert/strict';
import {displayGeometry} from './display-geometry.js';
import {execute,ffmpeg} from './prepare-executor.js';
import {HDR_AMF_RECIPE,HDR_VULKAN_RECIPE,requireHdrColourTool,type HdrAcceleration} from './hdr-jit-pipeline.js';
import {observedProgressive60Cadence} from './display-cadence.js';

export interface HdrHostCapability {
 ready:boolean;
 acceleration?:HdrAcceleration;
}
export function hdrHostCapability(value=process.env.PT3_HDR_RUNTIME_DIAGNOSTIC):HdrHostCapability|undefined {
 if(!value)return;
 try {
  const report=JSON.parse(value);
  if(report?.unified===true&&typeof report.ready==='boolean')
   return {ready:report.ready,...(report.ready&&(report.acceleration===HDR_AMF_RECIPE||report.acceleration===HDR_VULKAN_RECIPE)?{acceleration:report.acceleration}:{})};
 }catch { /* An older or standalone launcher has no trusted readiness result. */ }
}
export const HDR_HOST_UNAVAILABLE='hdr-host-unavailable';

export function selectHdrAmf(host:HdrHostCapability|undefined,plan:HdrNormalizationPlan|undefined,rate:string|undefined){
 return host?.ready===true&&host.acceleration===HDR_AMF_RECIPE&&rate==='60000/1001'&&
  !!plan?.temporalConversion&&plan.amfGeometry===true;
}

export function selectHdrAcceleration(host:HdrHostCapability|undefined,plan:HdrNormalizationPlan|undefined,rate:string|undefined):HdrAcceleration|undefined {
 // The validated direct-decode envelope is UHD; wider inputs retain compatibility handling.
 if(host?.ready&&host.acceleration===HDR_VULKAN_RECIPE&&plan?.version==='hlg1000-sdr203-bt2446a-v2a'&&plan.input.width<=3840)
  return HDR_VULKAN_RECIPE;
 if(selectHdrAmf(host,plan,rate))return HDR_AMF_RECIPE;
}

export interface HdrNormalizationPlan {
 version:'hlg1000-sdr100-mobius-v1'|'hlg1000-sdr203-bt2446a-v2a';
 input:{codec:'hevc';width:number;height:number;bitDepth:10;chroma:'420';transfer:'arib-std-b67'|'smpte2084';primaries:'bt2020';matrix:'bt2020nc';range:'tv'};
 amfGeometry?:true;
 sampleFromPts?:true;
 temporalConversion?:{policy:'hdr-high-pts-to-2997-v1';sourceHeaderRate:string;targetRate:'30000/1001';quality:string};
 fitWidth:number;fitHeight:number;
 referencePeakNits:1000;targetNits:100|203;
 dolbyVision:'absent'|'profile8-ccid4-base-layer-only';
 dynamicMetadataApplied:false;
}
/** This bounded metadata check only fills missing single-track HLG AAC evidence. */
export function needsHdrAacConfig(probe:any):boolean {
 const streams=probe?.streams??[],audio=streams.filter((s:any)=>s.codec_type==='audio');
 return audio.length===1&&audio[0].codec_name==='aac'&&!audio[0].profile&&audio[0].aacLcConfig===undefined&&
  audio[0].channels===2&&audio[0].channel_layout==='stereo'&&[44100,48000].includes(Number(audio[0].sample_rate))&&
  streams.some((s:any)=>s.codec_type==='video'&&['arib-std-b67','smpte2084'].includes(s.color_transfer));
}
/** Technical input scope, not a camera/container/name allowlist or receiver proof. */
export function hdrNormalizationPlan(probe:any):HdrNormalizationPlan|undefined {
 probe=jitPlaybackProbe(probe);
 const videos=probe?.streams?.filter((s:any)=>s.codec_type==='video')??[],audio=probe?.streams?.filter((s:any)=>s.codec_type==='audio')??[],v=videos[0];
 if(videos.length!==1||v.disposition?.attached_pic||v.codec_name!=='hevc'||v.profile!=='Main 10'||v.pix_fmt!=='yuv420p10le'||v.color_range!=='tv'||v.color_space!=='bt2020nc'||v.color_primaries!=='bt2020'||!['arib-std-b67','smpte2084'].includes(v.color_transfer))return;
 if(!(v.field_order==='progressive'||!v.field_order&&probe.inputPictureStructure==='frame-sequence'))return;
 if(![v.width,v.height].every(n=>Number.isSafeInteger(n)&&n>=2&&n%2===0)||v.width>4096||v.height>2160)return;
 const rate=(s:any)=>{const m=/^(\d+)\/(\d+)$/.exec(String(s));return m&&Number(m[2])>0?Number(m[1])/Number(m[2]):NaN;};
 const high=[60000/1001,60].some(n=>Math.abs(rate(v.r_frame_rate)-n)<.001)&&rate(v.avg_frame_rate)>55&&rate(v.avg_frame_rate)<=61;
 const nominal=rate(v.r_frame_rate),average=rate(v.avg_frame_rate);
 const low=nominal>0&&nominal<=30.001&&average>0&&average<=31;
 const sampleFromPts=!high&&!low&&probe.movDisplayHeader?.version===1&&nominal>0&&average>0;
 if(!high&&!low&&!sampleFromPts)return;
 // Unknown spatial/alternative audio tracks are retained as facts but not silently discarded.
 if(audio.length!==1||audio[0].aacLcClockIssue||audio[0].codec_name!=='aac'||!(audio[0].profile==='LC'||(!audio[0].profile&&audio[0].aacLcConfig===true))||audio[0].channels!==2||audio[0].channel_layout!=='stereo'||![44100,48000].includes(Number(audio[0].sample_rate)))return;
 const dv=(v.side_data_list??[]).filter((s:any)=>/dovi/i.test(s.side_data_type??''));
 if(dv.length>1||dv.length&&!(v.color_transfer==='arib-std-b67'&&dv[0].side_data_type==='DOVI configuration record'&&dv[0].dv_profile===8&&dv[0].dv_bl_signal_compatibility_id===4&&dv[0].bl_present_flag===1&&dv[0].el_present_flag===0&&dv[0].rpu_present_flag===1))return;
 const geometry=displayGeometry(v,probe.movDisplayHeader);if(geometry.issue||probe.movDisplayHeader?.issue)return;
 const sar=/^(\d+):(\d+)$/.exec(v.sample_aspect_ratio??'');
 const header=probe.movDisplayHeader;if(!geometry.plan&&header&&(header.width!==v.width||header.height!==v.height||!header.matrix||header.matrix.some((n:number,i:number)=>n!==[65536,0,0,0,65536,0,0,0,1073741824][i])))return;
 if(sar&&header?.sar&&Math.abs(Number(sar[1])/Number(sar[2])-header.sar[0]/header.sar[1])>1e-4)return;
 const dar=geometry.plan?.displayDar??(sar&&Number(sar[2])>0?v.width*Number(sar[1])/Number(sar[2])/v.height:header?.sar?v.width*header.sar[0]/header.sar[1]/v.height:undefined);
 if(!dar||!Number.isFinite(dar)||dar<1/16||dar>16)return;
 const amfGeometry=v.width===3840&&v.height===2160&&dar===16/9&&!geometry.plan?.rotation;
 return {...(amfGeometry?{amfGeometry:true as const}:{}),...(sampleFromPts?{sampleFromPts:true as const}:{}),...(high?{temporalConversion:{policy:'hdr-high-pts-to-2997-v1' as const,sourceHeaderRate:v.r_frame_rate,targetRate:'30000/1001' as const,quality:'PTS-based sampling retains normal speed and audio; about half the temporal samples of 60p'}}:{}),version:'hlg1000-sdr203-bt2446a-v2a',input:{codec:'hevc',width:v.width,height:v.height,bitDepth:10,chroma:'420',transfer:v.color_transfer,primaries:'bt2020',matrix:'bt2020nc',range:'tv'},fitWidth:dar>=16/9?1920:Math.max(2,Math.round(1080*dar/2)*2),fitHeight:dar>=16/9?Math.max(2,Math.round(1920/dar/2)*2):1080,referencePeakNits:1000,targetNits:203,dolbyVision:dv.length?'profile8-ccid4-base-layer-only':'absent',dynamicMetadataApplied:false};
}
/** HLG reference display 1000 nit -> linear BT.709 -> tone map -> dithered SDR. */
export function hdrSpatialFilter(plan:HdrNormalizationPlan){
 if(plan.version==='hlg1000-sdr203-bt2446a-v2a')return `libplacebo=w=${plan.fitWidth}:h=${plan.fitHeight}:format=yuv420p:colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv:tonemapping=bt.2446a:gamut_mode=perceptual:peak_detect=0:apply_dolbyvision=0:contrast_recovery=0:upscaler=lanczos:downscaler=lanczos:dither_temporal=0,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:black,setsar=1,setfield=prog,sidedata=mode=delete`;
 assert.equal(plan.version,'hlg1000-sdr100-mobius-v1');
 return `zscale=rangein=limited:matrixin=bt2020nc:primariesin=bt2020:transferin=arib-std-b67:transfer=linear:primaries=bt709:matrix=gbr:range=full:npl=100:agamma=0:w=${plan.fitWidth}:h=${plan.fitHeight}:filter=lanczos,format=gbrpf32le,tonemap=tonemap=mobius:param=0.3:desat=0:peak=10,zscale=transfer=bt709:primaries=bt709:matrix=bt709:range=limited:npl=100:dither=error_diffusion,format=yuv420p,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:black,setsar=1,setfield=prog,sidedata=mode=delete`;
}
const filters=new Map<string,Promise<void>>();
export function requireHdrFilters(){return requireHdrColourTool();}
export function requireLegacyHdrFilters(){const tool=ffmpeg();let task=filters.get(tool);if(!task){task=execute(tool,['-hide_banner','-filters'],{windowsHide:true,timeout:5000,maxBuffer:1024*1024}).then(r=>{for(const name of ['zscale','tonemap','sidedata'])assert.ok(new RegExp('\\s'+name+'\\s').test(r.stdout),'HDR filter unavailable: '+name);});filters.set(tool,task);task.catch(()=>filters.delete(tool));}return task;}
export class HdrDecodedAudit {
 frames=0;colourFrames=0;
 private colour:Record<string,string>={};
 constructor(readonly plan:HdrNormalizationPlan,readonly acceleration?:HdrAcceleration){}
 push(line:string){
  // FFmpeg may insert its CR-terminated status write inside an av_log field.
  line=line.replace(/frame=\s*\d+\s+fps=\s*[\d.]+\s+q=\s*-?[\d.]+[^\r\n]*\r/g,'');
  for(const record of line.split(/(?=\bn:\s*\d+\s+pts:)/)){const m=/^n:\s*\d+\s+pts:.*?\bfmt:(\S+).*?\bs:(\d+)x(\d+)/.exec(record);if(m){const resized=this.acceleration===HDR_AMF_RECIPE;assert.equal(m[1],resized?'p010le':this.acceleration===HDR_VULKAN_RECIPE?'vulkan':'yuv420p10le','HDR decoded pixel format changed');assert.equal(+m[2],resized?this.plan.fitWidth:this.plan.input.width);assert.equal(+m[3],resized?this.plan.fitHeight:this.plan.input.height);this.frames++;}}
  // FFmpeg audio/video log writes can interleave inside a colour record.
  // Assemble all four fields before checking; incomplete records still fail EOF.
  const clean=line.replace(/n:\d+ pts:.*?plane_checksums:\s*\[[^\]]*\]/g,'').replace(/plane_checksums:\s*\[[^\]]*\]/g,'').replace(/checksum:[0-9A-F]+/gi,'');
  for(const m of clean.matchAll(/color_(range|space|primaries|trc):([a-z0-9-]+)/g)){
   assert.equal(this.colour[m[1]],undefined,'Duplicate or incomplete HDR colour record');this.colour[m[1]]=m[2];
   if(Object.keys(this.colour).length===4){assert.deepEqual(this.colour,{range:'tv',space:'bt2020nc',primaries:'bt2020',trc:this.plan.input.transfer},'HDR decoded colour changed or missing');this.colourFrames++;this.colour={};}
  }
 }
 finish(){assert.ok(this.frames>0&&this.colourFrames===this.frames&&Object.keys(this.colour).length===0,'Incomplete HDR decoded colour evidence');}
}

/** Opening evidence only. Normal later low-fps variation stays on the same output grid. */
export function hdrObservedHighCfr(probe:any){
 return !!hdrNormalizationPlan(probe)?.temporalConversion&&observedProgressive60Cadence(probe.displayCadence);
}
