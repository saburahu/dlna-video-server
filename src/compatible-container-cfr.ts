import {avcSdrPixelConversion} from './jit-input-video.js';
import {hdrNormalizationPlan,hdrObservedHighCfr} from './hdr-normalization.js';
import {headerFrameRate,nominalAvc60,observedAvcSampling,observedProgressive60Cadence,resolvedDisplayCadence,singleVideo} from './display-cadence.js';
import {cameraTsInput} from './camera-ts-input.js';
import {displayGeometry} from './display-geometry.js';
// Retained recipe identifier for historical trials and the JIT argument interface.
export const COMPATIBLE_CONTAINER_CFR='receiver-compatible-container-cfr-30000-1001-v1' as const;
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
 const progressive=video?.field_order==='progressive'||(oriented||avcSdrPixelConversion(video))&&video?.codec_name==='hevc'&&!video.field_order&&probe.inputPictureStructure==='frame-sequence';
 return !!video && rate!==undefined && average!==undefined && average>=55 &&
  (nominalAvc60(rate,headerFrameRate(video.time_base)) ? average<=61 : oriented&&rate>60&&average>61) &&
  ['h264','hevc'].includes(video.codec_name)&&progressive&&(video.pix_fmt==='yuv420p'||video.pix_fmt==='yuvj420p'&&video.color_range==='pc'||avcSdrPixelConversion(video)) &&
  ['tv','pc'].includes(video.color_range)&&[video.color_space,video.color_primaries,video.color_transfer].every(value=>value==='bt709') &&
  (oriented||!video.tags?.rotate&&!video.side_data_list?.some((item:any)=>/display matrix/i.test(item.side_data_type??''))) &&
  !video.side_data_list?.some((item:any)=>/dovi|mastering display|content light/i.test(item.side_data_type??''));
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
