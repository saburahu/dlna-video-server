import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import {spawn} from 'node:child_process';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {audioCopyAnchor,audioCopyArguments,audioCopyRequest,AUDIO_COPY_SHIFT,type AudioCopyPlan} from './audio-copy-plan.js';
import {ffmpeg} from './prepare-executor.js';
import {matchingFingerprint} from './playback-shadow.js';
import {JitAudioClock} from './jit-audio-clock.js';
import {jitEncoderCancellation,waitJitDrain} from './jit-cancellation.js';
import {tsPackets,normalizeJitAudio,liveTts,jpBlocks,startupBlocks,newJitStats} from './jit-stream.js';
import {TsStabilityAudit} from './ts-stability-audit.js';
import {readPcr} from './core.js';
const stamp=(b:Buffer)=>((b[0]>>1)&7)*2**30+b[1]*2**22+(b[2]>>1)*2**15+b[3]*128+(b[4]>>1);
export class CopyVideoAudit {
 firstNalTypes:number[]=[];private first:Buffer[]=[];private firstBytes=0;private complete=false;private pcr?:number;
 minPts=Infinity;maxPts=-Infinity;minDtsMargin=Infinity;maxDtsMargin=-Infinity;
 feed(p:Buffer){const pid=((p[1]&31)<<8)|p[2],clock=readPcr(p,0);if(clock!==null)this.pcr=clock/300;
  if(pid!==256||!((p[3]>>4)&1))return;let pos=(p[3]&32)?5+p[4]:4;if(pos>=188)return;
  if(p[1]&64){if(this.firstBytes&&!this.complete){const b=Buffer.concat(this.first);for(let i=0;i+4<b.length;i++)if(b[i]===0&&b[i+1]===0&&b[i+2]===1)this.firstNalTypes.push(b[i+3]&31);assert(this.firstNalTypes.includes(7)&&this.firstNalTypes.includes(8)&&this.firstNalTypes.find(n=>n>=1&&n<=5)===5,'Copy startup needs SPS/PPS and IDR, not just a container key flag');this.complete=true;this.first=[];}
   assert.equal(p.readUIntBE(pos,3),1);assert(p[pos+7]&128);const pts=stamp(p.subarray(pos+9,pos+14)),dts=p[pos+7]&64?stamp(p.subarray(pos+14,pos+19)):pts;this.minPts=Math.min(this.minPts,pts);this.maxPts=Math.max(this.maxPts,pts);if(this.pcr!==undefined){const margin=(dts-this.pcr)/90000;this.minDtsMargin=Math.min(this.minDtsMargin,margin);this.maxDtsMargin=Math.max(this.maxDtsMargin,margin);assert(margin>=0&&margin<2,'DTS is not safely ahead of PCR');}pos+=9+p[pos+8];
  }
  if(!this.complete&&pos<188){this.first.push(Buffer.from(p.subarray(pos)));this.firstBytes+=188-pos;assert(this.firstBytes<=2*1024**2,'Copy first access unit exceeds bounded audit');}
 }
 ready(){assert(this.complete,'Copy IDR startup evidence incomplete');}
}
export function createAudioCopyRuntime(trace:(event:string,detail:any)=>void){
 const states=new Map<string,{client:string;active:boolean;executors:number;cancellations:number;kill?:()=>void;res?:ServerResponse;done?:Promise<void>;lastResult?:any}>();
 return {
  status:()=>[...states.values()].map(s=>({client:s.client,state:s.active?'streaming':'idle',active:s.active,executors:s.executors,maxConcurrentExecutors:1,cancellations:s.cancellations,lastResult:s.lastResult})),
  async stop(){for(const s of states.values()){s.kill?.();s.res?.destroy();}await Promise.all([...states.values()].map(s=>s.done?.catch(()=>{})));},
  async deliver(req:IncomingMessage,res:ServerResponse,plan:AudioCopyPlan,client:string,requestId:string,signal?:AbortSignal){
   const began=performance.now(),log=(event:string,detail:any={})=>trace('AUDIO_COPY_'+event,{requestId,client,seconds:(performance.now()-began)/1000,...detail});
   const {requested,end,status}=audioCopyRequest(req.method,req.headers,plan);
   if(status){log('REQUEST_REJECTED',{status,requested,end});res.writeHead(status,{'Content-Length':0}).end();return;}
   const same=async()=>{const s=await fs.stat(plan.source.path);assert(s.isFile()&&matchingFingerprint(plan.source,{path:plan.source.path,size:s.size,mtimeMs:s.mtimeMs}),'Copy source version changed');};await same();
   const anchor=await audioCopyAnchor(plan,requested,AbortSignal.any([AbortSignal.timeout(4250),...(signal?[signal]:[])]));
   const headers={'Content-Type':plan.transport.mime,'contentFeatures.dlna.org':plan.transport.features,'transferMode.dlna.org':'Streaming','Accept-Ranges':'none','Cache-Control':'no-store','TimeSeekRange.dlna.org':`npt=${anchor.actual.toFixed(6)}-/${plan.duration.toFixed(6)}`};
   log('PLAN',{plan,anchor,end,framing:'raw 192-byte TTS; no JP block headers',receiverVerified:false});
   if(req.method==='HEAD'){res.writeHead(200,headers).end();return;}
   signal?.throwIfAborted();const args=audioCopyArguments(plan,anchor,end),child=spawn(ffmpeg(),args,{windowsHide:true,stdio:['ignore','pipe','pipe']}),state={client,active:true,executors:1,cancellations:states.get(client)?.cancellations??0} as ReturnType<typeof states.get> & {};
   states.set(client,state);if(states.size>32){const old=[...states].find(([,s])=>!s.active);if(old)states.delete(old[0]);}
   let tail='',line='',failure:Error|undefined,bytes=0,firstBody:number|undefined,lastProgress=Date.now(),underruns=0,minLead=Infinity,maxLead=-Infinity,drains=0;
   const clock=new JitAudioClock(48000,2/48000),stats=newJitStats(),transport=new TsStabilityAudit({pmt:4096,pcr:256,video:256,audio:257}),video=new CopyVideoAudit();
   const done=new Promise<void>((resolve,reject)=>{child.once('error',reject);child.once('close',code=>{state.executors=0;log('EXECUTOR_EXIT',{pid:child.pid,code});code===0?resolve():reject(Error('Copy FFmpeg exited '+code+': '+tail));});});void done.catch(()=>{});state.done=done;
   const kill=jitEncoderCancellation(child),cancel=()=>kill();state.kill=kill;state.res=res;res.once('close',cancel);signal?.addEventListener('abort',cancel,{once:true});
   log('EXECUTOR_START',{pid:child.pid,args,strategy:'audio-transcode',videoEncoder:'copy'});
   child.stderr.on('data',b=>{lastProgress=Date.now();const text=String(b);tail=(tail+text).slice(-8192);line+=text;let i;while((i=line.indexOf('\n'))>=0){const s=line.slice(0,i);line=line.slice(i+1);try{for(const m of s.matchAll(/n:(\d+) pts:([\d+-]+) pts_time:\S+ fmt:\S+ channels:\d+ chlayout:\S+ rate:(\d+) nb_samples:(\d+)/g)){assert.equal(Number(m[1]),clock.frames);clock.push(Number(m[2])/48000,Number(m[4]),Number(m[3]));}if(/Error while decoding|Invalid data found|non.?monoton/i.test(s))throw Error('Copy input/mux clock error: '+s);}catch(e){failure=e as Error;kill();}}});
   const idle=setInterval(()=>{if(Date.now()-lastProgress>30000){failure=Error('Copy made no progress for 30s');kill();res.destroy(failure);}},1000);idle.unref();
   const checkTransport=()=>{for(const k of ['malformed','tei','scrambled','ccErrors','crcErrors','pcrBackwards','audioPtsGaps','audioInvalid'] as const)assert.equal(transport.counts[k],0,'Copy transport '+k);};
   const endpoint=()=>{video.ready();checkTransport();assert(clock.frames>0&&stats.audioFrames>0&&stats.videoPictures>0);const videoStart=video.minPts/90000-AUDIO_COPY_SHIFT,audioStart=stats.firstAudioPts!/90000-AUDIO_COPY_SHIFT,videoEnd=video.maxPts/90000-AUDIO_COPY_SHIFT+1/plan.fps,audioEnd=stats.lastAudioFramePts!/90000-AUDIO_COPY_SHIFT+1024/48000;
    assert(Math.abs(videoStart-anchor.actual)<.001,'Copy start differs from NPT');assert(Math.abs(audioStart-videoStart)<=.064,'Copy audio start difference');assert(Math.abs(audioEnd-videoEnd)<=.064,'Copy 64ms audio endpoint');assert(Math.abs(videoEnd-end)<=.125,'Copy output endpoint differs from requested segment');return {videoStart,audioStart,videoEnd,audioEnd,audioVideoEndDifference:audioEnd-videoEnd};};
   try{const input=(async function*(){for await(const b of child.stdout){lastProgress=Date.now();yield b as Buffer;}})();let index=0;
    const normalized=normalizeJitAudio(tsPackets(input),stats,1,{reordered:true,maxReorderTicks:90000});
    const audited=(async function*(){for await(const p of normalized){transport.feed(p,index++);video.feed(p);checkTransport();yield p;}})();
    const blocks=(async function*(){for await(const b of jpBlocks(liveTts(audited,stats),128))yield{...b,bytes:b.bytes.subarray(14)};})();
    let ended:ReturnType<typeof endpoint>|undefined;
    const ready=startupBlocks(blocks,1.2,(seconds,bufferBytes,reason)=>log('STARTUP',{seconds,bufferBytes,reason}),async()=>{await done;if(failure)throw failure;ended=endpoint();},32*1024**2);
    let pacingStart:number|undefined;for await(const b of ready){if(failure)throw failure;signal?.throwIfAborted();assert(!res.destroyed,'Copy disconnected');if(firstBody===undefined){video.ready();await same();res.writeHead(200,headers);res.flushHeaders();firstBody=(performance.now()-began)/1000;pacingStart=performance.now();log('FIRST_BODY',{headers,secondsToFirstBody:firstBody});}let elapsed=(performance.now()-pacingStart!)/1000,wait=(b.mediaSeconds-1.1-elapsed)*1000;if(wait>1)await new Promise(r=>setTimeout(r,wait));signal?.throwIfAborted();elapsed=(performance.now()-pacingStart!)/1000;const lead=b.mediaSeconds-elapsed;if(elapsed>3){minLead=Math.min(minLead,lead);maxLead=Math.max(maxLead,lead);if(lead<0)underruns++;}if(!res.write(b.bytes)){drains++;await waitJitDrain(res);}bytes+=b.bytes.length;}
    await done;if(failure)throw failure;ended??=endpoint();transport.finish();checkTransport();await same();assert.equal(underruns,0,'Copy underrun');res.end();state.lastResult={completed:true,bytes,firstBody,anchor,ended,stats,clock:{frames:clock.frames,samples:clock.samples,maxErrorSeconds:clock.maxErrorSeconds},transport:transport.finish(),video:{firstNalTypes:video.firstNalTypes,minDtsMargin:video.minDtsMargin,maxDtsMargin:video.maxDtsMargin},minLead,maxLead,underruns,drains};log('END',state.lastResult);
   }catch(e){kill();await done.catch(()=>{});if(res.destroyed||signal?.aborted)state.cancellations++;state.lastResult={completed:false,cancelled:res.destroyed||signal?.aborted,error:String(e),bytes,firstBody,stats};log('END',state.lastResult);throw e;}
   finally{clearInterval(idle);res.off('close',cancel);signal?.removeEventListener('abort',cancel);kill();await done.catch(()=>{});state.active=false;state.executors=0;state.res=undefined;state.kill=undefined;}
  }
 };
}
