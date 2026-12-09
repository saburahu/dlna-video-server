import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {readPictures,IncrementalSelection,FULL_ANALYSIS_VERSION,pictureBytes,type PictureRecord,type FullAnalysis} from './full-cadence.js';
import {snapshotHash} from './playback-shadow.js';
import {fileFingerprint} from './file-fingerprint.js';
import {execute,ffprobe} from './prepare-executor.js';
import {streamCommand,compactFields} from './full-process.js';
import {reconstructTimestamp,type QuantizedTimingPolicy} from './quantized-timing.js';
import {SharedJitJobs} from './shared-jit-job.js';
import {retainedPresentationTimestamp} from './retained-pts.js';
export const SEEK_CHECKPOINT_VERSION='jit-keyframe-greedy-v4';
export interface SeekCheckpoint {pts:number;index:number;lastRetainedTimestamp?:number}
export interface SeekCache {version:string;fingerprint:{path:string;size:number;mtimeMs:number};policyFingerprint:string;minimumTicks:number;duration:number;frames:number;checkpoints:SeekCheckpoint[];origin:string;checksum?:string;timestampSource?:'packet'|'decoded';decodedTimeline?:{path:string;size:number;sha256:string};scannedThrough?:number;experimentalClock?:QuantizedTimingPolicy;retainedCorrectionTicks?:number}
export function checkpointSelection(pictures:PictureRecord[],minimum:number){const selector=new IncrementalSelection(minimum),checkpoints:SeekCheckpoint[]=[];for(const p of pictures){if(p.key||p.index===0)checkpoints.push({pts:p.pts,index:p.index,lastRetainedTimestamp:selector.last?.pts});selector.push(p);}return checkpoints;}
/** Missing packet duration is legal for VFR. Selection depends only on actual PTS;
 * zero denotes unknown duration, never a guessed fps or a changed timestamp. */
export function seekPacketPicture(f:Readonly<Record<string,string|undefined>>,scale:number):PictureRecord{
 const pts=Math.round(Number(f.pts)*scale),duration=f.duration===undefined||f.duration==='N/A'?0:Math.round(Number(f.duration)*scale);
 assert.ok(Number.isSafeInteger(pts)&&Number.isSafeInteger(duration)&&duration>=0,'Invalid source packet timestamp/duration');
 return {pts,duration,index:0,key:(f.flags??'').includes('K'),retained:false};
}
/** Packet timestamps only, bounded reorder queue; one picture/AU packet is required.
 * No video decode or encode. Fail closed if reorder exceeds bound/duplicate timestamps. */
export class PacketTimelineError extends Error {}
/** Reuse the fingerprinted clock for a single video track. A fixed MOV/MP4
 * track clock is self-contained. Otherwise require independent decoded evidence. */
export function seekTrackTimeBase(probe:any):string|undefined{
 const fixedTrackClock=String(probe?.format?.format_name).split(',').some(kind=>kind==='mov'||kind==='mp4');
 const video=probe?.streams?.filter((stream:any)=>stream.codec_type==='video')??[];
 if(video.length!==1||video[0].disposition?.attached_pic||typeof video[0].time_base!=='string')return;
 const timeBase=video[0].time_base;
 if(!/^[1-9]\d*\/[1-9]\d*$/.test(timeBase)||!timeBase.split('/').map(Number).every(Number.isSafeInteger))return;
 if(!fixedTrackClock&&probe.displayCadence?.decodedTimeBase!==timeBase)return;
 return timeBase;
}
export function packetPictures(source:string,interval?:string,signal?:AbortSignal,timeBase?:string){return sourcePictures(source,interval,false,signal,timeBase);}
export function decodedPictures(source:string,interval?:string,signal?:AbortSignal,timeBase?:string){return sourcePictures(source,interval,true,signal,timeBase);}

export function usesBoundedAudioGridSeek(probe:any,fixedGrid:boolean){
 return fixedGrid&&probe.streams?.some((s:any)=>s.codec_type==='audio'&&s.audioGapPadding===true)&&
  String(probe.format?.format_name).split(',').includes('mp4')&&Number(probe.format?.start_time)===0;
}

/** Fixed-grid plans can use a local decoded random-access window. No prior
 * picture is used to seed a greedy VFR selector on this path. */
export async function boundedGridSeek(source:string,requested:number,duration:number,minimumTicks:number,signal:AbortSignal,timeBase?:string){
 const start=Math.max(0,requested-2),end=Math.min(duration,requested+2);
 const target=Math.ceil(requested*90000);
 let anchor:PictureRecord|undefined,last:PictureRecord|undefined;
 for await(const picture of decodedPictures(source,`${start}%${end}`,signal,timeBase)){
  last=picture;
  if(picture.key&&picture.pts<=target)anchor=picture;
  if(picture.pts>=target&&anchor){
   return {requested,anchor:{pts:anchor.pts,index:anchor.index},firstVideoTicks:picture.pts,
    audioTrimTicks:Math.ceil(target/1920)*1920,minimumTicks,policyFingerprint:'bounded-display-grid-v1',
    preRollSeconds:(picture.pts-anchor.pts)/90000} satisfies JitSeekPlan;
  }
 }
 throw new JitSeekUnavailableError(requested,last);
}
async function* sourcePictures(source:string,interval:string|undefined,decoded:boolean,signal?:AbortSignal,timeBase?:string){
 signal?.throwIfAborted();
 const trackTimeBase=timeBase??JSON.parse((await execute(ffprobe(),['-v','error','-select_streams','v:0','-show_streams','-of','json',source],{windowsHide:true,timeout:30000,maxBuffer:1048576,signal})).stdout).streams[0].time_base;
 const [n,d]=trackTimeBase.split('/').map(Number),scale=n*90000/d;
 // A bounded channel permits the async consumer to propagate subprocess backpressure.
 const controller=new AbortController();const abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();const queue:PictureRecord[]=[];let wake:()=>void=()=>{},resume:()=>void=()=>{},done=false,error:unknown,index=0,previous=-Infinity;
 const sorted:PictureRecord[]=[];
 const emit=async(p:PictureRecord)=>{if(controller.signal.aborted)throw new Error('Timestamp reader closed');if(p.pts<=previous){if(!decoded)throw new PacketTimelineError('Packet timeline not one ordered picture/AU');throw new Error('Decoded display timeline is not strictly increasing');}previous=p.pts;p.index=index++;queue.push(p);wake();if(queue.length>=512)await new Promise<void>(r=>resume=r);};
 const args=['-v','error',...(decoded?['-threads','0']:[]),'-select_streams','v:0',...(interval?['-read_intervals',interval]:[]),...(decoded?['-show_frames','-show_entries','frame=pts,best_effort_timestamp,duration,key_frame']:['-show_packets','-show_entries','packet=pts,duration,flags']),'-of','compact=p=0',source];
 const task=streamCommand(ffprobe(),args,{signal:controller.signal,stdout:async line=>{const f=compactFields(line);if(decoded)f.pts=f.best_effort_timestamp??f.pts;if(f.pts===undefined||f.pts==='N/A'){if(!decoded)throw new PacketTimelineError('Packet PTS absent; decoded display timeline required');return;}const p=seekPacketPicture(decoded?{...f,pts:f.best_effort_timestamp??f.pts,flags:f.key_frame==='1'?'K':''}:f,scale);if(decoded){await emit(p);return;}sorted.push(p);sorted.sort((a,b)=>a.pts-b.pts);if(sorted.length>256)await emit(sorted.shift()!);}}).then(async result=>{if(decoded)assert.equal(result.tail.trim(),'','Decoded timestamp scan reported errors');for(const p of sorted)await emit(p);}).catch(e=>error=e).finally(()=>{done=true;wake();});
 try{while(!done||queue.length){if(!queue.length){await new Promise<void>(r=>wake=r);continue;}yield queue.shift()!;resume();}await task;if(error)throw error;}finally{signal?.removeEventListener('abort',abort);controller.abort();resume();await task;}
}
const jobs=new SharedJitJobs<SeekCache>();
export async function seekCheckpoints(source:string,minimumTicks:number,policyFingerprint:string,directory='data/jit-seek-cache',analysisDirectory='data/detailed-analysis',experimentalClock?:QuantizedTimingPolicy,signal?:AbortSignal,throughSeconds?:number,timeBase?:string,retainedCorrectionTicks=0,presentationEnd?:number){
 signal?.throwIfAborted();const st=await fs.stat(source),fingerprint={path:path.resolve(source),size:st.size,mtimeMs:st.mtimeMs};const key=snapshotHash(JSON.stringify({fingerprint,policyFingerprint,minimumTicks,version:SEEK_CHECKPOINT_VERSION,...(experimentalClock?{experimentalClock}: {}),...(retainedCorrectionTicks?{retainedCorrectionTicks}:{}),...(presentationEnd?{presentationEnd}:{})}));
 const result=await jobs.run(path.resolve(directory)+'/'+key,async signal=>{const file=path.join(directory,key+'.json');try{const c:SeekCache=JSON.parse(await fs.readFile(file,'utf8'));const {checksum,...body}=c;assert.equal(checksum,snapshotHash(JSON.stringify(body)));assert.equal(c.version,SEEK_CHECKPOINT_VERSION);assert.deepEqual(c.fingerprint,fingerprint);assert.equal(c.minimumTicks,minimumTicks);assert.equal(c.retainedCorrectionTicks??0,retainedCorrectionTicks);assert.equal(c.policyFingerprint,policyFingerprint);assert.ok(c.checkpoints.length&&c.frames>0);assert.ok((c.scannedThrough??c.duration)>=Math.min(c.duration,throughSeconds??c.duration));if(c.timestampSource==='decoded'){assert.ok(c.decodedTimeline);const fp=await fileFingerprint(c.decodedTimeline.path);assert.equal(fp.sha256,c.decodedTimeline.sha256);assert.equal(fp.size,c.decodedTimeline.size);}return c;}catch{}
 let pictures:AsyncIterable<PictureRecord>,duration:number,origin:string;
 const analysisKey=snapshotHash(JSON.stringify({fingerprint,version:FULL_ANALYSIS_VERSION}));
 try{const a:FullAnalysis=JSON.parse(await fs.readFile(path.join(analysisDirectory,analysisKey,'analysis.json'),'utf8'));assert.deepEqual(a.fingerprint,fingerprint);const fp=await fileFingerprint(a.timeline.path);assert.equal(fp.sha256,a.timeline.sha256);assert.equal(fp.size,a.timeline.size);pictures=readPictures(a.timeline.path);duration=presentationEnd??a.durationSeconds;origin='fingerprint/checksum-validated compact detailed cache';}
 catch{signal.throwIfAborted();const p=JSON.parse((await execute(ffprobe(),['-v','error','-show_format','-of','json',source],{windowsHide:true,timeout:30000,maxBuffer:1048576,signal})).stdout);duration=presentationEnd??Number(p.format.duration);pictures=packetPictures(source,throughSeconds===undefined?undefined:`%${Math.min(duration,throughSeconds)}`,signal,timeBase);origin='on-demand packet timestamp scan; no full decode/encode';}
 let selector=new IncrementalSelection(minimumTicks,retainedCorrectionTicks),checkpoints:SeekCheckpoint[]=[],timestampSource:'packet'|'decoded'='packet';let decodedTimeline:SeekCache['decodedTimeline'];
 const collect=async(input:AsyncIterable<PictureRecord>)=>{for await(const p of input){if(p.key||p.index===0)checkpoints.push({pts:p.pts,index:p.index,lastRetainedTimestamp:selector.last?.pts});selector.push(experimentalClock?{...p,pts:reconstructTimestamp(p.pts,experimentalClock).pts}:p);}};
 try{await collect(pictures);}catch(e){if(!(e instanceof PacketTimelineError))throw e;
 // Edited GOP joins may have ambiguous packet PTS. Use actual decoded display timestamps.
 // Do not sort, repair, or relax validation of the decoded display timeline.
 selector=new IncrementalSelection(minimumTicks,retainedCorrectionTicks);checkpoints=[];timestampSource='decoded';
 await fs.mkdir(directory,{recursive:true});const timelinePath=path.join(directory,key+'.'+randomUUID()+'.pictures.bin'),temporaryTimeline=timelinePath+'.'+randomUUID()+'.tmp',out=await fs.open(temporaryTimeline,'wx');
 const recorded=(async function*(){const buffer:Buffer[]=[];for await(const p of decodedPictures(source,throughSeconds===undefined?undefined:`%${Math.min(duration,throughSeconds)}`,signal,timeBase)){buffer.push(pictureBytes(p));if(buffer.length>=512){await out.writeFile(Buffer.concat(buffer));buffer.length=0;}yield p;}if(buffer.length)await out.writeFile(Buffer.concat(buffer));})();
 let collected=false;try{await collect(recorded);collected=true;}finally{await out.close();if(!collected)await fs.rm(temporaryTimeline,{force:true});}
 await fs.rename(temporaryTimeline,timelinePath);decodedTimeline=await fileFingerprint(timelinePath);origin='on-demand decoded display timestamp fallback after ambiguous packet timeline';}
 assert.ok(checkpoints.length&&Number.isFinite(duration));signal?.throwIfAborted();const after=await fs.stat(source);assert.equal(after.size,st.size);assert.equal(after.mtimeMs,st.mtimeMs);
 const cache:SeekCache={version:SEEK_CHECKPOINT_VERSION,fingerprint,minimumTicks,policyFingerprint,duration,frames:selector.count,checkpoints,origin,timestampSource,scannedThrough:Math.min(duration,throughSeconds??duration),...(decodedTimeline?{decodedTimeline}:{}),...(experimentalClock?{experimentalClock}: {}),...(retainedCorrectionTicks?{retainedCorrectionTicks}:{})};cache.checksum=snapshotHash(JSON.stringify(cache));await fs.mkdir(directory,{recursive:true});const temporary=file+'.'+randomUUID()+'.tmp';try{await fs.writeFile(temporary,JSON.stringify(cache));await fs.rename(temporary,file);}finally{await fs.rm(temporary,{force:true});}return JSON.parse(JSON.stringify(cache)) as SeekCache;},signal);
 signal?.throwIfAborted();
 if((result.scannedThrough??result.duration)<Math.min(result.duration,throughSeconds??result.duration))return seekCheckpoints(source,minimumTicks,policyFingerprint,directory,analysisDirectory,experimentalClock,signal,throughSeconds,timeBase,retainedCorrectionTicks,presentationEnd);
 return result;
}
export function jitPresentationStart(seek:JitSeekPlan|undefined,videoOnly:boolean){
 if(!seek)return 0;
 return (videoOnly?seek.firstVideoTicks:Math.min(seek.firstVideoTicks,seek.audioTrimTicks-1920))/90000;
}
export interface JitSeekPlan {requested:number;anchor:SeekCheckpoint;firstVideoTicks:number;audioTrimTicks:number;minimumTicks:number;policyFingerprint:string;preRollSeconds:number;indexFallback?:string;decodeFromStart?:boolean}
/** An AVI demuxer index seek, even -ss 0, is not equivalent to opening the file.
 * Retain original decoded timestamps when replaying an origin-based timeline. */
export function aviOriginSeek(seek:JitSeekPlan,format:string|undefined,cache:SeekCache):JitSeekPlan {
 if(!format?.split(',').includes('avi'))return seek;
 const first=cache.checkpoints[0];if(!first||first.index!==0||first.pts<0)return seek;
 const required=seek.anchor.index===0&&(cache.timestampSource==='decoded'||seek.indexFallback?.startsWith('sequential packet scan'));
 return required?{...seek,decodeFromStart:true}:seek;
}

export const MPEG2_AVI_ORIGIN_PROBE_SECONDS = 3;

/** A trim inside the initial picture interval can still require the initial
 * decode state. Extend origin replay only through the next dependent picture. */
export async function mpeg2AviOriginSeek(seek: JitSeekPlan, cache: SeekCache, signal?: AbortSignal): Promise<JitSeekPlan> {
 const first = cache.checkpoints[0];
 const limit = Math.min(cache.scannedThrough ?? cache.duration, MPEG2_AVI_ORIGIN_PROBE_SECONDS) * 90000;
 if (!first || first.index !== 0 || first.pts < 0 || first.pts >= limit || seek.firstVideoTicks >= limit) return seek;
 signal?.throwIfAborted();
 const replay = {
  ...seek, anchor: first, decodeFromStart: true, preRollSeconds: seek.firstVideoTicks / 90000,
  indexFallback: 'AVI origin replay from bounded source evidence',
 };
 if (seek.firstVideoTicks <= first.pts) return replay;
 if (cache.timestampSource !== 'decoded' || !cache.decodedTimeline) return seek;
 for await (const picture of readPictures(cache.decodedTimeline.path)) {
  signal?.throwIfAborted();
  if (picture.index === 0) continue;
  if (picture.index === 1 && !picture.key && picture.pts < limit && picture.pts >= seek.firstVideoTicks) return replay;
  break;
 }
 return seek;
}
/** A valid container NPT need not have a usable video picture. This is an
 * unsupported temporal interval, not an encoder/server failure. Never rewind,
 * duplicate the last picture, or infer display duration from nominal fps. */
export class JitSeekUnavailableError extends Error {
 readonly code='jit-seek-no-video-picture';
 constructor(readonly requested:number,readonly lastPicture?:{pts:number;duration:number}){super('No retained picture at or after requested time');this.name='JitSeekUnavailableError';}
}
/** OP10 advertises time seeking: an unavailable temporal range is416, not the
 *406 used for an unsupported DLNA operation. Without an explicit time request
 *and observed source picture evidence, retain a preparation failure (503).
 *Never invent a byte Content-Range for this time-only, generated resource. */
export function jitSeekFailureStatus(error:unknown,timeSeekRequested:boolean):416|503{
 return timeSeekRequested&&error instanceof JitSeekUnavailableError&&error.lastPicture!==undefined?416:503;
}
const seekResolutions=new SharedJitJobs<JitSeekPlan>();
const resolvedSeekPlans=new Map<string,JitSeekPlan>();
const MAX_RESOLVED_SEEKS=32;

/** A successful local resolution can be reused by HEAD and GET. Only a
 * validated checkpoint version participates; commit results for the same file
 * fingerprint and exact requested time. The caller still owns its cancellation. */
export async function resolveJitSeek(source:string,cache:SeekCache,requested:number,signal?:AbortSignal,timeBase?:string){
 signal?.throwIfAborted();
 if(!cache.checksum||path.resolve(source)!==cache.fingerprint.path||cache.timestampSource!=='packet')
  return resolveJitSeekFromSource(source,cache,requested,signal,timeBase);
 const key=JSON.stringify([cache.fingerprint,cache.checksum,requested,timeBase]);
 const checkSource=async()=>{
  const st=await fs.stat(source);
  assert.equal(st.size,cache.fingerprint.size,'Seek source size changed');
  assert.equal(st.mtimeMs,cache.fingerprint.mtimeMs,'Seek source timestamp changed');
 };
 await checkSource();signal?.throwIfAborted();
 const ready=resolvedSeekPlans.get(key);
 if(ready){
  resolvedSeekPlans.delete(key);resolvedSeekPlans.set(key,ready);
  return {...ready,anchor:{...ready.anchor}};
 }
 const resolved=await seekResolutions.run(key,async jobSignal=>{
  const plan=await resolveJitSeekFromSource(source,cache,requested,jobSignal,timeBase);
  await checkSource();jobSignal.throwIfAborted();
  resolvedSeekPlans.set(key,plan);
  if(resolvedSeekPlans.size>MAX_RESOLVED_SEEKS)resolvedSeekPlans.delete(resolvedSeekPlans.keys().next().value!);
  return plan;
 },signal);
 signal?.throwIfAborted();
 return {...resolved,anchor:{...resolved.anchor}};
}

async function resolveJitSeekFromSource(source:string,cache:SeekCache,requested:number,signal?:AbortSignal,timeBase?:string){assert.ok(requested>=0&&requested<cache.duration);assert.ok((cache.scannedThrough??cache.duration)>requested,'Seek exceeds validated checkpoint coverage');const target=Math.ceil(requested*90000);let anchor=cache.timestampSource==='decoded'?cache.checkpoints[0]:cache.checkpoints.filter(p=>p.pts<=target).at(-1)??cache.checkpoints[0];let last=anchor.lastRetainedTimestamp,firstVideoTicks:number|undefined,indexFallback:string|undefined,lastPicture:{pts:number;duration:number}|undefined,anchorFound=cache.timestampSource==='decoded';
 // Ambiguous packet timelines require decoding from the beginning: FFmpeg's best-effort
 // timestamp fault counters reset on decoder restart. A later keyframe alone cannot
 // reproduce those counters. Read the validated compact timeline, then pre-roll from 0.
 for await(const p of cache.timestampSource==='decoded'?readPictures(cache.decodedTimeline!.path):packetPictures(source,`${Math.max(0,anchor.pts/90000-.001)}%${Math.min(cache.duration,requested+3)}`,signal,timeBase)){signal?.throwIfAborted();lastPicture={pts:p.pts,duration:p.duration};if(p.pts<anchor.pts)continue;if(p.pts===anchor.pts)anchorFound=true;if(!anchorFound)break;const pts=cache.experimentalClock?reconstructTimestamp(p.pts,cache.experimentalClock).pts:p.pts;const result=retainedPresentationTimestamp(pts,last,cache.minimumTicks,cache.retainedCorrectionTicks??0);if(result!==undefined){last=result;if(result>=target&&(!cache.retainedCorrectionTicks||result<cache.duration*90000)){firstVideoTicks=result;break;}}}
 if(firstVideoTicks===undefined&&cache.timestampSource!=='decoded'){
  // Some old ASF/AVI indexes return EOF for an otherwise valid timestamp.
  // Replay the original packet sequence and greedy state from its first anchor;
  // pre-roll the encoder from the same point. No sorting/repair/clock relaxation.
  anchor=cache.checkpoints[0];last=anchor.lastRetainedTimestamp;
  for await(const p of packetPictures(source,`%${Math.min(cache.duration,requested+3)}`,signal,timeBase)){
   lastPicture={pts:p.pts,duration:p.duration};if(p.pts<anchor.pts)continue;const pts=cache.experimentalClock?reconstructTimestamp(p.pts,cache.experimentalClock).pts:p.pts;
   const result=retainedPresentationTimestamp(pts,last,cache.minimumTicks,cache.retainedCorrectionTicks??0);if(result!==undefined){last=result;if(result>=target&&(!cache.retainedCorrectionTicks||result<cache.duration*90000)){firstVideoTicks=result;break;}}
  }
  indexFallback='sequential packet scan and decoder pre-roll after missing indexed anchor';
 }
 if(firstVideoTicks===undefined)throw new JitSeekUnavailableError(requested,lastPicture);return {requested,anchor,firstVideoTicks,...(indexFallback?{indexFallback}:{}),audioTrimTicks:Math.ceil(target/1920)*1920,minimumTicks:cache.minimumTicks,policyFingerprint:cache.policyFingerprint,preRollSeconds:firstVideoTicks/90000-anchor.pts/90000} satisfies JitSeekPlan;
}
