import {execute,ffmpeg,ffprobe} from './prepare-executor.js';

export const MP4_AAC_ORIGIN='mp4-aac-origin-v1';
const frameSamples=1024, rate=48000, channels=2;
export const AAC_ORIGIN_FILTER="asettb=1/48000,asetpts='if(eq(N,0)*eq(PTS,1024),0,PTS)'";

export function mp4AacOriginCandidate(probe:any){
 const audio=probe?.streams?.filter((s:any)=>s.codec_type==='audio')??[];
 const a=audio[0];
 const count=Number(a?.nb_frames),duration=Number(a?.duration_ts);
 return audio.length===1&&String(probe.format?.format_name).split(',').includes('mp4')&&
  a.codec_name==='aac'&&a.profile==='LC'&&a.channels===channels&&a.channel_layout==='stereo'&&
  Number(a.sample_rate)===rate&&a.time_base==='1/48000'&&a.start_pts===frameSamples&&
  Number.isSafeInteger(count)&&count>=4&&Number.isSafeInteger(duration)&&duration===count*frameSamples;
}

export function verifyMp4AacOrigin(packets:unknown,pcm:Buffer,decodedLog:string){
 if(!Array.isArray(packets)||packets.length!==4)return false;
 if(!packets.every((p,i)=>p?.dts===i*frameSamples&&p.pts===Math.max(i,1)*frameSamples&&
   p.duration===frameSamples&&p.flags==='K__'&&!p.side_data_list?.length))return false;
 const frameBytes=frameSamples*channels*4;
 if(pcm.length!==3*frameBytes)return false;
 const frames=[...decodedLog.matchAll(/\bn:(\d+) pts:(\d+) pts_time:\S+ fmt:\S+ channels:2 chlayout:stereo rate:48000 nb_samples:1024\b/g)];
 if(frames.length<3||!frames.slice(0,3).every((m,i)=>Number(m[1])===i&&Number(m[2])===Math.max(i,1)*frameSamples))return false;
 let secondNonzero=false;
 for(let offset=0;offset<pcm.length;offset+=4){
  const sample=pcm.readFloatLE(offset);
  if(!Number.isFinite(sample)||offset<frameBytes&&sample!==0)return false;
  if(offset>=frameBytes&&offset<2*frameBytes&&sample!==0)secondNonzero=true;
 }
 return secondNonzero;
}

export async function inspectMp4AacOrigin(source:string,signal?:AbortSignal){
 const opts={windowsHide:true,timeout:4000,maxBuffer:256*1024,signal};
 const packets=await execute(ffprobe(),['-v','error','-select_streams','a:0','-read_intervals','%+#4',
  '-show_packets','-show_entries','packet=pts,dts,duration,flags:packet_side_data','-of','json',source],opts);
 if(packets.stderr)return false;
 const evidence=JSON.parse(packets.stdout).packets;
 // Avoid decoding even this prefix for ordinary MP4 files with the same start_pts.
 if(evidence?.[0]?.dts!==0||evidence?.[0]?.pts!==1024||evidence?.[1]?.pts!==1024)return false;
 const decoded=await execute(ffmpeg(),['-hide_banner','-nostdin','-loglevel','info','-threads','1','-copyts',
  '-i',source,'-map','0:a:0','-af','asettb=1/48000,ashowinfo','-frames:a','3',
  '-c:a','pcm_f32le','-f','f32le','pipe:1'],{...opts,encoding:'buffer'});
 return !/error while decoding|invalid data|corrupt decoded/i.test(decoded.stderr.toString())&&
  verifyMp4AacOrigin(evidence,decoded.stdout,decoded.stderr.toString());
}

export function repairedMp4AacEnd(probe:any):number|undefined{
 if(probe?.mp4AacOrigin!==MP4_AAC_ORIGIN||!mp4AacOriginCandidate(probe))return;
 return Number(probe.streams.find((s:any)=>s.codec_type==='audio').duration_ts)/rate;
}
