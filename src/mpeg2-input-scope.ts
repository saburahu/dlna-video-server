import {mpeg2ColorInput,mpeg2ColorPlan} from './mpeg2-color-normalization.js';
import {containerAacPair,MKV_H264_AUDIO_PAIR} from './container-aac-pair.js';
import {cadenceCandidate,resolvedDisplayCadence,headerFrameRate} from './display-cadence.js';
import {JIT_AUDIO_DECODERS,JIT_VIDEO_DECODERS} from './jit-source-support.js';
import {sourceProtection} from './source-protection.js';

const MPEG2_OUTPUT_AUDIO_RATE=48000;
export const MPEG2_TEMPORAL_FIELDS_POLICY='observed-5994-v1';

export function mpeg2TemporalFieldsPolicy(value:unknown){
  if(value===undefined)return {enabled:true,reason:'default'};
  if(value===MPEG2_TEMPORAL_FIELDS_POLICY)return {enabled:true,reason:'configured'};
  if(value==='disabled')return {enabled:false,reason:'disabled'};
  return {enabled:false,reason:'invalid-policy'};
}
// Verified by the existing continuous PCM clock and 48 kHz conversion path.
// Historical routes keep their original rate checks and audio plans.
const generalAudioRates=[24000,32000,44100,48000];

/** Only consider an aligned track that declares a modest video-only tail.
 * Its endpoint still needs independent decoded evidence when reached. */
function shortAudioEnd(audio:any,videoStart:number,format:any) {
 const start=Number(audio.start_time),duration=Number(audio.duration),total=Number(format.duration);
 if(Number(format.start_time)!==0||videoStart!==0||start!==0||!(duration>=1))return;
 const difference=total-duration;
 if(difference>.064&&difference<=2)return duration;
}

function generalAudioChecks(audio:any,videoStart:number,duration:number) {
 return {
  codec:['aac','mp3','ac3'].includes(audio.codec_name),
  rate:generalAudioRates.includes(Number(audio.sample_rate)),
  layout:[1,2,6].includes(audio.channels)&&(audio.channels!==6||['5.1','5.1(side)'].includes(audio.channel_layout)),
  timeBase:headerFrameRate(audio.time_base)!==undefined,
  start:Number.isFinite(Number(audio.start_time))&&!(Math.abs(Number(audio.start_time)-videoStart)>.003),
  end:audio.duration===undefined||Number.isFinite(Number(audio.duration))&&Math.abs(Number(audio.duration)-duration)<=.064
 };
}
const incompleteCatalogColor=(p:any)=>(p?.colorMetadataVersion!==undefined&&p.colorMetadataVersion<2&&p.streams?.some((s:any)=>s.codec_type==='video'&&(s.codec_name==='h264'&&String(p.format?.format_name??'').split(',').includes('mp4')||s.codec_name==='hevc'&&String(p.format?.format_name??'').split(',').includes('matroska'))));
const unsupportedHdr=(p:any)=>p?.streams?.filter((s:any)=>s.codec_type==='video').some((v:any)=>['smpte2084','arib-std-b67'].includes(v.color_transfer)||v.color_primaries==='bt2020'||['bt2020nc','bt2020c'].includes(v.color_space)||v.side_data_list?.some((d:any)=>/mastering display|content light|dovi|hdr10/i.test(String(d.side_data_type))));
export function mpeg2UnsafeInput(p:any){const v=p?.streams?.find((s:any)=>s.codec_type==='video');return v?.pix_fmt==='yuvj420p'||v?.color_range==='pc'||[v?.color_space,v?.color_transfer,v?.color_primaries].includes('smpte240m');}
/** Bounded input contract for the existing MPEG-2/AAC/dedicated-PCR recipe.
 * Metadata eligibility is not a receiver success or full-file decode certificate. */
export function mpeg2InputEligibility(p:any):{eligible:boolean;legacy:boolean;reason:string;requiresLowCadence?:true;verifyShortAudioEnd?:number}{
 if(unsupportedHdr(p))return {eligible:false,legacy:false,reason:'mpeg2-hdr-conversion-unverified'};
 if(incompleteCatalogColor(p))return {eligible:false,legacy:false,reason:'mpeg2-color-metadata-refresh-required'};
 if(mpeg2ColorInput(p))return {eligible:true,legacy:false,reason:'bounded-mpeg2-bt709-pixel-normalization'};
 const no=(reason:string)=>({eligible:false,reason,legacy:false});
 const streams=p?.streams??[],video=streams.filter((s:any)=>s.codec_type==='video'),audio=streams.filter((s:any)=>s.codec_type==='audio'),v=video[0],formats=String(p?.format?.format_name??'').split(','),duration=Number(p?.format?.duration);
 const color=mpeg2ColorPlan(p);
 if(mpeg2UnsafeInput(p)&&!color)return no('mpeg2-unsupported-or-incomplete-color');
 if(video.length!==1||!audio.length||audio.length>2||!Number.isFinite(duration)||duration<=0||streams.some((s:any)=>!Number.isSafeInteger(s.index)||s.index<0)||new Set(streams.map((s:any)=>s.index)).size!==streams.length)return no('mpeg2-stream-layout-or-duration-unverified');
 if((v.pix_fmt!=='yuv420p'&&!color)||![v.width,v.height].every(Number.isSafeInteger)||v.width<=0||v.width>1920||v.height<=0||v.height>1080)return no('mpeg2-pixel-or-dimension-unverified');
 const start=Number(v.start_time??p.format.start_time),[tn,td]=String(v.time_base).split('/').map(Number);if(!Number.isFinite(start)||start<0||start>=duration||!(tn>0&&td>0))return no('mpeg2-video-timebase-or-start-unverified');
 const general=(otherwise:string)=>{
  // Keep the established two-track and WMA clock contracts separate.
  if(!cadenceCandidate(p)||!JIT_VIDEO_DECODERS.some(codec=>codec===v.codec_name)||audio.length!==1)return no(otherwise);
  const checks=generalAudioChecks(audio[0],start,duration),endpoint=checks.end?undefined:shortAudioEnd(audio[0],start,p.format);
  if(!Object.values({...checks,end:checks.end||endpoint!==undefined}).every(Boolean))return no(otherwise);
  return {eligible:true,legacy:false,reason:'mpeg2-decoded-cadence-candidate',requiresLowCadence:true as const,
   ...(endpoint!==undefined?{verifyShortAudioEnd:endpoint}:{})};
 };
 if(color){
  if(audio.length===2&&cadenceCandidate(p)&&containerAacPair(p,true)){
   return {eligible:true,legacy:false,reason:'mpeg2-color-with-verified-audio-pair',requiresLowCadence:true};
  }
  return general('mpeg2-color-source-clock-or-layout-unverified');
 }
 const rate=v.avg_frame_rate==='0/0'||!v.avg_frame_rate?v.r_frame_rate:v.avg_frame_rate,[n,d]=String(rate).split('/').map(Number);if(!Number.isFinite(n/d)||n/d<1||n/d>60)return general('mpeg2-source-cadence-unverified');
 if(formats.includes('matroska')&&v.codec_name==='h264'&&containerAacPair(p)?.version===MKV_H264_AUDIO_PAIR)return {eligible:true,legacy:false,reason:'bounded-mpeg2-h264-matroska-audio-pair'};
 if(!audio.every((a:any)=>['aac','mp3','wmav2','wmapro','ac3'].includes(a.codec_name)&&[44100,48000].includes(Number(a.sample_rate))&&[1,2,6].includes(a.channels)&&Number.isFinite(Number(a.start_time))))return general('mpeg2-audio-input-unverified');
 const modern=(formats.includes('mp4')&&v.codec_name==='h264'&&['Main','High'].includes(v.profile)&&Number(v.level)>0&&Number(v.level)<=41||formats.includes('matroska')&&v.codec_name==='hevc'&&v.profile==='Main')&&(v.field_order==='progressive'||['unknown',undefined].includes(v.field_order)&&p.inputPictureStructure==='frame-sequence');
 if(modern&&audio.every((a:any)=>a.codec_name==='aac'&&a.channels===2&&Number(a.sample_rate)===48000))return {eligible:true,legacy:false,reason:'bounded-established-mpeg2-modern-input'};
 const cadence=[24000/1001,30000/1001].some(r=>Math.abs(n/d-r)<.002),sd=v.width<=720&&v.height<=576,scan=['progressive','unknown',undefined].includes(v.field_order);
 const wmv=formats.includes('asf')&&v.codec_name==='wmv3'&&v.profile==='Main'&&audio.every((a:any)=>['wmav2','wmapro'].includes(a.codec_name)&&a.channels===2&&(audio.length===1?[44100,48000].includes(Number(a.sample_rate)):Number(a.sample_rate)===48000));
 const avi=formats.includes('avi')&&(v.codec_name==='h264'&&['Main','High'].includes(v.profile)||v.codec_name==='msmpeg4v3')&&audio.every((a:any)=>a.codec_name==='mp3'&&a.channels===2);
 if(sd&&scan&&cadence&&(wmv||avi)){if(!audio.every((a:any)=>Math.abs(Number(a.start_time)-start)<=.003&&(a.duration===undefined&&avi||Number.isFinite(Number(a.duration))&&Math.abs(Number(a.duration)-duration)<=.064)))return no('mpeg2-legacy-stream-clock-inconsistent');return {eligible:true,legacy:true,reason:'bounded-mpeg2-legacy-input-runtime-audited'};}
 return general('mpeg2-container-codec-scan-combination-unverified');
}

export function mpeg2InputReady(probe:any) {
 const input=mpeg2InputEligibility(probe);
 return input.eligible&&(!input.requiresLowCadence||mpeg2CadenceReady(probe));
}

export const mpeg2CadenceReady=(probe:any)=>resolvedDisplayCadence(probe)==='low'||mpeg2BoundedVfr(probe);

/** This plan changes neither the advertised resource nor its MPEG-2 contract. */
export function mpeg2FieldSelection(probe:any, enabled:boolean, input=mpeg2InputEligibility(probe)) {
 const evidence=probe?.displayCadence as import('./display-cadence.js').DisplayCadenceEvidence|undefined;
 if(!enabled)return {mode:'A',reason:'field-trial-disabled'} as const;
 if(input.eligible&&cadenceCandidate(probe)&&resolvedDisplayCadence(probe)==='high'&&!evidence?.failure&&evidence?.field5994?.state==='sustained')
  return {mode:'B',reason:'opening-progressive-5994-grid',evidence:evidence.field5994} as const;
 const reason=!input.eligible?'existing-technical-gate':mpeg2CadenceReady(probe)?'existing-low-or-bounded-vfr':
   evidence?.field5994?.state??'field-evidence-unavailable';
 return {mode:'A',reason,evidence:evidence?.field5994} as const;
}

export function mpeg2BoundedVfr(probe:any) {
 const evidence=probe?.displayCadence;
 return cadenceCandidate(probe)&&evidence?.version===1&&evidence.cadence==='unknown'&&!evidence.failure&&evidence.timing==='bounded-vfr';
}

/** Metadata evidence only. The actual advertisement and execution checks stay
 * with their callers. A historical route can pass without a low observation. */
export function mpeg2InputDiagnostics(probe:any,advertised:boolean,input=mpeg2InputEligibility(probe)) {
 const streams=probe?.streams??[],video=streams.find((s:any)=>s.codec_type==='video');
 const start=Number(video?.start_time??probe?.format?.start_time),duration=Number(probe?.format?.duration);
 const audio=streams.filter((s:any)=>s.codec_type==='audio');
 const observation=probe?.displayCadence?.version===1?probe.displayCadence:undefined;
 const cadence=resolvedDisplayCadence(probe);
 const color=mpeg2ColorPlan(probe);
 const decoder=(s:any,scope:readonly string[])=>!s?'missing':!scope.includes(s.codec_name)?'outside-executor':
   probe.executionDecoders?.includes(s.codec_name)?'listed-in-probe':'verify-at-execution';
 const preparation=!advertised?'no-resource':!input.eligible?'verify-input':
   !input.requiresLowCadence?'historical-route-no-low-cadence-gate':
   observation?.failure?'observation-error':
   !observation?'observe-source':
   cadence==='low'?'low-cadence-confirmed':mpeg2BoundedVfr(probe)?'bounded-vfr-confirmed':'cadence-rejected';
 return {
  input,advertised,preparation,
  decode:{protected:!!(probe&&sourceProtection(probe)),video:decoder(video,JIT_VIDEO_DECODERS),audio:audio.map((s:any)=>decoder(s,JIT_AUDIO_DECODERS))},
  cadence:{classification:cadence,timing:observation?.timing,intervals:observation?.intervals,field5994:observation?.field5994,observation:observation?.failure??(observation?'complete':'unobserved'),requiresLow:!!input.requiresLowCadence,
   average:headerFrameRate(video?.avg_frame_rate),nominal:headerFrameRate(video?.r_frame_rate)},
  audio:{tracks:audio.map((s:any)=>({index:s.index,codec:s.codec_name,rate:Number(s.sample_rate),resample:Number(s.sample_rate)!==MPEG2_OUTPUT_AUDIO_RATE,
   generalChecks:generalAudioChecks(s,start,duration)})),mappingRequiresConfirmation:audio.length>1},
  normalization:{color:color?.filter?'convert-pixels':color?'preserve-sdr-signalling':'ordinary-or-unresolved',
   scan:video?.field_order,pixelFormat:video?.pix_fmt},
  output:{candidate:input.eligible,video:'mpeg2video',fps:'30000/1001',scan:'tff',audioRate:MPEG2_OUTPUT_AUDIO_RATE,
   gridMayDuplicateOrDrop:true,validation:'runtime-required'},
  getChecks:advertised?['source-and-probe','receiver-and-url-binding','audio-mapping-and-clock','encoder-and-ts',
   ...(input.verifyShortAudioEnd!==undefined?['independent-short-audio-end']:[])]:[],
 };
}

/** Raw unsafe predicate stays conservative; this gate admits only the exact
 * normalized technical class, never arbitrary full-range/240M inputs. */
/** Compact pre-upgrade catalogues did not preserve rejecting colour facts.
 * Only the MPEG-2 caller uses this gate; full GET probes have no catalogue marker. */
export const mpeg2UnprocessableInput=(p:any)=>unsupportedHdr(p)||incompleteCatalogColor(p)||mpeg2UnsafeInput(p)&&!mpeg2InputEligibility(p).eligible;
