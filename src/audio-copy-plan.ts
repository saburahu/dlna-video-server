import assert from 'node:assert/strict';
import {snapshotHash,type Fingerprint} from './playback-shadow.js';
import {sourceProtection} from './source-protection.js';
import {headerFrameRate} from './display-cadence.js';
import {execute,ffprobe} from './prepare-executor.js';
import type {IncomingHttpHeaders} from 'node:http';
import {parseTimeSeek,timeSeekErrorStatus} from './time-seek.js';
export const AUDIO_COPY_PROFILE='avc-copy-aac-ts-experiment-v1';
export const AUDIO_COPY_FEATURES='DLNA.ORG_OP=10;DLNA.ORG_CI=1';
export const AUDIO_COPY_PROTOCOL='http-get:*:video/vnd.dlna.mpeg-tts:'+AUDIO_COPY_FEATURES;
export const AUDIO_COPY_SHIFT=1.4;
export interface AudioCopyPlan {
 version:typeof AUDIO_COPY_PROFILE;strategy:'audio-transcode';source:Fingerprint;videoIndex:number;audioIndex:number;
 duration:number;fps:number;video:{codec:'h264';profile:string;level:number;width:number;height:number;pixelFormat:'yuv420p';color:unknown};
 audio:{sourceCodec:string;codec:'aac';format:'mpeg2-aac-lc';rate:48000;channels:2};
 transport:{mime:'video/vnd.dlna.mpeg-tts';framing:'tts192';features:string;protocolInfo:string;seek:'time';byteRange:false};
 bitrate:{average:number;peak:'unverified'};receiver:'unverified-isolated-experiment';binding:string;
}
/** Explicit experiment permission is NOT receiver codec/4K evidence. Normal launchers remain unchanged. */
export function audioCopyPlan(entry:{fingerprint:Fingerprint;lightweightProbe?:any;sourceStale?:boolean},policy:any,remote:string,experimentEnabled:boolean):{plan?:AudioCopyPlan;reason:string}{
 const trial=policy?.audioCopyTrial;
 if(!experimentEnabled||trial?.version!==AUDIO_COPY_PROFILE||trial.enabled!==true||trial.scope!=='isolated-experiment')return {reason:'copy-trial-disabled'};
 const peers=(policy.capabilities??[]).filter((c:any)=>c.remoteIp?.replace(/^::ffff:/,'')===remote.replace(/^::ffff:/,''));
 if(peers.length!==1||snapshotHash(peers[0].sink??'')!==peers[0].sinkHash)return {reason:'copy-request-receiver-binding-unverified'};
 const p=entry.lightweightProbe,s=p?.streams??[],videos=s.filter((x:any)=>x.codec_type==='video'&&!x.disposition?.attached_pic),audio=s.filter((x:any)=>x.codec_type==='audio');
 if(entry.sourceStale||!p||sourceProtection(p)||!String(p.format?.format_name).split(',').includes('mp4'))return {reason:'copy-container-or-source-unverified'};
 const v=videos[0],a=audio[0],fps=headerFrameRate(v?.avg_frame_rate),duration=Number(p.format?.duration),rate=Number(p.format?.bit_rate);
 if(videos.length!==1||audio.length!==1||!s.every((x:any)=>Number.isSafeInteger(x.index)&&x.index>=0)||new Set(s.map((x:any)=>x.index)).size!==s.length)return {reason:'copy-stream-selection-unverified'};
 if(v.codec_name!=='h264'||!['High','Main'].includes(v.profile)||!(v.level>0&&v.level<=51)||v.pix_fmt!=='yuv420p'||v.field_order!=='progressive'||![v.width,v.height].every(Number.isSafeInteger)||v.width<=0||v.height<=0||v.width>3840||v.height>2160||!fps||fps>30.1||fps<23)return {reason:'copy-video-scope-unverified'};
 if(v.color_range!=='tv'||v.color_space!=='bt709'||v.color_primaries!=='bt709'||!['bt709','iec61966-2-4'].includes(v.color_transfer)||v.side_data_list?.length||v.tags?.rotate&&Number(v.tags.rotate)!==0)return {reason:'copy-color-or-orientation-unverified'};
 if(!['pcm_s16be','pcm_s16le'].includes(a.codec_name)||Number(a.sample_rate)!==48000||a.channels!==2||!['stereo',undefined].includes(a.channel_layout))return {reason:'copy-pcm-clock-scope-unverified'};
 if(!(duration>0)||!Number.isFinite(duration)||!(rate>0&&rate<=120e6)||Number(v.start_time)!==0||Number(a.start_time)!==0||!Number.isFinite(Number(a.duration))||a.duration===null||Math.abs(Number(a.duration)-duration)>.064)return {reason:'copy-source-clock-or-bitrate-unverified'};
 const body={version:AUDIO_COPY_PROFILE as typeof AUDIO_COPY_PROFILE,strategy:'audio-transcode' as const,source:{...entry.fingerprint},videoIndex:v.index,audioIndex:a.index,duration,fps,
 video:{codec:'h264' as const,profile:v.profile,level:v.level,width:v.width,height:v.height,pixelFormat:'yuv420p' as const,color:{range:v.color_range,matrix:v.color_space,primaries:v.color_primaries,transfer:v.color_transfer}},
 audio:{sourceCodec:a.codec_name,codec:'aac' as const,format:'mpeg2-aac-lc' as const,rate:48000 as const,channels:2 as const},
 transport:{mime:'video/vnd.dlna.mpeg-tts' as const,framing:'tts192' as const,features:AUDIO_COPY_FEATURES,protocolInfo:AUDIO_COPY_PROTOCOL,seek:'time' as const,byteRange:false as const},
 bitrate:{average:rate,peak:'unverified' as const},receiver:'unverified-isolated-experiment' as const};
 return {plan:{...body,binding:snapshotHash(JSON.stringify([body,peers[0].deviceId,peers[0].sinkHash,remote]))},reason:'explicit-experiment-only; source headers are not receiver proof'};
}
export interface CopyAnchor {requested:number;actual:number;firstDts:number;firstPts:number;scope:string}
/** Validate before queue admission: malformed/unsupported requests must not cancel a playing stream. */
export function audioCopyRequest(method:string|undefined,headers:IncomingHttpHeaders,plan:AudioCopyPlan):{status?:number;requested:number;end:number}{
 let requested=0,end=plan.duration;
 if(headers.range)return {status:400,requested,end};
 if(method!=='GET'&&method!=='HEAD')return {status:405,requested,end};
 try{if(headers['timeseekrange.dlna.org']){const r=parseTimeSeek(String(headers['timeseekrange.dlna.org']),plan.duration);requested=r.start;end=r.end;}}
 catch(e){return {status:timeSeekErrorStatus(e),requested,end};}
 return {requested,end,...(end!==plan.duration?{status:406}:{})};
}
/** Demux seek + bounded packet evidence, no full-file index or decode. Keeps leading reordered pictures. */
export async function audioCopyAnchor(plan:AudioCopyPlan,requested:number,signal?:AbortSignal):Promise<CopyAnchor>{
 assert.ok(requested>=0&&requested<plan.duration);
 const result=JSON.parse((await execute(ffprobe(),['-v','error','-probesize','4194304','-analyzeduration','2000000','-read_intervals',`${requested}%+#24`,'-select_streams',String(plan.videoIndex),'-show_packets','-show_entries','packet=pts_time,dts_time,flags','-of','json',plan.source.path],{windowsHide:true,timeout:3000,maxBuffer:262144,signal})).stdout);
 const packets=result.packets??[];assert.ok(packets.length&&packets[0].flags?.includes('K'),'Copy seek requires a demux random access packet');
 const pts=packets.map((p:any)=>Number(p.pts_time)),dts=packets.map((p:any)=>Number(p.dts_time));assert.ok([...pts,...dts].every(Number.isFinite));assert.ok(dts.every((t:number,i:number)=>!i||t>dts[i-1]),'Copy DTS reverses');
 const actual=Math.max(0,Math.min(...pts));assert.ok(actual<=requested+.125&&requested-actual<=5,'Copy keyframe pre-roll exceeds bounded seek scope');
 return {requested,actual,firstDts:dts[0],firstPts:pts[0],scope:'first 24 demux packets; IDR/SPS/PPS checked in generated TS before HTTP body'};
}
export function audioCopyArguments(plan:AudioCopyPlan,anchor:CopyAnchor,end=plan.duration){
 assert.ok(end===plan.duration,'Copy finite-end trimming is not validated');
 return ['-hide_banner','-nostdin','-nostats','-v','info','-noaccurate_seek','-copyts','-ss',String(anchor.requested),'-probesize','4194304','-analyzeduration','2000000','-i',plan.source.path,
 '-map',`0:${plan.videoIndex}`,'-map',`0:${plan.audioIndex}`,'-map_metadata','-1','-map_chapters','-1','-c:v','copy','-bsf:v','h264_mp4toannexb',
 '-af',`atrim=start=${anchor.actual},aresample=48000,asettb=1/48000,ashowinfo,asetpts=STARTPTS+N`,'-c:a','aac','-profile:a','mpeg2_aac_low','-aac_pns','0','-ar','48000','-ac','2','-b:a','192k',
 '-mpegts_copyts','1','-muxdelay','0.7','-output_ts_offset',String(AUDIO_COPY_SHIFT),'-avoid_negative_ts','disabled','-streamid','0:256','-streamid','1:257','-mpegts_pmt_start_pid','4096','-mpegts_flags','+resend_headers','-pcr_period','20','-pat_period','0.1','-flush_packets','1','-f','mpegts','pipe:1'];
}
