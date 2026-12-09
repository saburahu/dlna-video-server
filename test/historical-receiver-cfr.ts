// Preserve historical admission decisions for regression comparisons only.
import {COMPATIBLE_CONTAINER_CFR} from '../src/compatible-container-cfr.js';
import {RECEIVER_PLAYBACK_VERSION} from '../src/receiver-playback-profile.js';
import {H264_AVI_CFR,matchingH264AviCfrTrial,type ReceiverH264AviCfrTrial} from '../src/receiver-h264-avi-cfr-trial.js';
import {receiverCfrTrial,type ReceiverCfrTrial,type ReceiverCfr} from '../src/receiver-cfr-trial.js';
import {matchingReceiverWmvCfrTrial,WMV_RECEIVER_CFR,type ReceiverWmvCfrTrial} from '../src/receiver-wmv-cfr-trial.js';
import type {CapabilitySnapshot,Fingerprint} from '../src/playback-shadow.js';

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

/** Metadata eligibility is only the first gate. Pre-CFR decoded timestamps and
 * decoder errors are audited during GET, so fps cannot conceal input gaps. */
export function automaticReceiverCfr(cap:CapabilitySnapshot|undefined,p:any,avc:boolean):ReceiverCfr|undefined {
 if(!avc||cap?.playbackProfile?.version!==RECEIVER_PLAYBACK_VERSION||cap.playbackProfile.id!=='regza-intel-server-cfr-v1'||cap.implementation?.family!=='intel-upnp-layout')return;
 if(compatibleContainerCfrInput(p))return COMPATIBLE_CONTAINER_CFR;
 const videos=p?.streams?.filter((s:any)=>s.codec_type==='video')??[],v=videos[0],audios=p?.streams?.filter((s:any)=>s.codec_type==='audio')??[];
 if(videos.length!==1||!(v.width>0&&v.width<=720&&v.height>0&&v.height<=576)||v.pix_fmt!=='yuv420p'||!['progressive','unknown',undefined].includes(v.field_order)||!audios.length||audios.length>2)return;
 const rate=v.avg_frame_rate==='0/0'||v.avg_frame_rate===undefined?v.r_frame_rate:v.avg_frame_rate;
 const [n,d]=String(rate).split('/').map(Number),wmaPro=audios.every((a:any)=>a.codec_name==='wmapro');
 if(!Number.isFinite(n/d)||!(wmaPro&&p.format?.format_name==='asf'?[24000/1001,30000/1001]:[24000/1001]).some(r=>Math.abs(n/d-r)<.002))return;
 if(!audios.every((a:any)=>(wmaPro&&audios.length===1?[44100,48000].includes(Number(a.sample_rate)):Number(a.sample_rate)===48000)&&a.channels===2))return;
 if(p.format?.format_name==='asf'&&v.codec_name==='wmv3'&&v.profile==='Main'&&audios.every((a:any)=>['wmav2','wmapro'].includes(a.codec_name)))return 'receiver-wmv3-cfr-30000-1001-trial-v1';
 if(p.format?.format_name==='avi'&&v.field_order==='progressive'&&audios.every((a:any)=>a.codec_name==='mp3')){
  if(v.codec_name==='h264'&&v.profile==='High')return 'receiver-h264-avi-cfr-30000-1001-trial-v1';
  if(v.codec_name==='msmpeg4v3')return 'receiver-cfr-30000-1001-v1';
 }
}

export function receiverVideoCfrTrial(avi:ReceiverCfrTrial[]|undefined,wmv:ReceiverWmvCfrTrial[]|undefined,cap:CapabilitySnapshot|undefined,probe:any,avc:boolean,fingerprint:Fingerprint,h264?:ReceiverH264AviCfrTrial[],automaticBound=false):ReceiverCfr|undefined{
 const explicit=matchingReceiverWmvCfrTrial(wmv,cap,probe,avc,fingerprint)?WMV_RECEIVER_CFR:receiverCfrTrial(avi,cap,probe,avc)??(matchingH264AviCfrTrial(h264,cap,probe,avc,fingerprint)?H264_AVI_CFR:undefined);
 if(explicit)return explicit;
 // Disabled, stale, ambiguous or malformed relevant exceptions veto inference.
 const own=(t:{deviceId:string})=>t.deviceId===cap?.deviceId;
 if(avi?.some(own)&&probe?.streams?.some((s:any)=>s.codec_name==='msmpeg4v3'))return;
 if(wmv?.some(t=>own(t)&&(!t.videoEvidence?.fingerprint||t.videoEvidence.fingerprint.path===fingerprint.path)))return;
 if(h264?.some(t=>own(t)&&(!t.evidence?.fingerprint||t.evidence.fingerprint.path===fingerprint.path)))return;
 return automaticBound?automaticReceiverCfr(cap,probe,avc):undefined;
}
