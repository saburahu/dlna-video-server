import {mpeg2ColorPlan} from './mpeg2-color-normalization.js';
import {sourceAudioEndpoint} from './jit-segment.js';

export const MKV_H264_AUDIO_PAIR = 'mkv-h264-two-aaclc-or-vorbis-48k-stereo-v1';

/** Limited branch-trial scope, not a receiver compatibility guarantee. The caller
 * still requires current identity, explicit receiver enrollment and URL binding. */
export function containerAacPair(probe:any,normalizedMpeg2=false){
 const color=normalizedMpeg2&&mpeg2ColorPlan(probe);
 const streams=probe?.streams??[],a=streams.filter((s:any)=>s.codec_type==='audio'),v=streams.filter((s:any)=>s.codec_type==='video');
 if(a.length!==2||v.length!==1||new Set(streams.map((s:any)=>s.index)).size!==streams.length||!streams.every((s:any)=>Number.isSafeInteger(s.index)&&s.index>=0))return;
 const formats=String(probe.format?.format_name??'').split(','),video=v[0],duration=Number(probe.format?.duration),[n,d]=String(video.avg_frame_rate).split('/').map(Number);
 if(!(duration>0&&Number.isFinite(duration)&&video.width>0&&video.width<=1920&&video.height>0&&video.height<=1080&&(video.pix_fmt==='yuv420p'||color)))return;
 const mp4=formats.includes('mp4')&&video.codec_name==='h264'&&(video.profile==='High'||color&&video.profile==='Main')&&video.field_order==='progressive'&&Number.isFinite(n/d)&&Math.abs(n/d-24000/1001)<=.002;
 const frameSequence=video.field_order==='progressive'||['unknown',undefined].includes(video.field_order)&&probe.inputPictureStructure==='frame-sequence';
 const mkv=formats.includes('matroska')&&video.codec_name==='hevc'&&video.profile==='Main'&&frameSequence&&Number.isFinite(n/d)&&n/d>0&&n/d<=61;
 const mkvH264=formats.includes('matroska')&&video.codec_name==='h264'&&['Main','High'].includes(video.profile)&&Number(video.level)>0&&Number(video.level)<=41&&
  video.field_order==='progressive'&&video.time_base==='1/1000'&&Math.abs(Number(video.start_time))<=.003&&Number(probe.format.start_time)===0&&
  !video.disposition?.attached_pic&&(color||video.pix_fmt==='yuv420p'&&video.color_range!=='pc'&&
  ![video.color_space,video.color_transfer,video.color_primaries].includes('smpte240m'))&&
  !['smpte2084','arib-std-b67'].includes(video.color_transfer)&&video.color_primaries!=='bt2020'&&
  !['bt2020nc','bt2020c'].includes(video.color_space)&&
  !video.side_data_list?.some((d:any)=>/mastering display|content light|dovi|hdr10/i.test(String(d.side_data_type)))&&
  Math.abs(n/d-24000/1001)<=.002;
 if(!mp4&&!mkv&&!mkvH264)return;
 if(!a.every((s:any)=>(s.codec_name==='aac'&&s.profile==='LC'||mkvH264&&s.codec_name==='vorbis')&&Number(s.sample_rate)===48000&&s.channels===2&&s.channel_layout==='stereo'&&s.time_base===(mp4?'1/48000':'1/1000')&&Number.isFinite(Number(s.start_time))&&Math.abs(Number(s.start_time))<=.003))return;
 const endpoints=[sourceAudioEndpoint(probe,0),sourceAudioEndpoint(probe,1)];
 if(!endpoints.every(e=>e!==undefined&&Number.isFinite(e)&&e>0&&e<=duration+.064)||Math.abs(endpoints[0]!-endpoints[1]!)>.064)return;
 if(![...a.map((s:any)=>s.codec_name),video.codec_name].every(c=>probe.executionDecoders?.includes(c)))return;
 return {version:mp4?'mp4-h264-two-aaclc-48k-stereo-v1' as const:mkvH264?MKV_H264_AUDIO_PAIR:'mkv-hevc-two-aaclc-48k-stereo-v1' as const,endpoints};
}
