import {avcSdrPixelConversion} from './jit-input-video.js';
import {hdrNormalizationPlan,hdrObservedHighCfr} from './hdr-normalization.js';
import {headerFrameRate,nominalAvc60,observedAvcSampling,observedProgressive60Cadence,resolvedDisplayCadence,singleVideo} from './display-cadence.js';
import {cameraTsInput} from './camera-ts-input.js';
import {displayGeometry} from './display-geometry.js';
/** Video cadence eligibility for the measured container/decoder combinations.
 * This does not admit a source, enroll audio, or assert clean decoded pixels.
 * The normal JIT/source/receiver gates and pre-fps runtime audit remain required. */
export const COMPATIBLE_CONTAINER_CFR='receiver-compatible-container-cfr-30000-1001-v1' as const;
export function compatibleContainerCfrInput(p:any):'wmv3-matroska-sd-24'|'h264-mp4-1080p-24'|undefined {
 const videos=p?.streams?.filter((s:any)=>s.codec_type==='video')??[],v=videos[0],audio=p?.streams?.filter((s:any)=>s.codec_type==='audio')??[];
 if(videos.length!==1||v.disposition?.attached_pic||v.pix_fmt!=='yuv420p'||!Number.isSafeInteger(v.width)||!Number.isSafeInteger(v.height)||!audio.length||audio.length>2)return;
 const rate=v.avg_frame_rate&&v.avg_frame_rate!=='0/0'?v.avg_frame_rate:v.r_frame_rate;
 const [n,d]=String(rate).split('/').map(Number);if(!(n>0&&d>0)||Math.abs(n/d-24000/1001)>.002)return;
 const [tn,td]=String(v.time_base).split('/').map(Number);if(!(tn>0&&td>0&&Number.isFinite(tn/td)))return;
 const formats=String(p.format?.format_name).split(',');
 // Matroska WMV3 frequently omits field_order. Header absence is provisional:
 // the unchanged showinfo audit requires every decoded input picture to be progressive.
 if(formats.includes('matroska')&&v.codec_name==='wmv3'&&v.profile==='Main'&&v.width>0&&v.width<=720&&v.height>0&&v.height<=576&&[undefined,'unknown','progressive'].includes(v.field_order)&&
 audio.every((a:any)=>['ac3','vorbis','aac','mp3'].includes(a.codec_name)&&Number(a.sample_rate)===48000&&(a.channels===2||a.codec_name==='ac3'&&a.channels===6&&['5.1','5.1(side)'].includes(a.channel_layout))))return 'wmv3-matroska-sd-24';
 // Preserve the measured HD dimensions/scan/level. No automatic SD upscaling
 // policy is being extended to arbitrary HD/UHD/rates/interlaced H.264.
 if(formats.includes('mp4')&&v.codec_name==='h264'&&v.profile==='High'&&v.level>0&&v.level<=41&&v.width===1920&&v.height===1080&&v.field_order==='progressive'&&
 audio.every((a:any)=>a.codec_name==='aac'&&a.profile==='LC'&&a.channels===2&&Number(a.sample_rate)===48000))return 'h264-mp4-1080p-24';
}


export const COMMON_AVC_CFR='common-avc-30000-1001-grid-v2' as const;

/** Select a fixed AVC grid from the source-versioned catalog snapshot. */
export function commonAvcCadence(probe:any,avc:boolean,allowHigh=false):typeof COMMON_AVC_CFR|undefined {
 return avc&&(resolvedDisplayCadence(probe)==='low'||hdrObservedHighCfr(probe)||cameraTsInput(probe)||
  (verifiedOrientedMov(probe)||hdrNormalizationPlan(probe)||(probe?.displayCadence?.timing==='short'&&singleVideo(probe)?.color_range==='pc'&&probe?.streams?.every((s:any)=>s.codec_type!=='audio')===true))&&observedAvcSampling(probe?.displayCadence)||
  (allowHigh||verifiedOrientedMov(probe))&&avcHighRateEligible(probe))?COMMON_AVC_CFR:undefined;
}

function verifiedOrientedMov(probe:any,video=singleVideo(probe)):boolean {
 // Only the MOV probe produces the bounded track header required for explicit rotation.
 if(probe?.movDisplayHeader?.version!==1||probe.movDisplayHeader.issue)return false;
 const plan=displayGeometry(video,probe.movDisplayHeader).plan;
 return !!plan&&plan.rotation!==0;
}

/** Header-only hint for URL binding and reservation, never sufficient for selection. */
export function avcHighRateCandidate(probe:any):boolean {
 const formats=String(probe?.format?.format_name).split(',');
 if(!formats.some(format=>format==='mp4'||format==='matroska'))return false;
 if(hdrNormalizationPlan(probe)?.highRateInput)return true;
 const video=singleVideo(probe),rate=headerFrameRate(video?.r_frame_rate),average=headerFrameRate(video?.avg_frame_rate);
 const oriented=verifiedOrientedMov(probe,video);
 const hasAudio=probe.streams.some((stream:any)=>stream.codec_type==='audio');
 const progressive=video?.field_order==='progressive'||(oriented||avcSdrPixelConversion(video))&&video?.codec_name==='hevc'&&!video.field_order&&probe.inputPictureStructure==='frame-sequence';
 return !!video && rate!==undefined && average!==undefined && average>=55 &&
  (nominalAvc60(rate,headerFrameRate(video.time_base)) ? average<=61 : oriented&&rate>60&&average>61) &&
  ['h264','hevc'].includes(video.codec_name)&&progressive&&(video.pix_fmt==='yuv420p'||video.pix_fmt==='yuvj420p'&&video.color_range==='pc'||avcSdrPixelConversion(video)) &&
  ['tv','pc'].includes(video.color_range)&&[video.color_space,video.color_primaries,video.color_transfer].every(value=>value==='bt709') &&
  (oriented||!video.tags?.rotate&&!video.side_data_list?.some((item:any)=>/display matrix/i.test(item.side_data_type??''))) &&
  !video.side_data_list?.some((item:any)=>/dovi|mastering display|content light/i.test(item.side_data_type??'')) &&
  // The MP4 video-only clock is supported. For inputs with audio, the output
  // mapping determines the audio contract independently of the video grid.
  (hasAudio||formats.includes('mp4'));
}

export function avcHighRateEligible(probe:any):boolean {
 if(cameraTsInput(probe))return probe.cameraFieldObservation?.state==='observed';
 if(!avcHighRateCandidate(probe))return false;
 const e=probe.displayCadence;
 // When available, the phase fit takes precedence over the local interval bands.
 if(e?.quantized60??observedProgressive60Cadence(e))return true;
 const rate=headerFrameRate(singleVideo(probe)?.r_frame_rate);
 return !!(rate&&rate>60&&verifiedOrientedMov(probe)&&observedAvcSampling(e)&&e.timing==='dense'&&
  e.frames>=90&&e.intervals?.dense===e.frames-1&&(e.frames-1)/e.spanSeconds>61);
}
