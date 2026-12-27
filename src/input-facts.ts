import {avcSdrPixelConversion,ordinarySdr} from './jit-input-video.js';
import {movAudioSelection} from './mov-audio-selection.js';
import {hdrNormalizationPlan,type HdrNormalizationPlan} from './hdr-normalization.js';
import {displayGeometry} from './display-geometry.js';
import {headerFrameRate} from './display-cadence.js';
import {avcHighRateCandidate} from './compatible-container-cfr.js';
/** Observed header facts, never a playback/receiver certificate. Additive cache v1. */
export const INPUT_FACTS_VERSION=1;
const present=(s:any,keys:string[])=>Object.fromEntries(keys.filter(k=>s?.[k]!==undefined).map(k=>[k,s[k]]));
export function inputFacts(probe:any){
 if(probe?.sourceStreams)probe={...probe,streams:probe.sourceStreams};
 const streams=(probe?.streams??[]).map((s:any)=>({
  ...present(s,['index','codec_type','codec_name','codec_tag_string','profile','level','pix_fmt','bits_per_raw_sample','sample_fmt','sample_rate','channels','channel_layout','time_base','start_pts','start_time','duration_ts','duration','avg_frame_rate','r_frame_rate','field_order','width','height','coded_width','coded_height','sample_aspect_ratio','display_aspect_ratio','color_range','color_space','color_primaries','color_transfer','side_data_list','disposition']),
  tags:present(s.tags,['language','handler_name','rotate']),
  role:s.disposition?.attached_pic?'attached-picture':s.codec_type==='data'?'auxiliary-data':s.codec_type==='video'?'video-candidate':s.codec_type==='audio'?'audio-candidate':'other',
  bitDepth:s.bits_per_raw_sample&&Number(s.bits_per_raw_sample)>0?Number(s.bits_per_raw_sample):/p(?:9|10|12|14|16)(?:le|be)?$/.test(s.pix_fmt??'')?Number(/p(9|10|12|14|16)/.exec(s.pix_fmt)![1]):/^yuvj?(?:420|422|444)p$/.test(s.pix_fmt??'')?8:undefined,
  chroma:/^yuvj?(420|422|444)/.exec(s.pix_fmt??'')?.[1]
 }));
 const videos=streams.filter((s:any)=>s.role==='video-candidate'),audio=streams.filter((s:any)=>s.role==='audio-candidate');
 const main=(s:any[])=>s.length===1?s[0].index:s.filter(x=>x.disposition?.default===1).length===1?s.find(x=>x.disposition?.default===1).index:undefined;
 return {version:INPUT_FACTS_VERSION,scope:'bounded-header; no full-file timing or receiver proof',container:present(probe?.format,['format_name','start_time','duration','size','bit_rate']),
  playbackAudioSelection:movAudioSelection(probe),brands:present(probe?.format?.tags,['major_brand','minor_version','compatible_brands']),...(probe.movDisplayHeader?{movDisplayHeader:probe.movDisplayHeader}:{}),streams,
  selection:{video:main(videos),audio:main(audio),method:movAudioSelection(probe)?'verified-enabled-AAC-fallback; explicit-stream-index':'unique-or-explicit-default; executor mapping unchanged'},
  unknown:['edit-list-semantics','full-duration-PTS','receiver-compatibility'],
  normalizationRequired:streams.filter((s:any)=>s.codec_type==='video').flatMap((s:any)=>[...(s.bitDepth>8?['bit-depth']:[]),...(s.chroma&&s.chroma!=='420'?['chroma']:[]),...(s.color_range==='pc'?['range']:[]),
   ...(['smpte2084','arib-std-b67'].includes(s.color_transfer)||s.color_primaries==='bt2020'||['bt2020nc','bt2020c'].includes(s.color_space)||s.side_data_list?.some((d:any)=>/dovi|mastering display|content light/i.test(d.side_data_type??''))?['hdr-color']:[]),
   ...(s.side_data_list?.some((d:any)=>d.side_data_type==='Display Matrix')||s.tags.rotate&&Number(s.tags.rotate)!==0?['orientation']:[])])};
}
/** MOV uses the existing full-transcode executor only; no new copy/remux admission. */
// SDR P3-D65 with an explicit BT.709 or SMPTE 170M matrix and BT.709 transfer only.
export function p3MovSdr(v:any){
 return v?.codec_name==='h264'&&v.field_order==='progressive'&&
  ((v.pix_fmt==='yuvj420p'&&v.color_range==='pc')||(v.pix_fmt==='yuv420p'&&v.color_range==='tv'))&&
  v.color_primaries==='smpte432'&&['bt709','smpte170m'].includes(v.color_space)&&
  v.color_transfer==='bt709'&&ordinarySdr(v);
}
export function movInputIssue(filename:string,probe:any,hdr?:HdrNormalizationPlan):string|undefined {
 if(!/\.mov$/i.test(filename))return;
 const f=probe?.inputFacts;if(f?.version!==INPUT_FACTS_VERSION)return 'mov-input-facts-required';
 if(hdr&&JSON.stringify(hdr)!==JSON.stringify(hdrNormalizationPlan(probe)))return 'mov-hdr-plan-mismatch';
 const geometry=displayGeometry(probe.streams?.find((s:any)=>s.codec_type==='video'),probe.movDisplayHeader);
 const video=probe.streams?.find((s:any)=>s.codec_type==='video');
 const pixelConversion=!hdr&&avcSdrPixelConversion(video);
 const rangeOnlySdr=!hdr&&video?.color_range==='pc'&&/^yuvj?420p$/.test(video.pix_fmt??'');
 const pending=f.normalizationRequired?.filter((s:string)=>!(hdr&&['bit-depth','hdr-color'].includes(s))&&!(pixelConversion&&['bit-depth','chroma','range'].includes(s))&&(s!=='orientation'||!geometry.plan)&&(s!=='range'||!rangeOnlySdr));
 if(pending?.length)return 'mov-normalization-unverified:'+pending.join(',');
 if(geometry.issue)return 'mov-display-geometry-unverified:'+geometry.issue;
 const v=f.streams.filter((s:any)=>s.role==='video-candidate');
 if(v.length!==1)return 'mov-primary-stream-layout-unverified';
 if(!pixelConversion&&(v[0].bitDepth!==(hdr?10:8)||v[0].chroma!=='420'))return 'mov-pixel-format-unverified';
 if(geometry.plan){
  if(!['h264','hevc'].includes(v[0].codec_name)||!(v[0].field_order==='progressive'||v[0].codec_name==='hevc'&&!v[0].field_order&&probe.inputPictureStructure==='frame-sequence'))return 'mov-oriented-decoder-scan-unverified';
  if(!hdr&&!(p3MovSdr(video)&&p3MovSdr(v[0]))&&(!rangeOnlySdr&&v[0].color_range!=='tv'||[v[0].color_space,v[0].color_primaries,v[0].color_transfer].some(value=>value!=='bt709'&&!(rangeOnlySdr&&value===undefined))))return 'mov-oriented-sdr-color-unverified';
  const nominal=headerFrameRate(v[0].r_frame_rate),average=headerFrameRate(v[0].avg_frame_rate);
  if(!nominal||!average||!hdr&&(nominal>30.001||average>31)&&!avcHighRateCandidate(probe)&&probe.movDisplayHeader?.version!==1)return 'mov-oriented-temporal-rate-unverified';
 }
 if(v[0].side_data_list?.some((d:any)=>d.side_data_type==='Display Matrix'&&d.rotation===undefined))return 'mov-display-matrix-unverified';
 if([v[0].color_space,v[0].color_primaries,v[0].color_transfer].includes('smpte240m'))return 'mov-sdr-color-normalization-unverified';
 if(!hdr&&!ordinarySdr(v[0]))return 'mov-color-transfer-unverified';
}
/** Same plan at admission and runtime; missing/unsafe MOV facts cannot enable geometry filters. */
export function movGeometryPlan(filename:string,probe:any,hdr?:HdrNormalizationPlan){
 if(!/\.mov$/i.test(filename))return;
 const issue=movInputIssue(filename,probe,hdr);if(issue)throw Error(issue);
 return displayGeometry(probe.streams?.find((s:any)=>s.codec_type==='video'),probe.movDisplayHeader).plan;
}
