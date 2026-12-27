import {openings} from './jit-opening.js';
import {AVC_5994_JIT} from './avc-5994-jit.js';
import {receiverAvcFrameRate,type ReceiverAvcFrameRate} from './receiver-avc-frame-rate.js';
import {jitPlaybackProbe} from './mov-audio-selection.js';
import {cameraTsInput,cameraTsSeek} from './camera-ts-input.js';
import {startHdrPipeline} from './hdr-jit-pipeline.js';
import {jitEncoderArguments,selectJitVideoExecution,type JitVideoExecution} from './jit-video-arguments.js';
import {inspectMovDisplayHeader} from './mov-display-header.js';
import {inputFacts,movGeometryPlan,p3MovSdr} from './input-facts.js';
import {avcHighRateEligible,COMMON_AVC_CFR,commonAvcCadence} from './compatible-container-cfr.js';
import {streamCoverage} from './jit-coverage.js';
import {mpeg2ColorInput,mpeg2ColorPlan,mpeg2ColorCodes,normalizedMpeg2Arguments,Mpeg2ColorDecodedAudit,Mpeg2DecodedSafetyAudit} from './mpeg2-color-normalization.js';
import {inspectMpeg2Startup} from './dbr-color-headers.js';
import {TsStabilityAudit} from './ts-stability-audit.js';
import {MPEG2_TEMPORAL_FIELDS_POLICY,mpeg2FieldSelection,mpeg2BoundedVfr,mpeg2InputEligibility,mpeg2UnprocessableInput} from './mpeg2-input-scope.js';
import {AutomaticCfrInputAudit} from './receiver-playback-profile.js';
import {H264_AVI_CFR,matchingH264AviCfrTrial,type ReceiverH264AviCfrTrial} from './receiver-h264-avi-cfr-trial.js';
import {WMV_RECEIVER_CFR,matchingReceiverWmvCfrTrial,type ReceiverWmvCfrTrial} from './receiver-wmv-cfr-trial.js';
import {AacPipeAudit} from './aac-pair-audit.js';
import {selectDualAudio,withDualAudioArguments,DualAudioClocks,type DualAudioPlan,type DualAudioPermission} from './jit-dual-audio.js';
import {receiverCfrTrial,avcFrameTicks,type ReceiverCfrTrial,type ReceiverCfr} from './receiver-cfr-trial.js';
import {isMpeg2JitTarget,mpeg2JitArguments,mpeg2FieldTrialArguments,mpeg2Seek,mpeg2AuditPresentationStart,MPEG2_JIT_FEATURES,MPEG2_JIT_PROTOCOL,MPEG2_MEDIA_SHIFT,MPEG2_BLOCK_PACKETS} from './mpeg2-jit-target.js';
import {splitPcrPackets} from './split-ts-pcr.js';
import {matchingJitTrial,trialProfile,type JitClientTrial} from './jit-client-trial.js';
import {repairedMp4AacEnd} from './mp4-aac-origin.js';
import {legacyAudioEndpoint,legacyAudioStart,verifyShortAudioEndpoint} from './legacy-audio.js';
import {validateJitSegmentEnd,sourceAudioEndpoint} from './jit-segment.js';
import {QuantizedSelection,quantizedVideoTimestamp,validateQuantizedPolicy,type QuantizedTimingPolicy} from './quantized-timing.js';
import {AvcInputAudioAudit,JitAudioClock} from './jit-audio-clock.js';
import {hdrHostCapability,hdrNormalizationPlan,requireHdrFilters} from './hdr-normalization.js';
import {HdrDecodedAudit} from './hdr-decoded-audit.js';
import {HdrOutputColourAudit} from './hdr-output-colour.js';
import {FfmpegLogLines} from './ffmpeg-log-lines.js';
import {planJitExecution} from './jit-execution-plan.js';
import {retainedPtsCorrection} from './retained-pts.js';
import {jitExecutorKind} from './jit-strategy.js';
import {assertJitSource,installedJitDecoders,jitMpegProgramStreamInput} from './jit-source-support.js';
import {jitEncoderCancellation,waitJitDrain} from './jit-cancellation.js';
import {JitHardwareInitializationError,runJitVideoAttempts,sdrHardwareInitializationFailure} from './jit-startup-recovery.js';
import {JitRequestQueue} from './jit-request-queue.js';
import assert from 'node:assert/strict';import {promises as fs} from 'node:fs';import path from 'node:path';import {spawn} from 'node:child_process';import {createServer,type IncomingMessage,type ServerResponse} from 'node:http';import {randomUUID} from 'node:crypto';
import {ffmpeg,ffprobe,execute,ENCODE_RECIPE} from './prepare-executor.js';import {decidePlayback} from './playback-decision.js';import {minimumRemovalTicks} from './cadence-normalization.js';import {acquireCapability,sourceFromProbe,shadowDirectory,type RegisteredDmp} from './playback-shadow-store.js';import type {ArtifactVerification} from './verified-artifact.js';import {DiagnosticLog} from './diagnostic-log.js';import {jitArguments,tsPackets,normalizeJitAudio,liveTts,jpBlocks,startupBlocks,newJitStats} from './jit-stream.js';
import {seekCheckpoints,resolveJitSeek,boundedGridSeek,usesBoundedAudioGridSeek,seekTrackTimeBase,aviOriginSeek,mpeg2AviOriginSeek,MPEG2_AVI_ORIGIN_PROBE_SECONDS,JitSeekUnavailableError,jitSeekFailureStatus,jitPresentationStart,type JitSeekPlan} from './jit-seek.js';
import {snapshotHash} from './playback-shadow.js';
import {parseTimeSeek,timeSeekErrorStatus} from './time-seek.js';
import {detectCapabilities} from './transcode-capabilities.js';import {prepareBackend} from './prepare-executor.js';
export function jitDeliveryEnd(config:Pick<JitConfig,'seconds'|'timeSeek'|'durationMode'>,duration:number,end?:number){const full=config.durationMode==='source'||config.durationMode===undefined&&config.timeSeek;return Math.min(end??Infinity,full?duration:Math.min(config.seconds,duration));}
export const CATALOG_JIT_STARTUP_SECONDS=1.5;
export const JIT_FEATURES='DLNA.ORG_PN=AVC_TS_JP_AAC_T;DLNA.ORG_OP=10;DLNA.ORG_CI=1';
export const JIT_PROTOCOL=`http-get:*:video/vnd.dlna.mpeg-tts:${JIT_FEATURES}`;
export interface JitConfig {avcFrameRate?:'60000/1001';source:string;reference:string;address:string;port:number;seconds:number;durationMode?:'source'|'diagnostic';logDirectory:string;audioCacheDirectory?:string;startupSeconds:number;timeSeek?:boolean;experimentalClock?:QuantizedTimingPolicy;encoderNominalRate?:string;receiverCfr?:ReceiverCfr;dualAudio?:DualAudioPlan}
function preparationSignalFor(res:ServerResponse){const c=new AbortController();if(res.destroyed)c.abort();else res.once('close',()=>c.abort());return c.signal;}
export interface JitRuntimeInput {presentationEnd?:number;sdrVideoExecution?:Extract<JitVideoExecution,{kind:'sdr'}>;avcFrameRateAuthorization?:ReceiverAvcFrameRate;avcOutputExperiment?:true|'legacy-jp-lan'|'receiver-compatibility';mpeg2FieldTrial?:true;mpeg2TemporalFields?:typeof MPEG2_TEMPORAL_FIELDS_POLICY;receiverH264AviCfrAuthorization?:ReceiverH264AviCfrTrial;receiverWmvCfrAuthorization?:ReceiverWmvCfrTrial;dualAudioPermission?:DualAudioPermission;receiverCfrAuthorization?:ReceiverCfrTrial;device?:RegisteredDmp;clientTrial?:JitClientTrial;reference:Pick<ArtifactVerification,'sourceFingerprint'|'policy'|'targetProfile'|'capabilitySnapshot'>;probe:any;acquireCapability?:typeof acquireCapability;timingAuthorization?:import('./jit-timing-policy.js').TimingChoice;trace?:(category:string,detail:unknown)=>void}
let backendJob:ReturnType<typeof detectCapabilities>|undefined;
export async function createJitServer(config:JitConfig,runtime?:JitRuntimeInput){assert.ok(!runtime||!('wmaProClockTrial' in runtime||'wmaProIndexedClockTrial' in runtime),'Research PCM clocks are excluded from this distribution');assert.ok((runtime||config.port>=19113&&config.port!==19090)&&Number.isFinite(config.seconds)&&config.seconds>0&&(config.startupSeconds===CATALOG_JIT_STARTUP_SECONDS||config.startupSeconds>=2.2));if(config.experimentalClock){if(runtime){assert.ok(runtime.timingAuthorization?.clock,'Explicit evidence-gated clock authorization required');assert.deepEqual(runtime.timingAuthorization.clock,config.experimentalClock);assert.equal(runtime.timingAuthorization.encoderNominalRate,config.encoderNominalRate);assert.deepEqual(runtime.timingAuthorization.sourceFingerprint,runtime.reference.sourceFingerprint);}validateQuantizedPolicy(config.experimentalClock);}const reference=runtime?.reference??JSON.parse(await fs.readFile(config.reference,'utf8')) as ArtifactVerification;if(config.experimentalClock)assert.equal(path.resolve(config.source),path.resolve(reference.sourceFingerprint.path),'Clock experiment source/reference identity');const device=runtime?.device??(JSON.parse(await fs.readFile(path.join(shadowDirectory(),'devices.json'),'utf8')) as RegisteredDmp[]).find(d=>d.remoteIp===reference.capabilitySnapshot.remoteIp&&(!d.deviceId||d.deviceId===reference.capabilitySnapshot.deviceId));assert.ok(device);
 if(config.dualAudio)assert.ok(runtime?.dualAudioPermission,'Dual audio requires explicit runtime permission');
 const storage=new DiagnosticLog(config.logDirectory);storage.open([path.dirname(config.source)]);let state="stopped",trialId=randomUUID(),active=false,ticket=0,executors=0,maxConcurrentExecutors=0,cancellations=0;let session:{res:ServerResponse;done:Promise<void>;remote?:string;requestId:string;finiteShort:boolean;cancel?:()=>void}|undefined;
 const log=(category:string,detail:unknown)=>{const e={at:new Date().toISOString(),level:category==='ERROR'?'error':'info',category,message:'Isolated JIT',trialId,detail};storage.append(e);runtime?.trace?.(category,{trialId,detail});console.log(JSON.stringify(e));};
 const requests=new JitRequestQueue(log);
 const legacyJpExperiment=(runtime?.avcOutputExperiment==='legacy-jp-lan'||runtime?.avcOutputExperiment==='receiver-compatibility');
 if(config.avcFrameRate){assert.equal(config.avcFrameRate,'60000/1001');assert.ok(runtime?.avcOutputExperiment&&(config.address==='127.0.0.1'||legacyJpExperiment)&&config.receiverCfr===COMMON_AVC_CFR&&!config.experimentalClock&&!config.dualAudio,'AVC high grid requires a bound or isolated compatible runtime');assert.ok(avcHighRateEligible(runtime.probe),'High grid requires bounded progressive cadence evidence');}
 const acquire=runtime?.acquireCapability??acquireCapability;const capability=await acquire(device,AbortSignal.timeout(10000));if(runtime?.avcOutputExperiment==='receiver-compatibility')assert.ok(receiverAvcFrameRate(runtime.avcFrameRateAuthorization?[runtime.avcFrameRateAuthorization]:undefined,capability,reference.targetProfile,true).enabled,'Receiver AVC output preference no longer matches current endpoint');assert.equal(capability.sinkHash,reference.capabilitySnapshot.sinkHash);const profile=reference.policy.profiles.find(p=>p.id===reference.targetProfile);assert.ok(profile);const v=profile.video.value,t=profile.transport.value,mpeg2=isMpeg2JitTarget(profile),features=mpeg2?MPEG2_JIT_FEATURES:config.avcFrameRate&&!legacyJpExperiment?JIT_FEATURES.replace('DLNA.ORG_PN=AVC_TS_JP_AAC_T;',''):JIT_FEATURES,protocol=mpeg2?MPEG2_JIT_PROTOCOL:`http-get:*:video/vnd.dlna.mpeg-tts:${features}`;assert.ok(mpeg2||v.codec==='h264'&&v.profile===(config.avcFrameRate?AVC_5994_JIT.profile:'Main')&&v.level===(config.avcFrameRate?AVC_5994_JIT.level:40)&&v.codedWidth===1920&&v.codedHeight===1088&&t.profileName==='AVC_TS_JP_AAC_T'&&t.framing==='jp-content-packet');
 const loopbackFieldTrial=runtime?.mpeg2FieldTrial===true;
 const productFields=runtime?.mpeg2TemporalFields===MPEG2_TEMPORAL_FIELDS_POLICY;
 const fieldTrial=loopbackFieldTrial||productFields;
 if(loopbackFieldTrial)assert.ok(mpeg2&&config.address==='127.0.0.1'&&!config.experimentalClock,'MPEG-2 field trial requires an isolated loopback MPEG-2 runtime');
 if(productFields)assert.ok(mpeg2&&!config.experimentalClock&&mpeg2FieldSelection(runtime.probe,true).mode==='B','MPEG-2 temporal fields require source cadence evidence');
 const capabilities=mpeg2?undefined:await (backendJob??=detectCapabilities());
 const backend=capabilities?prepareBackend(capabilities,'software'):{id:'software-mpeg2',encoder:'mpeg2video'};
 if(mpeg2){const encoders=await execute(ffmpeg(),['-hide_banner','-encoders'],{windowsHide:true,timeout:10000,maxBuffer:1048576});assert.match(encoders.stdout,/\bmpeg2video\s/,'MPEG-2 encoder unavailable');}
 log('JIT_BACKEND',{backend,scope:'short hardware/encoder initialization only; no source analysis or encoding at server startup'});
 if(runtime?.timingAuthorization)assert.equal(runtime.timingAuthorization.targetTimingFingerprint,snapshotHash(JSON.stringify(v.timing)));const minimum=mpeg2?3003:minimumRemovalTicks(v.timing.constraint).minimumTicks;const seekPolicy=snapshotHash(JSON.stringify(config.avcFrameRate?{timing:v.timing,avcFrameRate:config.avcFrameRate}:config.experimentalClock?{timing:v.timing,clock:config.experimentalClock}:v.timing));let lastResult:unknown;
 const handler=(req:IncomingMessage,res:ServerResponse,receivedAt=performance.now(),requestId:string=randomUUID())=>(async()=>{const requestAt=receivedAt;const preparation=new AbortController();res.once('close',()=>preparation.abort());const u=new URL(req.url??'/',`http://${config.address}:${config.port}`);
 const remote=req.socket.remoteAddress?.replace(/^::ffff:/,'');
 if(((loopbackFieldTrial||!!config.avcFrameRate)&&remote!=='127.0.0.1'&&remote!=='::1'&&!(legacyJpExperiment&&remote===capability.remoteIp.replace(/^::ffff:/,'')))||(productFields&&remote!==capability.remoteIp.replace(/^::ffff:/,''))){res.writeHead(403).end();return;}
 if(u.pathname==='/api/status'){const meta=runtime?.probe??JSON.parse((await execute(ffprobe(),['-v','error','-show_streams','-show_format','-of','json',config.source],{windowsHide:true,timeout:30000,maxBuffer:1048576})).stdout);res.setHeader('Content-Type','application/json');res.end(JSON.stringify({running:true,active,trialId,executors,maxConcurrentExecutors,cancellations,durationSeconds:runtime?.presentationEnd??Number(meta.format.duration),protocolInfo:protocol,framing:'jp-content-packet',timeSeek:true,source:config.source,seconds:config.seconds,durationMode:config.durationMode??(config.timeSeek?'source':'diagnostic'),lastResult}));return;}
 if(u.pathname==='/api/trials'&&req.method==='POST'){if(active){res.writeHead(409);res.end();return;}trialId=randomUUID();log('TRIAL',{trialId});res.setHeader('Content-Type','application/json');res.end(JSON.stringify({trialId}));return;}
 if(u.pathname!=='/jit/media.tts'){res.writeHead(404);res.end();return;}
 log('HTTP_REQUEST',{requestId,method:req.method,headers:req.headers,remote:req.socket.remoteAddress});
 if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405);res.end();return;}
 if(req.headers.range){res.writeHead(400);res.end('Byte Range unsupported; use TimeSeekRange');return;}
 const mine=req.method==='GET'?++ticket:ticket;
 const headers={'Content-Type':'video/vnd.dlna.mpeg-tts','Accept-Ranges':'none','contentFeatures.dlna.org':features,'transferMode.dlna.org':'Streaming','Cache-Control':'no-store'};
 let requested=0,end:number|undefined,seek:JitSeekPlan|undefined;
 const seekHeader=req.headers['timeseekrange.dlna.org'];
 const metadata=runtime?.probe??JSON.parse((await execute(ffprobe(),['-v','error','-show_format','-of','json',config.source],{windowsHide:true,timeout:30000,maxBuffer:1048576})).stdout),duration=runtime?.presentationEnd??Number(metadata.format.duration);
 const timeBase=seekTrackTimeBase(metadata);
 const retainedCorrectionTicks=mpeg2||config.receiverCfr||config.experimentalClock?0:retainedPtsCorrection(metadata);
 const checkpoint=(signal?:AbortSignal,throughSeconds?:number)=>seekCheckpoints(config.source,minimum,seekPolicy,'data/jit-seek-cache','data/detailed-analysis',config.experimentalClock,signal,throughSeconds,timeBase,retainedCorrectionTicks,runtime?.presentationEnd);
 const videoOnly=!mpeg2&&metadata.streams?.every((s:any)=>s.codec_type!=='audio')===true;
 const camera=cameraTsInput(metadata);
 const indexedGapAudio=usesBoundedAudioGridSeek(metadata,config.receiverCfr===COMMON_AVC_CFR);
 const avcSeek=async (requested:number,signal:AbortSignal,applyOriginReplay:boolean)=>{
  if(camera)return cameraTsSeek(requested,minimum,config.avcFrameRate);
  if(indexedGapAudio)return boundedGridSeek(config.source,requested,duration,minimum,AbortSignal.any([signal,AbortSignal.timeout(8000)]),timeBase);
  const cache=await checkpoint(signal,Math.min(duration,requested+3));
  const resolved=await resolveJitSeek(config.source,cache,requested,signal,timeBase);
  return applyOriginReplay?aviOriginSeek(resolved,metadata.format?.format_name,cache):resolved;
 };
 if(seekHeader){try{assert.equal(typeof seekHeader,'string');const range=parseTimeSeek(seekHeader as string,duration);requested=range.start;end=range.end;}catch(e){res.writeHead(timeSeekErrorStatus(e),headers);res.end('Invalid TimeSeekRange');return;}}
 if(requested>=jitDeliveryEnd(config,duration,end)){res.writeHead(416,headers);res.end('Seek outside delivery interval');return;}
 if(req.method==='HEAD'){if(requested>0)seek=mpeg2?mpeg2Seek(requested):await avcSeek(requested,preparation.signal,false);const actual=Math.max(0,jitPresentationStart(seek,videoOnly));res.writeHead(200,{...headers,'TimeSeekRange.dlna.org':`npt=${actual.toFixed(6)}-${jitDeliveryEnd(config,duration,end).toFixed(6)}/${duration.toFixed(6)}`});res.end();return;}
 if(session&&((!seekHeader&&!session.finiteShort&&!(mpeg2&&mpeg2ColorInput(metadata)))||session.remote!==req.socket.remoteAddress)){res.writeHead(409);res.end('One isolated JIT client at a time');return;}
 const previous=session,cancelAt=performance.now();
 const lease=requests.begin('stream',mine,requestId,res);if(!lease)return;
 if(previous){state='stopping';cancellations++;log('SESSION_CANCEL',{reason:seekHeader?'TimeSeek replacement':'Same receiver normal GET replaces stream from requested zero origin',requested,requestId,previousRequestId:previous.requestId});previous.cancel?.();}
 let finish:()=>void=()=>{};let owned:typeof session;
 try{const begin=requestAt;
 await lease.ready();
 if(previous)log('SESSION_CANCEL_COMPLETE',{requested,requestId,previousRequestId:previous.requestId,secondsSinceRequest:(performance.now()-requestAt)/1000,cancellationSeconds:(performance.now()-cancelAt)/1000,executors});
 active=true;state=requested>0?'seeking':'starting';session=owned={res,requestId,finiteShort:(end??duration)-requested<=config.startupSeconds,remote:req.socket.remoteAddress,done:new Promise<void>(r=>finish=r)};
 if(requested>0&&mpeg2){
  seek=mpeg2Seek(requested);
  if(/^wma/.test(metadata.streams?.find((s:any)=>s.codec_type==='audio')?.codec_name??'')){
   const cache=await checkpoint(preparation.signal,Math.min(duration,requested+3)),sourceSeek=await resolveJitSeek(config.source,cache,requested,preparation.signal,timeBase);
   seek={...seek,anchor:sourceSeek.anchor,preRollSeconds:seek.firstVideoTicks/90000-sourceSeek.anchor.pts/90000,indexFallback:sourceSeek.indexFallback??'Validated source keyframe pre-roll for packet-dependent WMA decoding'};
   log('SEEK_STATE',{seek,cacheOrigin:cache.origin,checkpoints:cache.checkpoints.length,stateResolutionSeconds:(performance.now()-begin)/1000});
  }else if(metadata.format?.format_name?.split(',').includes('avi')&&seek.firstVideoTicks<Math.min(duration,MPEG2_AVI_ORIGIN_PROBE_SECONDS)*90000){
   const cache=await checkpoint(preparation.signal,Math.min(duration,MPEG2_AVI_ORIGIN_PROBE_SECONDS));
   seek=await mpeg2AviOriginSeek(seek,cache,preparation.signal);
   log('SEEK_STATE',{seek,cacheOrigin:cache.origin,checkpoints:cache.checkpoints.length,stateResolutionSeconds:(performance.now()-begin)/1000});
  }else log('SEEK_STATE',{seek,cacheOrigin:'MPEG-2 CFR grid; accurate decoder seek',checkpoints:0});
 }if(requested>0&&!mpeg2){log('SEEK_STATE_PREPARATION',{requestId,requested,sourceFingerprint:reference.sourceFingerprint});seek=await avcSeek(requested,preparation.signal,true);log('SEEK_STATE',{seek,cacheOrigin:camera?'bounded demuxer pre-roll':indexedGapAudio?'bounded decoded random-access window':'source seek checkpoints',stateResolutionSeconds:(performance.now()-begin)/1000});}
 // For an affected source, a near-origin seek can retain the second AAC
 // frame. Decode from the real origin so correction always precedes trimming.
 if(!mpeg2&&seek&&seek.audioTrimTicks===1920&&repairedMp4AacEnd(metadata)!==undefined){
  seek={...seek,decodeFromStart:true};
 }
 if(res.destroyed)throw new Error('Seek cancelled during state resolution');
 const actual=jitPresentationStart(seek,videoOnly);
 const responseHeaders={...headers,'TimeSeekRange.dlna.org':`npt=${Math.max(0,actual).toFixed(6)}-${(jitDeliveryEnd(config,duration,end)).toFixed(6)}/${duration.toFixed(6)}`};
 await stream(res,responseHeaders,jitDeliveryEnd(config,duration,end),seek,begin,requested,requestId,retainedCorrectionTicks);
 }finally{if(owned&&session===owned){active=false;if(state!=='failed')state='stopped';session=undefined;}finish();lease.finish();}
 })().catch(e=>{if(!res.destroyed)state='failed';log(res.destroyed?'CANCELLED':'ERROR',{requestId,sourceFingerprint:reference.sourceFingerprint,headers:req.headers,remote:req.socket.remoteAddress,error:String(e),stack:e instanceof Error?e.stack:undefined,phase:res.headersSent?'streaming':'request-preparation',...(e instanceof JitSeekUnavailableError?{seekRejection:{code:e.code,requested:e.requested,lastPicture:e.lastPicture}}:{})});if(!res.headersSent){const unavailable=e instanceof JitSeekUnavailableError;res.writeHead(jitSeekFailureStatus(e,typeof req.headers['timeseekrange.dlna.org']==='string'));res.end(unavailable?e.code:'JIT unavailable');}else res.destroy(e);});
 const server=createServer((req,res)=>{void handler(req,res);});
 async function stream(res:ServerResponse,headers:Record<string,string>,endSeconds:number,seek:JitSeekPlan|undefined,begin:number,requested:number,requestId:string,retainedCorrectionTicks:number){const connectionId=requestId;res.once('finish',()=>log('HTTP_FINISH',{connectionId,secondsSinceRequest:(performance.now()-begin)/1000}));const sourceBefore=await fs.stat(config.source);assert.equal(sourceBefore.size,reference.sourceFingerprint.size);assert.equal(sourceBefore.mtimeMs,reference.sourceFingerprint.mtimeMs);
 // Current advertisement and metadata-only probe; no cadence scan/artifact lookup/generation before GET.
 const cap=await acquire(device!,AbortSignal.any([preparationSignalFor(res),AbortSignal.timeout(10000)]));assert.equal(cap.sinkHash,capability.sinkHash);
 const probe=jitPlaybackProbe(runtime?.probe??JSON.parse((await execute(ffprobe(),['-v','error','-show_streams','-show_format','-of','json',config.source],{windowsHide:true,timeout:30000,maxBuffer:1024*1024})).stdout));const source=sourceFromProbe(config.source,sourceBefore,probe);source.scanScope='metadata-only; cadence evaluated incrementally during decode';if(config.experimentalClock)assert.equal(probe.streams.find((s:any)=>s.codec_type==='video').time_base,'1/1000','Millisecond source required for clock experiment');
 const hdr=mpeg2?undefined:hdrNormalizationPlan(probe),videoOnly=!mpeg2&&!source.characteristics.audio;
 assertJitSource(source.characteristics,hdr,videoOnly,!mpeg2);if(hdr){assert.equal(config.receiverCfr,COMMON_AVC_CFR,'HDR needs the common AVC grid');await requireHdrFilters();log('HDR_NORMALIZATION',{plan:hdr,actualOutputRate:config.avcFrameRate??'30000/1001',scope:hdr.input.transfer==='smpte2084'?'PQ base layer; BT.2446A/perceptual, nominal PQ1000 / SDR203 / black0.203; static peak':'HLG-compatible base layer; BT.2446A/perceptual, nominal HLG1000 / SDR203 / black0.203; static peak; Dolby RPU not applied'});}
 const colorNormalized=mpeg2?mpeg2ColorPlan(probe):undefined;const mpeg2Input=mpeg2?mpeg2InputEligibility(probe):undefined;if(mpeg2)assert.ok(!mpeg2UnprocessableInput(probe),mpeg2Input?.reason);if(colorNormalized){if(probe.streams.filter((s:any)=>s.codec_type==='audio').length===2)assert.ok(config.dualAudio?.mpeg2,'Both source audio tracks required for normalized MPEG-2');log('COLOR_NORMALIZATION',{mode:colorNormalized.filter?'pixel-conversion':'preserve-declared-sdr',input:colorNormalized.input,output:colorNormalized.output,positionSource:requested>0?'explicit-TimeSeek':'absent-or-zero-start'});}
 const installed=await installedJitDecoders();if(config.dualAudio){const selected=selectDualAudio(runtime?.dualAudioPermission?[runtime.dualAudioPermission]:undefined,cap,{...probe,executionDecoders:installed},profile!.id,mpeg2,true,reference.sourceFingerprint,config.receiverCfr);assert.deepEqual(selected.plan,config.dualAudio,'Dual-audio source/identity/target authorization changed');}
 assert.ok(installed.includes(source.characteristics.video.codec)&&(!source.characteristics.audio||installed.includes(source.characteristics.audio.codec)),'Required decoder missing from current FFmpeg');
 const observations=reference.policy.observations.filter(o=>o.deviceId===cap.deviceId&&o.sinkHash===cap.sinkHash).map(o=>o.observation),observation=observations.find(o=>o.profileId===profile!.id&&o.outcome==='success'&&o.framing===t.framing);const trial=matchingJitTrial(runtime?.clientTrial?[runtime.clientTrial]:undefined,cap,profile!);assert.ok(observation||trial);
 if(trial)assert.ok(trial.containers.includes(source.characteristics.transport.container)||!mpeg2&&(cameraTsInput(probe)||trial.automaticEvidence&&jitMpegProgramStreamInput(source.characteristics)),'Trial source container not authorized');
 const observed=trial?trialProfile(profile!,trial):{...profile!,transport:{...profile!.transport,evidence:observation!.evidence},video:{...profile!.video,evidence:observation!.evidence},audio:{...profile!.audio,evidence:observation!.evidence}};
 const decision=decidePlayback({source:source.characteristics,sinkProtocolInfo:cap.sink,profiles:[observed],observations,diagnosticTargets:trial?[{profileId:profile!.id,reference:trial.reference}]:undefined,capabilities:{encoders:[{codec:mpeg2?'mpeg2video':'h264',available:true},{codec:'aac',available:true}],decoders:[{codec:source.characteristics.video.codec,available:true},...(source.characteristics.audio?[{codec:source.characteristics.audio.codec,available:true}]:[])]}});const candidate=decision.candidates.find(c=>c.target.id===profile!.id);assert.ok(candidate&&!candidate.blockers.length&&(mpeg2?candidate.strategy==='full-transcode':jitExecutorKind(candidate.strategy,videoOnly)==='software-main40-jp'));
 const repairedAudioEnd=mpeg2||config.dualAudio?undefined:repairedMp4AacEnd(probe);
 const verifyDeclaredShortAudio=mpeg2Input?.verifyShortAudioEnd!==undefined;
 if(/\.mov$/i.test(config.source)&&!probe.movDisplayHeader)probe.movDisplayHeader=await inspectMovDisplayHeader({path:config.source,...sourceBefore});
 const geometry=movGeometryPlan(config.source,{...probe,inputFacts:probe.inputFacts??inputFacts(probe)},hdr);if(geometry)assert.ok(!mpeg2&&commonAvcCadence(probe,true,!!config.avcFrameRate)===COMMON_AVC_CFR&&config.receiverCfr===COMMON_AVC_CFR,'Oriented MOV needs positive low-cadence observation and common AVC output');
 const mainMux12=!mpeg2&&!config.avcFrameRate&&v.profile==='Main'&&v.level===40&&process.env.PT3_AVC_MAIN_MUXRATE!=='12500000';
 if(mainMux12)log('AVC_MUX_SELECTION',{connectionId,bitsPerSecond:12000000,profile:v.profile,level:v.level});
 const convertP3To709=!mpeg2&&!hdr&&/\.mov$/i.test(config.source)&&p3MovSdr(probe.streams.find((s:any)=>s.codec_type==='video'));
 const executionPlan={...(convertP3To709?{convertP3To709:true,p3Matrix:probe.streams.find((s:any)=>s.codec_type==='video').color_space}:{}),mainMux12,cameraFieldRate:!!config.avcFrameRate&&cameraTsInput(probe)&&probe.cameraFieldObservation?.state==='observed',...(cameraTsInput(probe)?{cameraTsTimeline:true}:{}),...(config.avcFrameRate?{avcFrameRate:config.avcFrameRate}:{}),...(probe.audioSelection?{audioStreamIndex:probe.audioSelection.streamIndex,audioSelection:probe.audioSelection}:{}),...planJitExecution(source.characteristics,candidate,geometry,hdr,config.avcFrameRate),...(verifyDeclaredShortAudio?{reconcileAudioTimeline:false}:{}),...(repairedAudioEnd!==undefined?{repairMp4AacOrigin:true}:{}),...(config.receiverCfr?{receiverCfr:config.receiverCfr}:{})};if(config.receiverCfr){assert.ok(runtime&&!mpeg2&&!config.experimentalClock,'Cadence normalization requires the compatible AVC runtime');assert.equal(config.receiverCfr===COMMON_AVC_CFR?commonAvcCadence(probe,true,!!config.avcFrameRate):config.receiverCfr===H264_AVI_CFR?(matchingH264AviCfrTrial(runtime.receiverH264AviCfrAuthorization?[runtime.receiverH264AviCfrAuthorization]:undefined,cap,probe,true,reference.sourceFingerprint)?H264_AVI_CFR:undefined):config.receiverCfr===WMV_RECEIVER_CFR?(matchingReceiverWmvCfrTrial(runtime.receiverWmvCfrAuthorization?[runtime.receiverWmvCfrAuthorization]:undefined,cap,probe,true,reference.sourceFingerprint)?WMV_RECEIVER_CFR:undefined):receiverCfrTrial(runtime.receiverCfrAuthorization?[runtime.receiverCfrAuthorization]:undefined,cap,probe,true),config.receiverCfr,'Receiver CFR source/identity authorization changed');}assert.equal(executionPlan.minimumTicks,minimum);if(config.avcFrameRate&&legacyJpExperiment){executionPlan.transport.profileName=t.profileName;log('AVC_OUTPUT_COMPATIBILITY_EXPERIMENT',{frameRate:config.avcFrameRate,profile:AVC_5994_JIT.profile,level:AVC_5994_JIT.level,pn:t.profileName,conformance:'JP High4.2/1080p59.94 normative conformance unconfirmed',peerScope:'bound receiver address and loopback only'});}
 // Only short-segment startup consumes this independent EOF evidence. A full
 // playback must not wait for an audio-only full scan of a broken legacy index;
 // long-stream EOF validation below retains its existing header endpoint gate.
 if(repairedAudioEnd!==undefined)log('SOURCE_AAC_ORIGIN',{firstPts:1024,correctedPts:0,secondPts:1024,sourceAudioEnd:repairedAudioEnd,applyToDecoderOrigin:!seek||seek.decodeFromStart===true});
 const audioEndEvidence=executionPlan.reconcileAudioTimeline&&endSeconds-requested<=config.startupSeconds&&endSeconds>=Number(probe.format.duration)-3?await legacyAudioEndpoint(reference.sourceFingerprint,probe,config.audioCacheDirectory??path.join(config.logDirectory,'audio-end-cache'),preparationSignalFor(res)):undefined;
 if(audioEndEvidence)log('SOURCE_AUDIO_ENDPOINT',audioEndEvidence);
 const audioEndEvidenceSecond=config.dualAudio&&executionPlan.reconcileAudioTimeline&&endSeconds-requested<=config.startupSeconds&&endSeconds>=Number(probe.format.duration)-3?await legacyAudioEndpoint(reference.sourceFingerprint,probe,config.audioCacheDirectory??path.join(config.logDirectory,'audio-end-cache'),preparationSignalFor(res),1):undefined;
 if(audioEndEvidenceSecond)log('SOURCE_AUDIO_ENDPOINT_SECOND',audioEndEvidenceSecond);
 const audioStartEvidence=/^wma/.test(source.characteristics.audio?.codec??'')?await legacyAudioStart(reference.sourceFingerprint,probe,config.audioCacheDirectory??path.join(config.logDirectory,'audio-end-cache'),preparationSignalFor(res)):undefined;
 if(audioStartEvidence)log('SOURCE_AUDIO_START',audioStartEvidence);
 const audioStartEvidenceSecond=config.dualAudio?await legacyAudioStart(reference.sourceFingerprint,probe,config.audioCacheDirectory??path.join(config.logDirectory,'audio-end-cache'),preparationSignalFor(res),1):undefined;
 if(audioStartEvidenceSecond)log('SOURCE_AUDIO_START_SECOND',audioStartEvidenceSecond);
 log('STREAM_SELECTION',{video:'0:v:0',audio:videoOnly?undefined:probe.audioSelection?'0:'+probe.audioSelection.streamIndex:'0:a:0',audioSelection:probe.audioSelection,audioLanguage:probe.streams.find((s:any)=>s.codec_type==='audio')?.tags?.language??'unknown',otherAudioTracksIgnored:probe.streams.filter((s:any)=>s.codec_type==='audio').length-(videoOnly?0:config.dualAudio?2:1),dualAudio:config.dualAudio,sourceAudioMetadata:config.dualAudio?probe.streams.filter((s:any)=>s.codec_type==='audio').map((s:any)=>({index:s.index,tags:s.tags,outputLanguage:'und',role:'not-inferred'})):undefined,subtitlesNotRendered:probe.streams.filter((s:any)=>s.codec_type==='subtitle').map((s:any)=>({codec:s.codec_name,language:s.tags?.language??'unknown'})),deinterlace:executionPlan.deinterlace,aspectFit:executionPlan.aspectFit,resample:executionPlan.resample,channelMix:executionPlan.channelMix});
 log('JIT_DECISION',{clientTrial:trial,receiverVerification:trial?.automaticEvidence?'inferred-family-candidate; individual unverified':trial?'diagnostic-only':'observed-recipe',executionPlan,decisionId:randomUUID(),connectionId,sourceFingerprint:source.fingerprint,capability:cap,decision,executionStatus:'explicit diagnostic opt-in; unknown source cadence inspected by runtime selector, not assumed known',runtimeSelection:{policy:v.timing,minimumTicks:minimum},experimentalClock:config.experimentalClock,actualPath:'FFmpeg stdout -> runtime AAC -> PCR lookahead TTS -> JP -> paced chunked HTTP; no artifact',backend:'software'});
 if(fieldTrial){assert.ok(!executionPlan.deinterlace,'Field trial requires progressive input');log(productFields?'MPEG2_TEMPORAL_FIELDS':'MPEG2_FIELD_TRIAL',{grid:'60000/1001',pairing:'top-first',verticalFilter:'vlpf',receiverCompatibility:'requires verification for this source and receiver'});}
 const audioStream=probe.streams.find((s:any)=>s.codec_type==='audio'),[an,ad]=String(audioStream?.time_base).split('/').map(Number);
 const sourceTolerance=Math.max(2/48000,Math.min(.003,2*an/ad));
 const normalizeAudioClock=!mpeg2&&!config.dualAudio&&audioStream&&!executionPlan.reconcileAudioTimeline&&repairedAudioEnd===undefined&&Number.isFinite(sourceTolerance)?sourceTolerance:undefined;
 const encoderPreference=process.env.PT3_AVC_JIT_ENCODER;
 const selection=selectJitVideoExecution({
  hdr,hdrHost:hdrHostCapability(),avcFrameRate:config.avcFrameRate,mpeg2,
  sdrExecution:runtime?.sdrVideoExecution,encoderPreference,nvencAvailable:capabilities?.candidates.nvenc.available===true
 });
 if(encoderPreference==='nvenc')log('AVC_ENCODER_SELECTION',{connectionId,...selection.encoderSelection});
 await runJitVideoAttempts(selection.execution,res,runEncoder,error=>log('GPU_STARTUP_FALLBACK',{connectionId,backend:error.backend,reason:error.message,attempt:2}));
 async function runEncoder(videoExecution:JitVideoExecution,executionAttempt:number){
  const hdrAcceleration=videoExecution.kind==='hdr'?videoExecution.acceleration:undefined;
  if(executionAttempt===2){
   const current=await fs.stat(config.source);
   assert.equal(current.size,sourceBefore.size);assert.equal(current.mtimeMs,sourceBefore.mtimeMs);
  }
  const stats=newJitStats();
 const pipeAudits=config.dualAudio?.version.includes('aaclc')?probe.streams.filter((s:any)=>s.codec_type==='audio').map((s:any)=>{const[n,d]=String(s.time_base).split('/').map(Number);return new AacPipeAudit(Math.max(2/48000,Math.min(.003,2*n/d)));}):undefined;
 const secondStats=config.dualAudio?newJitStats():undefined,dualClocks=config.dualAudio?new DualAudioClocks(config.dualAudio.version==='avi-h264-two-mp3-48k-stereo-v1'?[2/24000,2/24000]:undefined):undefined;
 const inputAudioAudit=normalizeAudioClock===undefined?undefined:new AvcInputAudioAudit(normalizeAudioClock);
 const declaredAudioStart=Number(audioStream?.start_time);
 const expectedAudioStart=audioStartEvidence?.start??(inputAudioAudit&&Number.isFinite(declaredAudioStart)?Math.max(0,declaredAudioStart):undefined);
 const audioClock=audioStream?new JitAudioClock(48000,inputAudioAudit?2/48000:sourceTolerance):undefined;assert.ok(!res.destroyed,'Client disconnected before encoder start');assert.equal(executors,0,'Previous encoder must exit before replacement');const clockAudit=config.experimentalClock?new QuantizedSelection(config.experimentalClock,minimum):undefined;const encodeAt=performance.now(),baseArgs=mpeg2?(colorNormalized?normalizedMpeg2Arguments(mpeg2JitArguments(config.source,endSeconds,executionPlan,seek),colorNormalized):mpeg2JitArguments(config.source,endSeconds,executionPlan,seek)):jitArguments(config.source,minimum,endSeconds,seek,config.experimentalClock,config.encoderNominalRate,{...executionPlan,normalizeAudioClock,retainedCorrectionTicks}),videoArgs=fieldTrial?mpeg2FieldTrialArguments(baseArgs,!!seek):baseArgs,args=config.dualAudio?withDualAudioArguments(videoArgs,config.dualAudio):videoArgs,encoderArgs=jitEncoderArguments(args,videoExecution),hdrJob=videoExecution.kind==='hdr-pipe'?startHdrPipeline(encoderArgs,(category,detail)=>log(category,{connectionId,...detail as object})):undefined,child=hdrJob?.child??spawn(ffmpeg(),encoderArgs,{windowsHide:true,stdio:pipeAudits?['ignore','pipe','pipe','pipe','pipe']:['ignore','pipe','pipe']});executors++;maxConcurrentExecutors=Math.max(maxConcurrentExecutors,executors);log('EXECUTOR_START',{connectionId,executionAttempt,pid:child.pid,args:encoderArgs,seek,secondsSinceRequest:(performance.now()-begin)/1000});let tail='',failed:Error|undefined,lastProgress=Date.now();const exit=new Promise<void>((resolve,reject)=>{child.once('error',reject);child.once('close',async code=>{let colourError:unknown;try{await hdrJob?.done;}catch(e){colourError=e;}executors--;log('EXECUTOR_EXIT',{connectionId,executionAttempt,pid:child.pid,code,secondsSinceRequest:(performance.now()-begin)/1000});if(hdrAcceleration&&code!==0&&!res.destroyed)log('HDR_ACCELERATION_FAILED',{connectionId,recipe:hdrAcceleration,code,diagnostic:tail.slice(-4096)});if(code===0&&!colourError){resolve();return;}
 const error=new Error(`FFmpeg exit ${code}: ${colourError??tail}`);
 const hardware=code!==null&&!failed&&!res.destroyed&&!res.headersSent&&firstDecodedAt===undefined&&firstDecodedSeconds===undefined
  ?sdrHardwareInitializationFailure(videoExecution,encoderArgs,tail):undefined;
 reject(hardware?new JitHardwareInitializationError(hardware,error):error);});});void exit.catch(()=>{});if(selection.hdrRoute)log('HDR_EXECUTION_ROUTE',{connectionId,recipe:selection.hdrRoute.recipe,reason:selection.hdrRoute.reason});if(pipeAudits)pipeAudits.forEach((audit:AacPipeAudit,i:number)=>{
 const fail=(e:unknown)=>{failed=e as Error;log('AUDIO_CLOCK_ERROR',{track:i,error:String(e)});child.kill();res.destroy(failed);};
 (child.stdio[i+3] as import('node:stream').Readable).on('data',(b:Buffer)=>{try{audit.consume(b);}catch(e){fail(e);}}).on('error',fail);
});const automaticInputAudit=(config.receiverCfr===COMMON_AVC_CFR||mpeg2Input?.eligible||colorNormalized||fieldTrial)?new AutomaticCfrInputAudit(mpeg2?mpeg2AuditPresentationStart(encoderArgs,seek):(seek?.firstVideoTicks??0)/90000,(previous,current)=>log('INPUT_VIDEO_INTERVAL',{previous,current,intervalSeconds:current-previous,classification:'unresolved input characteristic; not repaired by CFR'}),(mpeg2||config.receiverCfr===COMMON_AVC_CFR)?at=>log('INPUT_HIGH_CADENCE',{connectionId,at,outputFps:config.avcFrameRate??'30000/1001',...(fieldTrial?{fieldRate:'60000/1001'}:{}),quality:'dense input interval; the fixed output grid can omit input pictures'}):undefined,mpeg2&&!!mpeg2Input?.requiresLowCadence&&mpeg2BoundedVfr(probe),fieldTrial ? .125 : undefined):undefined;const decodedColorAudit=colorNormalized?new Mpeg2ColorDecodedAudit(probe.streams.find((s:any)=>s.codec_type==='video').width,probe.streams.find((s:any)=>s.codec_type==='video').height,colorNormalized):undefined;const ordinaryColorAudit=mpeg2&&!colorNormalized?new Mpeg2DecodedSafetyAudit():undefined;const hdrAudit=hdr?new HdrDecodedAudit(hdr,hdrAcceleration,(state,counts)=>log('HDR_COLOUR_EVIDENCE',{connectionId,state,counts})):undefined;
 const hdrOutput=hdr?new HdrOutputColourAudit():undefined;
 const readHdr=(line:string,complete:boolean)=>{try{hdrAudit?.push(line,complete);}catch(error){failed=error as Error;log('HDR_INPUT_COLOUR_MISMATCH',{connectionId,error:String(error),line});res.destroy(failed);}};
 let lastDecodedIndex=-1;let firstDecodedSeconds:number|undefined;const inspectLogLine=(line:string)=>{if(colorNormalized&&/concealing\s+\d+|corrupt decoded frame|error while decoding/i.test(line)){failed=Error('Normalized source decode warning');child.kill();res.destroy(failed);}if(automaticInputAudit&&/concealing\s+\d+|corrupt decoded frame/i.test(line))log('INPUT_VIDEO_WARNING',{line,quality:'decoder concealment retained; not certified-clean pixels'});if(automaticInputAudit||ordinaryColorAudit)try{automaticInputAudit?.push(line);decodedColorAudit?.push(line);ordinaryColorAudit?.push(line);}catch(e){failed=e as Error;log('INPUT_CFR_AUDIT_ERROR',{error:String(e),line});child.kill();res.destroy(failed);}if(!mpeg2&&!config.receiverCfr&&/\bn:\s*\d+\s+pts:\s*(?:NOPTS|N\/A)\b.*?\bs:\d+x\d+\b/.test(line)){failed=Error('Missing decoded video presentation timestamp');log('INPUT_VIDEO_CLOCK_ERROR',{connectionId,error:failed.message});child.kill();}const decodedIndex=/Parsed_showinfo.*n:\s*(\d+).*pts:/.exec(line);if(decodedIndex&&Number(decodedIndex[1])>lastDecodedIndex){lastDecodedIndex=Number(decodedIndex[1]);lastProgress=Date.now();}if(config.experimentalClock&&/Parsed_showinfo/.test(line)){const inputTicks=quantizedVideoTimestamp(line);if(inputTicks!==undefined)try{clockAudit!.push(inputTicks);}catch(e){failed=e as Error;log('TIMING_MODEL_ERROR',{error:String(e),line});child.kill();res.destroy(failed);}}{if(!pipeAudits&&dualClocks){try{dualClocks.consume(line);}catch(e){failed=e as Error;log('AUDIO_CLOCK_ERROR',{error:String(e),clocks:dualClocks.tracks,line});child.kill();res.destroy(failed);}}else if(!pipeAudits&&audioClock){const matches=line.matchAll(/n:(\d+) pts:([\d+-]+) pts_time:\S+ fmt:(\S+) channels:\d+ chlayout:\S+ rate:(\d+) nb_samples:(\d+)/g);
 for(const [,ordinal,pts,format,hz,count] of matches)try{
  if(inputAudioAudit&&format==='fltp'){inputAudioAudit.push(Number(ordinal),Number(pts),Number(hz),Number(count));continue;}
  if(inputAudioAudit)assert.equal(format,'flt','Unidentified normalized audio audit record');
  assert.equal(Number(ordinal),audioClock.frames,'Audio audit log sequence');
  audioClock.push(Number(pts)/audioClock.sampleRate,Number(count),Number(hz));
 }catch(e){failed=e as Error;log('AUDIO_CLOCK_ERROR',{error:String(e),clock:audioClock,line});child.kill();res.destroy(failed);}
}}};
 const stderrLines=new FfmpegLogLines((line,complete)=>{
  if(!hdrJob)readHdr(line,complete);
  if(complete&&line)inspectLogLine(line);
 });
 if(hdrJob){
  const colourLines=new FfmpegLogLines(readHdr);
  hdrJob.colourStderr.on('data',(chunk:Buffer)=>colourLines.push(chunk));
  hdrJob.colourStderr.once('end',()=>colourLines.finish());
 }
 child.stderr!.on('data',(chunk:Buffer)=>{
  const text=String(chunk);stderrLines.push(chunk);tail=(tail+text).slice(-65536);
  if(firstDecodedSeconds===undefined&&/Parsed_showinfo.*n:\s*0/.test(tail)){firstDecodedSeconds=(performance.now()-begin)/1000;log('FIRST_DECODED_PICTURE',{connectionId,secondsSinceRequest:firstDecodedSeconds,note:'first pre-roll decoded picture; source seek completion is bounded above by this event'});}
 });
 child.stderr!.once('end',()=>stderrLines.finish());
 const kill=hdrJob?.cancel??jitEncoderCancellation(child);if(session?.res===res)session.cancel=kill;const opening=openings.get(res);
 const disconnect=()=>{log('HTTP_DISCONNECT',{connectionId,normalEnd:res.writableFinished,secondsSinceRequest:(performance.now()-begin)/1000});if(failed||res.writableEnded||!opening?.hold(kill))kill();};res.once('close',disconnect);if(res.destroyed)kill();const idle=setInterval(()=>{if(Date.now()-lastProgress>30000){failed=new Error('JIT encoder/output made no progress for30s');kill();res.destroy(failed);}},1000);idle.unref();
 let stablePacingSeconds:number|undefined;let firstDecodedAt:number|undefined;let firstWrite:number|undefined,bytes=0,blocks=0,leadMin=Infinity,leadMax=-Infinity,underruns=0,drains=0,readyTime=0,encodingInitialSpeed=0,startupReason: 'buffer-target'|'validated-segment-end'|undefined,segmentEnd:ReturnType<typeof validateJitSegmentEnd>|undefined;
 try{const sourceBytes=(async function*(){for await(const b of child.stdout!){lastProgress=Date.now();firstDecodedAt??=(performance.now()-begin)/1000;yield b as Buffer;}if(failed)throw failed;await exit;})();// A failed process exit precedes EOF presentation audits.
 const firstPackets=normalizeJitAudio(tsPackets(sourceBytes),stats,minimum,mpeg2?{videoPid:320,audioPid:321,reordered:true}:config.receiverCfr?executionPlan.avcFrameRate?{avcB1:true}:{exactVideoDelta:3003}:{});const packets=secondStats?normalizeJitAudio(firstPackets,secondStats,minimum,mpeg2?{videoPid:320,audioPid:322,reordered:true}:{audioPid:258}):firstPackets;const audioPids=config.dualAudio?[321,322]:[321];const colorAudits=colorNormalized?audioPids.map(audio=>new TsStabilityAudit({pmt:257,pcr:256,video:320,audio})):undefined;let colorPacket=0;const startupTs:Buffer[]=[];let startupTsBytes=0;const checkColorTransport=()=>{for(const a of colorAudits??[])for(const k of ['malformed','tei','scrambled','ccErrors','crcErrors','pcrBackwards','audioPtsGaps','audioInvalid'] as const)assert.equal(a.counts[k],0,k);};
 const outputPackets=mpeg2?splitPcrPackets(packets,257,320,256):packets;const auditedPackets=(async function*(){for await(const ts of outputPackets){hdrOutput?.feed(ts);if(colorAudits){for(const a of colorAudits)a.feed(ts,colorPacket);colorPacket++;checkColorTransport();if(startupTsBytes<2*1024**2){startupTs.push(Buffer.from(ts));startupTsBytes+=188;}}yield ts;}})();const output=jpBlocks(liveTts(auditedPackets,stats,mpeg2?-13500000:0),mpeg2?MPEG2_BLOCK_PACKETS:29);
 let secondarySegmentEnd:ReturnType<typeof validateJitSegmentEnd>|undefined;
 const validateSecond=async()=>{if(!secondStats)return;const endpoint=executionPlan.reconcileAudioTimeline&&endSeconds>=Number(probe.format.duration)-3?(audioEndEvidenceSecond??await legacyAudioEndpoint(reference.sourceFingerprint,probe,config.audioCacheDirectory??path.join(config.logDirectory,'audio-end-cache'),preparationSignalFor(res),1)):undefined;secondarySegmentEnd=validateJitSegmentEnd({...secondStats,pcrIntervals:stats.pcrIntervals},requested,endSeconds,endpoint?.end??sourceAudioEndpoint(probe,1),mpeg2?MPEG2_MEDIA_SHIFT:ENCODE_RECIPE.commonShiftTicks,audioStartEvidenceSecond?.start);if(pipeAudits){const ends=[segmentEnd,secondarySegmentEnd];pipeAudits.forEach((a:any,i:number)=>{const c=a.finish();assert.ok(c.frames>0||ends[i]?.audioCoverage==='source-ended-before-request','Missing independent audio clock');});}else dualClocks!.validate([!!audioEndEvidence&&audioEndEvidence.end<=requested,!!endpoint&&endpoint.end<=requested]);};
 const independentlyVerifiedAudioEnd=async()=>{
  const declared=mpeg2Input?.verifyShortAudioEnd;
  if(declared===undefined)return;
  if(endSeconds<declared-.064)return declared;
  const evidence=await verifyShortAudioEndpoint(reference.sourceFingerprint,declared,probe.streams.find((s:any)=>s.codec_type==='audio'),preparationSignalFor(res));
  log('MPEG2_SHORT_AUDIO_ENDPOINT',{connectionId,declared,...evidence});
  return evidence.end;
 };
 const ready=startupBlocks(output,config.startupSeconds,(seconds,bufferBytes,reason)=>{startupReason=reason;readyTime=(performance.now()-begin)/1000;encodingInitialSpeed=seconds/Math.max(.001,(performance.now()-encodeAt)/1000);log('STARTUP_READY',{connectionId,targetSeconds:config.startupSeconds,seconds,bufferBytes,reason,requested,endSeconds,secondsSinceGet:readyTime,initialGenerationSpeed:encodingInitialSpeed});},endSeconds-requested<=config.startupSeconds?async()=>{await exit;if(failed)throw failed;assert.ok(!res.destroyed,'Finite segment cancelled');segmentEnd=validateJitSegmentEnd(stats,requested,endSeconds,audioEndEvidence?.end??await independentlyVerifiedAudioEnd()??repairedAudioEnd??sourceAudioEndpoint(probe),mpeg2?MPEG2_MEDIA_SHIFT:ENCODE_RECIPE.commonShiftTicks,expectedAudioStart,videoOnly);await validateSecond();log('SEGMENT_EOF_VALIDATED',{connectionId,secondarySegmentEnd,segmentEnd,secondsSinceRequest:(performance.now()-begin)/1000});}:undefined);
 async function reconnect(){
  if(!opening||failed)throw Error('Client disconnected');
  res=await opening.resume();
  res.once('close',disconnect);
  res.writeHead(200,headers);res.flushHeaders();
  log('OPENING_REPLAY',{connectionId});
  const replay=await opening.replay(res,ENCODE_RECIPE.leadMs);
  firstWrite=replay.start;
  log('OPENING_CAUGHT_UP',{connectionId,bytes:replay.bytes});
 }
 for await(const block of ready){if(failed)throw failed;if(res.destroyed)await reconnect();if(hdrAudit){
  try{hdrAudit.checkOutput(block.mediaSeconds,firstWrite===undefined);}catch(error){log('HDR_COLOUR_AUDIT_UNAVAILABLE',{connectionId,error:String(error),counts:hdrAudit.summary()});throw error;}
 }const now=performance.now();if(firstWrite===undefined){hdrOutput?.ready();if(colorNormalized){const h=inspectMpeg2Startup(Buffer.concat(startupTs));assert.ok(h.display.length>0&&h.display.every((v:any)=>JSON.stringify(v.colour)===JSON.stringify(mpeg2ColorCodes(colorNormalized.output))),'Normalized output colour header');assert.equal(h.program?.pcrPid,256);assert.deepEqual(h.program?.streams.map((v:any)=>v.pid),[320,...audioPids]);assert.equal(h.dts.min,3003);assert.equal(h.dts.max,3003);checkColorTransport();log('COLOR_STARTUP_VALIDATED',{header:h,scope:'Decoded prefix only; source PCM/TS clocks continue, 64ms and full EOF not known yet'});}firstWrite=now;state='streaming';log('HTTP_RESPONSE',{connectionId,status:200,headers,transferEncoding:'chunked'});res.writeHead(200,headers);res.flushHeaders();log('FIRST_HTTP_BODY',{connectionId,secondsSinceRequest:(performance.now()-begin)/1000});}let elapsed=(performance.now()-firstWrite)/1000;const wait=(block.mediaSeconds-ENCODE_RECIPE.leadMs/1000-elapsed)*1000;if(wait>1)await new Promise<void>(r=>setTimeout(r,wait));if(res.destroyed)await reconnect();elapsed=(performance.now()-firstWrite)/1000;const lead=block.mediaSeconds-elapsed;if(elapsed>3){if(stablePacingSeconds===undefined){stablePacingSeconds=(performance.now()-begin)/1000;log('PACING_STABLE',{connectionId,secondsSinceRequest:stablePacingSeconds,lead});}leadMin=Math.min(leadMin,lead);leadMax=Math.max(leadMax,lead);if(lead<0)underruns++;}
 opening?.remember(block);
 const ok=res.write(block.bytes);bytes+=block.bytes.length;blocks++;if(!ok){drains++;try{await waitJitDrain(res)}catch(error){if(!res.destroyed||!opening)throw error;await reconnect()}}if(blocks%300===0)log('JIT_PROGRESS',{connectionId,elapsed,mediaSeconds:block.mediaSeconds,lead,bytes,writableLength:res.writableLength,stats:{...stats}});
 }
 await exit;
 if(!segmentEnd&&(videoOnly||mpeg2||executionPlan.reconcileAudioTimeline||!!pipeAudits||!!config.receiverCfr||runtime?.presentationEnd!==undefined)){
  const endpoint=executionPlan.reconcileAudioTimeline&&endSeconds>=Number(probe.format.duration)-3?(audioEndEvidence??await legacyAudioEndpoint(reference.sourceFingerprint,probe,config.audioCacheDirectory??path.join(config.logDirectory,'audio-end-cache'),preparationSignalFor(res))):undefined;
  if(endpoint&&!audioEndEvidence)log('SOURCE_AUDIO_ENDPOINT',endpoint);
  segmentEnd=validateJitSegmentEnd(stats,requested,endSeconds,endpoint?.end??await independentlyVerifiedAudioEnd()??repairedAudioEnd??sourceAudioEndpoint(probe),mpeg2?MPEG2_MEDIA_SHIFT:ENCODE_RECIPE.commonShiftTicks,expectedAudioStart,videoOnly);
 }
 if(secondStats&&!secondarySegmentEnd)await validateSecond();
 if(hdrAudit)log('HDR_COLOUR_AUDIT_COMPLETE',{connectionId,input:hdrAudit.finish(),output:hdrOutput!.finish()});automaticInputAudit?.finish();decodedColorAudit?.finish();ordinaryColorAudit?.finish();if(colorAudits){for(const a of colorAudits)a.finish();checkColorTransport();log('COLOR_TRANSPORT_AUDIT',colorAudits.map(a=>({counts:a.counts,maxPcrGapMs:a.maxPcrGapMs,maxAudioPtsErrorMs:a.maxAudioPtsErrorMs})));}
 if(automaticInputAudit)log('AUTOMATIC_INPUT_VIDEO_AUDIT',{...automaticInputAudit,quality:automaticInputAudit.concealmentWarnings?'decoder-concealment-observed; not certified-clean-pixels':'no-reported-concealment',timeAxis:'pre-CFR sequence/progressive/monotonic/gap checks enforced'});
 if(inputAudioAudit){
  assert.ok(stats.audioFrames===0||inputAudioAudit.frames>0&&audioClock&&audioClock.frames>0,'Missing source or normalized audio clock evidence');
  log('AUDIO_TIMELINE_NORMALIZED',{connectionId,frames:inputAudioAudit.frames,gaps:inputAudioAudit.gaps,overlaps:inputAudioAudit.overlaps,maxGapSeconds:inputAudioAudit.maxGapSeconds,maxOverlapSeconds:inputAudioAudit.maxOverlapSeconds});
 }
 const coverage=[streamCoverage({kind:'video',first:stats.firstVideoPts===undefined?undefined:(stats.firstVideoPts-(mpeg2?MPEG2_MEDIA_SHIFT:ENCODE_RECIPE.commonShiftTicks))/90000,last:stats.lastVideoPts===undefined?undefined:(stats.lastVideoPts-(mpeg2?MPEG2_MEDIA_SHIFT:ENCODE_RECIPE.commonShiftTicks))/90000,count:stats.videoPictures},requested,endSeconds),... (videoOnly?[]:[stats,...(secondStats?[secondStats]:[])]).map(a=>streamCoverage({kind:'audio' as const,first:a.firstAudioPts===undefined?undefined:(a.firstAudioPts-(mpeg2?MPEG2_MEDIA_SHIFT:ENCODE_RECIPE.commonShiftTicks))/90000,last:a.lastAudioFramePts===undefined?undefined:(a.lastAudioFramePts-(mpeg2?MPEG2_MEDIA_SHIFT:ENCODE_RECIPE.commonShiftTicks))/90000,count:a.audioFrames,unitDuration:1920/90000},requested,endSeconds))];log('STREAM_COVERAGE',{connectionId,streams:coverage,contentPreservation:'not-proven'});
 const after=await fs.stat(config.source);assert.equal(after.size,sourceBefore.size);assert.equal(after.mtimeMs,sourceBefore.mtimeMs);assert.equal(underruns,0,'JIT runtime buffer underrun');const sourceClocks=pipeAudits?.map((a:AacPipeAudit)=>a.clock)??dualClocks?.tracks,primaryClock=sourceClocks?.[0]??audioClock;res.end();lastResult={connectionId,executionAttempt,trialId,seek,endSeconds,completed:true,startupReason,segmentEnd,...(secondStats?{dualAudio:config.dualAudio,secondarySegmentEnd,secondaryStats:secondStats,sourceAudioAudit:pipeAudits?.map((a:any)=>a.summary()),sourceAudioClocks:sourceClocks}:{}),audioClock:primaryClock&&{frames:primaryClock.frames,samples:primaryClock.samples,maxErrorSeconds:primaryClock.maxErrorSeconds,toleranceSeconds:primaryClock.toleranceSeconds},bytes,blocks,stats,leadMin,leadMax,underruns,drains,secondsToFirstBody:readyTime,initialGenerationSpeed:encodingInitialSpeed,firstEncodedTransportSeconds:firstDecodedAt,firstDecodedPictureSeconds:firstDecodedSeconds,sourceSeekCompletionUpperBoundSeconds:firstDecodedSeconds,stablePacingSeconds};log('JIT_END',lastResult);
 }catch(e){kill();await exit.catch(()=>{});lastResult={connectionId,executionAttempt,completed:false,cancelled:res.destroyed&&!failed,error:failed?String(failed):res.destroyed?'Client disconnected or session replaced':String(e),bytes,stats,leadMin,underruns};log('JIT_END',lastResult);throw e;}finally{clearInterval(idle);res.off('close',disconnect);kill();}
 }
 }
 return {server,handle:handler,status:()=>({state,active,executors,maxConcurrentExecutors,cancellations,lastResult}),stop:async()=>{if(session){state='stopping';session.cancel?.();}await requests.stop('stream');}};
}
if(process.argv[1]?.endsWith('jit-server.ts')){const config:JitConfig=JSON.parse(await fs.readFile(process.argv[2]??'data/jit-experiment.json','utf8'));const {server}=await createJitServer(config);server.listen(config.port,'0.0.0.0',()=>console.log(JSON.stringify({ready:true,port:config.port,normalTsUnchanged:true})));}
