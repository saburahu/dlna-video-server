import {JitOpening,openings} from './jit-opening.js';
import {recoverableAudioOpening,inspectAacOpeningClock} from './jit-audio-clock.js';
import {AVC_5994_JIT} from './avc-5994-jit.js';
import {receiverAvcFrameRate,createAvcFrameRateSettings,type ReceiverAvcFrameRate} from './receiver-avc-frame-rate.js';
import {jitPlaybackProbe} from './mov-audio-selection.js';
import {inspectMovDisplayHeader} from './mov-display-header.js';
import {jitPresentationDuration,movEditPresentationEnd} from './mov-presentation-timing.js';
import {audioCopyPlan,audioCopyRequest,AUDIO_COPY_PROFILE,AUDIO_COPY_PROTOCOL,type AudioCopyPlan} from './audio-copy-plan.js';
import {createAudioCopyRuntime} from './audio-copy-runtime.js';
import {HDR_HOST_UNAVAILABLE,hdrHostRejects,hdrHostCapability,needsHdrAacConfig,hdrNormalizationPlan} from './hdr-normalization.js';
import {inputFacts,movInputIssue,movGeometryPlan} from './input-facts.js';
import {JitHeadPreparation} from './jit-head-preparation.js';
import {mpeg2ColorPlan} from './mpeg2-color-normalization.js';
import {createMpeg2TrialSettings} from './mpeg2-trial-settings.js';
import {mpeg2TrialState,type ReceiverMpeg2Trial} from './receiver-mpeg2-trial.js';
import {MPEG2_TEMPORAL_FIELDS_POLICY,mpeg2CadenceReady,mpeg2FieldSelection,mpeg2InputDiagnostics,mpeg2InputEligibility,mpeg2TemporalFieldsPolicy,mpeg2UnprocessableInput} from './mpeg2-input-scope.js';
import {avcHighRateCandidate,avcHighRateEligible,commonAvcCadence,COMMON_AVC_CFR} from './compatible-container-cfr.js';
import {cameraTsClassification,cameraTsFilename,cameraTsInput,cameraTsPlaybackProbe,cameraTsSeek} from './camera-ts-input.js';
import {createCameraFieldObserver} from './camera-temporal-fields.js';
import {cadenceCandidate,resolvedDisplayCadence,type DisplayCadenceEvidence} from './display-cadence.js';
import {automaticWmaProInput} from './automatic-wmapro-input.js';
import type {ReceiverH264AviCfrTrial} from './receiver-h264-avi-cfr-trial.js';
import {selectDualAudio,dualAudioBinding,type DualAudioPermission} from './jit-dual-audio.js';
import {scopedWmaInputPermission,wmaInputBinding,type WmaInputPermission} from './wma-input-permission.js';
import {receiverCfrBinding,type ReceiverCfrTrial} from './receiver-cfr-trial.js';
import type {ReceiverWmvCfrTrial} from './receiver-wmv-cfr-trial.js';
import {isMpeg2JitTarget,MPEG2_JIT_PROTOCOL,MPEG2_JIT_FEATURES,mpeg2Seek} from './mpeg2-jit-target.js';
import {matchingJitTrial,jitRecipeFingerprint,type JitClientTrial} from './jit-client-trial.js';
import {parseSinkProtocolInfo} from './playback-decision.js';
import assert from 'node:assert/strict';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ExperimentalEntry } from './experimental-catalog.js';
import { matchingFingerprint, snapshotHash, type Fingerprint, type ShadowPolicy, type CapabilitySnapshot } from './playback-shadow.js';
import { readShadowJson, saveShadowJson, shadowDirectory, acquireCapability, type RegisteredDmp } from './playback-shadow-store.js';
import { execute, ffprobe,ffmpeg } from './prepare-executor.js';
import {inspectMp4AacOrigin,mp4AacOriginCandidate,MP4_AAC_ORIGIN} from './mp4-aac-origin.js';
import { createJitServer, CATALOG_JIT_STARTUP_SECONDS, JIT_FEATURES, JIT_PROTOCOL } from './jit-server.js';
import { minimumRemovalTicks } from './cadence-normalization.js';
import {retainedPtsCorrection} from './retained-pts.js';
import { boundedGridSeek, usesBoundedAudioGridSeek, seekTrackTimeBase, seekCheckpoints, resolveJitSeek, jitPresentationStart, JitSeekUnavailableError, jitSeekFailureStatus } from './jit-seek.js';
import { parseTimeSeek, timeSeekErrorStatus } from './time-seek.js';
import {avcSdrPixelConversion} from './jit-input-video.js';
import {catalogJitCandidate} from './catalog-jit-candidate.js';
import {chooseJitTiming,rejectJitTiming,type JitTimingMode} from './jit-timing-policy.js';
import {installedJitDecoders} from './jit-source-support.js';
import {randomUUID} from 'node:crypto';
import {JitRequestQueue,type JitRequestLease} from './jit-request-queue.js';
import {resolveJitClient} from './jit-client-policy.js';
import {createAutomaticJitClients,AUTOMATIC_CLIENT_VERSION} from './automatic-jit-client.js';
import {discoverClientEndpoints} from './client-family-discovery.js';
import {selectClientAdmission,type ClientAdmissions,type ClientAdmission} from './jit-client-admission.js';

export interface ExperimentalJitPolicy {
  avcFrameRates?:ReceiverAvcFrameRate[];
  audioCopyTrial?:{version:typeof AUDIO_COPY_PROFILE;enabled:boolean;scope:'isolated-experiment'};
  version: 'experimental-jit-v1'; enabled: boolean; targetProfile: string; policy: ShadowPolicy;
  capabilities: CapabilitySnapshot[];
  items: { objectId: string; sourceFingerprint: Fingerprint; durationSeconds: number }[];
  catalogMetadataResources?:boolean;
  catalogGenericView?:boolean;
  timingPolicy?:JitTimingMode;
  clientTrials?:JitClientTrial[];
  receiverCfrTrials?:ReceiverCfrTrial[];
  receiverWmvCfrTrials?:ReceiverWmvCfrTrial[];
  receiverH264AviCfrTrials?:ReceiverH264AviCfrTrial[];
  dualAudioPermissions?:DualAudioPermission[];
  wmaInputPermissions?:WmaInputPermission[];
  /** Explicit PC/receiver trial; default off until expanded MPEG-2 inputs are verified. */
  mpeg2InputTrial?:boolean; // Retired: ignored. Never grants a family-wide trial.
  mpeg2ReceiverTrials?:ReceiverMpeg2Trial[];
  /** MPEG-2 temporal fields default on; explicit disabled or invalid values keep the established grid. */
  mpeg2TemporalFields?:'disabled'|typeof MPEG2_TEMPORAL_FIELDS_POLICY;
  automaticClients?:{version:typeof AUTOMATIC_CLIENT_VERSION;enabled:boolean;priority?:'automatic-first'|'individual-first';automaticOnlyDeviceIds?:string[];legacyInputs?:boolean;wmaInputs?:import('./wma-input-scope.js').WmaInputPolicy};
  clientAdmissions?:ClientAdmissions;
  /** Bounded capacity; preparation, playback and replacement cleanup share a slot. */
  maxConcurrentSessions?:1|2;
  /** Transient selected request view; never persisted by policy writers. */
  _admission?:Omit<ClientAdmission,'policy'>;
}
export interface JitResource { audioCopy?:AudioCopyPlan; protocolInfo: string; durationSeconds: number; targetProfile: string; clientBinding?:string }
export type JitTrace = (category: string, detail: unknown) => void;
const normalizedIp = (s: string) => s.replace(/^::ffff:/, '');
export const jitMetadataPath = (directory: string, fingerprint: Fingerprint) => path.join(directory, 'jit-metadata', `${snapshotHash(JSON.stringify({ version: 1, path: fingerprint.path, size: fingerprint.size, mtimeMs: fingerprint.mtimeMs }))}.json`);
export function hevcFrameSequence(header:string){
 const values=(name:string)=>[...header.matchAll(new RegExp('\\b'+name+'\\s+[01]+\\s*=\\s*([01])','g'))].map(m=>Number(m[1]));
 const fields=values('field_seq_flag'),info=values('frame_field_info_present_flag');
 const progressive=values('general_progressive_source_flag'),interlaced=values('general_interlaced_source_flag');
 const progressiveSource=progressive.length>0&&interlaced.length>0&&progressive.every(v=>v===1)&&interlaced.every(v=>v===0);
 // The picture timing SEI can be present in a frame sequence.
 return fields.length&&info.length&&fields.every(v=>v===0)&&(info.every(v=>v===0)||progressiveSource)?'frame-sequence':undefined;
}

/** Metadata-only, lazy and persistent. Never collects a full frame JSON. */
export async function inspectJitMetadata(directory: string, fingerprint: Fingerprint, signal?:AbortSignal) {
  const file = jitMetadataPath(directory, fingerprint);
  const cached = await readShadowJson<{ fingerprint: Fingerprint; probe: any }>(file).catch(() => undefined);
  const cacheHit=!!(cached&&matchingFingerprint(cached.fingerprint,fingerprint)&&Number(cached.probe?.format?.duration)>0);
  const refreshFacts=cacheHit&&/\.mov$/i.test(fingerprint.path)&&cached!.probe.inputFacts?.version!==1;
  const probe=cacheHit&&!refreshFacts?cached!.probe:JSON.parse((await execute(ffprobe(), ['-v', 'error', '-probesize','4194304','-analyzeduration','2000000', '-show_streams', '-show_format', '-of', 'json', fingerprint.path], { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024,signal })).stdout);
  let headerProbe=false;
  if(cameraTsFilename(fingerprint.path)&&!probe.cameraTsClassification){
    probe.cameraTsClassification=await cameraTsClassification(fingerprint);
    headerProbe=true;
  }
  if(probe.streams?.some((s:any)=>s.codec_type==='video'&&s.codec_name==='hevc'&&!s.field_order)&&(!probe.inputPictureStructureEvidence||!probe.inputPictureStructure&&probe.inputPictureStructureEvidence.version!==2&&probe.streams.some(avcSdrPixelConversion))){
    const result=await execute(ffmpeg(),['-nostdin','-hide_banner','-loglevel','info','-probesize','4194304','-analyzeduration','2000000','-i',fingerprint.path,'-map','0:v:0','-c:v','copy','-bsf:v','trace_headers','-frames:v','1','-f','null','-'],{windowsHide:true,timeout:30000,maxBuffer:1048576,signal});
    probe.inputPictureStructure=hevcFrameSequence(result.stderr);
    probe.inputPictureStructureEvidence={version:2,status:'stream-header',reference:'HEVC SPS field_seq_flag and progressive-source flags; no decode',scope:'coded picture structure; source scan remains unknown'};headerProbe=true;
  }
  if(/\.mov$/i.test(fingerprint.path)&&probe.streams?.some((s:any)=>s.codec_type==='video'&&(['arib-std-b67','smpte2084'].includes(s.color_transfer)||s.side_data_list?.some((d:any)=>d.side_data_type==='Display Matrix')))&&(probe.movDisplayHeader?.version!==1||probe.movDisplayHeader?.issue==='clean-aperture-unverified'||(probe.movDisplayHeader?.issue==='aperture-dimensions-unverified'&&!probe.movDisplayHeader.apertureChecked)||probe.streams.filter((s:any)=>s.codec_type==='audio').length>1&&!probe.movDisplayHeader?.audioFacts)){probe.movDisplayHeader=await inspectMovDisplayHeader(fingerprint,signal);headerProbe=true;}
  if(probe.movPresentation===undefined&&String(probe.format?.format_name).split(',').includes('mp4')){
    try{
      const headers=probe.movDisplayHeader?.movieTiming?probe.movDisplayHeader:await inspectMovDisplayHeader(fingerprint,signal);
      const end=movEditPresentationEnd(probe,headers.movieTiming);
      probe.movPresentation=end===undefined?null:{end};
      headerProbe=true;
    }catch(error){
      signal?.throwIfAborted();
      probe.movPresentation=null;
      headerProbe=true;
    }
  }
  if(needsHdrAacConfig(probe)){
    const audio=probe.streams.find((s:any)=>s.codec_type==='audio');
    const result=await execute(ffprobe(),['-v','error','-probesize','4194304','-analyzeduration','2000000','-select_streams','a','-show_streams','-show_data','-show_entries','stream=index,extradata','-of','json',fingerprint.path],{windowsHide:true,timeout:10000,maxBuffer:256*1024,signal});
    const configs=JSON.parse(result.stdout).streams;
    const config=configs?.find((s:any)=>s.index===audio.index)?.extradata;
    // Exact two-byte MPEG-4 AudioSpecificConfig: AAC-LC stereo, 1024 samples, no extensions.
    const expected=Number(audio.sample_rate)===44100?'1210':'1190';
    audio.aacLcConfig=typeof config==='string'&&/^\s*00000000: ([\da-f]{4})\s{2,}[^\r\n]*\s*$/i.exec(config)?.[1]?.toLowerCase()===expected;
    headerProbe=true;
  }
  const audioStreams=probe.streams?.filter((s:any)=>s.codec_type==='audio')??[];
  const track=audioStreams[0];
  const gapAudio=audioStreams.length===1&&track.codec_name==='aac'&&(track.aacLcConfig===true||
   !track.profile&&Number(track.sample_rate)===48000&&track.channels===2&&track.time_base==='1/48000')?track:undefined;
  if(gapAudio&&!gapAudio.aacOpeningClockChecked){
    const opening=await execute(ffprobe(),['-v','error','-select_streams','a:0','-read_intervals','%+1','-show_frames','-show_entries','frame=pts,nb_samples','-of','csv=p=0',fingerprint.path],{windowsHide:true,timeout:10000,maxBuffer:65536,signal});
    const clockIssue=inspectAacOpeningClock(opening.stdout,Number(gapAudio.sample_rate),String(gapAudio.time_base));
    if(gapAudio.aacLcConfig===true)gapAudio.aacLcClockIssue=clockIssue;
    if(clockIssue&&!opening.stderr.trim()&&recoverableAudioOpening(opening.stdout,Number(gapAudio.sample_rate),String(gapAudio.time_base))){
      gapAudio.audioGapPadding=true;
      delete gapAudio.aacLcClockIssue;
    }
    gapAudio.aacOpeningClockChecked=true;
    headerProbe=true;
  }
  if(mp4AacOriginCandidate(probe)){
    const binaries=[ffmpeg(),ffprobe()];
    const versions=await Promise.all(binaries.map(async file=>{
      // A bare PATH lookup is validated again by each process.
      const stat=path.isAbsolute(file)?await fs.stat(file).catch(()=>undefined):undefined;
      return stat?[file,stat.size,stat.mtimeMs]:undefined;
    }));
    const toolKey=versions.every(Boolean)?snapshotHash(JSON.stringify(versions)):undefined;
    if(!toolKey||probe.mp4AacOriginTool!==toolKey){
      try{
        probe.mp4AacOrigin=await inspectMp4AacOrigin(fingerprint.path,signal)?MP4_AAC_ORIGIN:null;
        probe.mp4AacOriginTool=toolKey;
        headerProbe=true;
      }catch(error){
        signal?.throwIfAborted();
        probe.mp4AacOrigin=undefined;
        probe.mp4AacOriginTool=undefined;
      }
    }
  }
  assert.ok(Number.isFinite(Number(probe.format?.duration))&&Number(probe.format?.duration)>0,'Input duration unavailable from bounded header probe');
  const after = await fs.stat(fingerprint.path);
  assert.ok(after.size === fingerprint.size && after.mtimeMs === fingerprint.mtimeMs, 'Source changed during metadata probe');
  const decoders=await installedJitDecoders();if(JSON.stringify(probe.executionDecoders)!==JSON.stringify(decoders)){probe.executionDecoders=decoders;headerProbe=true;}
  probe.inputFacts=inputFacts(probe);
  if(!cacheHit||headerProbe||refreshFacts)await saveShadowJson(file, { fingerprint, probe });
  return { probe:cameraTsPlaybackProbe(probe), cacheHit:cacheHit&&!refreshFacts };
}

type Runtime = Awaited<ReturnType<typeof createJitServer>>;
interface Dependencies {
  /** Deployment-level compatibility experiment. No normal setting or model/identity rule. */
  avc5994Compatibility: true;
  inspect: typeof inspectJitMetadata;
  capability: typeof acquireCapability;
  createRuntime: typeof createJitServer;
  mpeg2AutoFieldTrial: true;
  timing: typeof chooseJitTiming;
  devices: () => Promise<RegisteredDmp[]>;
  discover:typeof discoverClientEndpoints;
  checkpoints:typeof seekCheckpoints;
  resolveSeek:typeof resolveJitSeek;
}

function avc5994Profile(profile:ShadowPolicy['profiles'][number]|undefined,probe:any,receiverCfr:unknown,dualAudio:unknown,clock:unknown){
 if(!profile||profile.id!=='legacy-jp-observed'||profile.video.value.level!==40||profile.transport.value.profileName!=='AVC_TS_JP_AAC_T'||
    receiverCfr!==COMMON_AVC_CFR||dualAudio||clock||!avcHighRateEligible(probe))return;
 const high=structuredClone(profile);
 high.video.value.profile=AVC_5994_JIT.profile;
 high.video.value.level=AVC_5994_JIT.level;
 high.video.value.timing.id=AVC_5994_JIT.revision;
 high.video.value.timing.constraint.maxMBPS=522240;
 return high;
}

/** Adapt the existing AVC contract for the high-rate grid. JP conformance is unconfirmed. */
export function avc5994CompatibilityInput(config:Parameters<typeof createJitServer>[0], runtime:Parameters<typeof createJitServer>[1], enabled=false,authorization?:ReceiverAvcFrameRate,bound=!!authorization){
 if(!enabled||!runtime||(!runtime.clientTrial&&!bound))return {config,runtime};
 const original=runtime.reference;
 const profile=avc5994Profile(original.policy.profiles.find(p=>p.id===original.targetProfile),runtime.probe,config.receiverCfr,config.dualAudio,config.experimentalClock);
 if(!profile)return {config,runtime};
 const reference={...original,policy:{...original.policy,profiles:original.policy.profiles.map(value=>value.id===profile.id?profile:value)}};
 const cap=reference.capabilitySnapshot;
 const clientTrial=runtime.clientTrial??{version:'jit-client-trial-v1' as const,enabled:true,deviceId:cap.deviceId,sinkHash:cap.sinkHash,targetProfile:reference.targetProfile,recipeFingerprint:'',containers:['mp4','matroska'],reference:''};
 return {config:{...config,avcFrameRate:'60000/1001' as const},runtime:{...runtime,reference,clientTrial:{...clientTrial,containers:clientTrial.containers.filter(c=>['mp4','matroska'].includes(c)),recipeFingerprint:jitRecipeFingerprint(profile),automaticEvidence:undefined,reference:'JP 1080p59.94 compatibility; normative conformance unconfirmed'},...(authorization?{avcFrameRateAuthorization:authorization}:{}),avcOutputExperiment:bound?'receiver-compatibility' as const:'legacy-jp-lan' as const}};
}

/** Opt-in sources only. Runtime objects are client/resource scoped, never a global transcoder. */
export function createExperimentalJit(directory: string, trace: JitTrace, overrides: Partial<Dependencies> = {}) {
  const hdrHost=hdrHostCapability();
  const observeCameraFields=process.env.PT3_AVC_CAMERA_FIELDS==='1'?createCameraFieldObserver():undefined;
  const deps = { inspect: inspectJitMetadata, capability: acquireCapability, createRuntime: createJitServer, timing:chooseJitTiming, checkpoints:seekCheckpoints, resolveSeek:resolveJitSeek,
    devices: async () => await readShadowJson<RegisteredDmp[]>(path.join(shadowDirectory(), 'devices.json')) ?? [], ...overrides };
  const baseRuntime=deps.createRuntime;
  if(deps.avc5994Compatibility)deps.createRuntime=async(config,runtime)=>{const chosen=avc5994CompatibilityInput(config,runtime,true);trace('AVC_COMPATIBILITY_SELECTION',{outputRate:chosen.config.avcFrameRate??'established-contract',sourceHeaderRate:runtime?.probe?.streams?.find((s:any)=>s.codec_type==='video')?.r_frame_rate,reason:chosen.config.avcFrameRate?'bounded-progressive-HDR-high-evidence; explicit-isolated-deployment':'existing-contract-kept; outside-validated-high-grid-scope',normativeConformance:'unconfirmed; no family-wide promotion'});return baseRuntime(chosen.config,chosen.runtime);};
  const automatic=createAutomaticJitClients(directory,trace,async(remote,known=[],diagnostic)=>
    (deps.discover??discoverClientEndpoints)(remote,[...known,...await deps.devices()],diagnostic));
  const copyRuntime=createAudioCopyRuntime(trace);
  let copyIsolation=false;
  const heads=new JitHeadPreparation();
  const selectionLogs=new Map<string,string>();
  const sessions = new Map<string, { key: string; runtime: Runtime }>();
  const preparing = new Set<string>();
  const timingPreparing = new Set<string>();
  let arrival=0;
  let outputChanging=false,activeDeliveries=0;
  const requests=new JitRequestQueue(trace);
  const candidates=new Map<string,JitOpening>();
  const arrivals=new WeakMap<IncomingMessage,{began:number;generation:number;requestId:string}>();
  function receive(req:IncomingMessage){let stamp=arrivals.get(req);if(!stamp){stamp={began:performance.now(),generation:++arrival,requestId:randomUUID()};arrivals.set(req,stamp);}return stamp;}
  let policyStamp=-1,policyValue:ExperimentalJitPolicy|undefined,policyJob:Promise<ExperimentalJitPolicy|undefined>|undefined,policyFingerprint:string|undefined,policyRevision=0;
  async function policy() {
    const file=path.join(directory,'jit.json');
    const stamp=await fs.stat(file).then(s=>s.mtimeMs).catch(()=>-1);
    if(stamp===policyStamp&&policyValue)return policyValue;
    if(policyJob)return policyJob;
    policyJob=(async()=>{const p = await readShadowJson<ExperimentalJitPolicy>(path.join(directory, 'jit.json')).catch(() => undefined);
    const dataDirectory=process.env.PT3_AVC_COPY_EXPERIMENT==='isolated-only'&&process.env.PT3_DATA_DIR?path.resolve(process.env.PT3_DATA_DIR):undefined;
    const settings=dataDirectory?await readShadowJson<any>(path.join(dataDirectory,'settings.json')).catch(()=>undefined):undefined;
    copyIsolation=process.env.PT3_AVC_COPY_EXPERIMENT==='isolated-only'&&!!dataDirectory&&path.resolve(directory)===path.join(dataDirectory,'experimental-catalog')&&path.resolve(process.env.PT3_EXPERIMENTAL_CATALOG_DIR??'')===path.resolve(directory)&&settings&&Number.isSafeInteger(settings.port)&&![19090,19190,19143].includes(settings.port)&&/^uuid:[a-f0-9-]+$/i.test(settings.udn??'')&&p?.automaticClients?.enabled!==true;
    const fingerprint=snapshotHash(JSON.stringify(p??null));if(policyFingerprint!==undefined&&policyFingerprint!==fingerprint)policyRevision++;policyFingerprint=fingerprint;
    if (!p?.enabled || p.version !== 'experimental-jit-v1' || !Array.isArray(p.items) || !Array.isArray(p.capabilities) || !p.policy?.profiles) return undefined;
    // Diagnostic identity scope, never a family-classification feature. Keep the
    // stored registrations intact, but remove every individual admission path
    // from the effective policy for these receivers. No silent fallback.
    const automaticOnly=new Set(p.automaticClients?.automaticOnlyDeviceIds??[]);
    const ambiguousTrialAddresses=new Set(p.capabilities.filter(c=>automaticOnly.has(c.deviceId)&&p.capabilities.filter(v=>normalizedIp(v.remoteIp)===normalizedIp(c.remoteIp)).length!==1).map(c=>normalizedIp(c.remoteIp)));
    policyStamp=stamp;policyValue=automaticOnly.size?{...p,capabilities:p.capabilities.filter(c=>!automaticOnly.has(c.deviceId)||ambiguousTrialAddresses.has(normalizedIp(c.remoteIp))),clientTrials:p.clientTrials?.filter(t=>!automaticOnly.has(t.deviceId)),policy:{...p.policy,observations:p.policy.observations.filter(o=>!automaticOnly.has(o.deviceId))}}:p;return policyValue;})();
    try{return await policyJob;}finally{policyJob=undefined;}
  }
  function clientPolicy(p:ExperimentalJitPolicy|undefined,remote:string){
    if(!p)return;
    const resolved=resolveJitClient(p,remote);
    const auto=automatic.resolve(p,remote);
    const admission=selectClientAdmission(p,remote,auto);
    const isOverride=admission.route==='explicit-override'||admission.route==='individual-first';
    const selection={mode:'active-candidate',remoteIp:remote,identity:resolved.capability?.deviceId??auto.endpoint?.capability.deviceId,family:auto.context?.family,confidence:auto.context?.confidence,
      evidenceId:auto.evidence?.id,evidence:auto.context?.evidence,automaticTarget:auto.profile?.id,actualTarget:admission.policy?.targetProfile,override:isOverride,route:admission.route,reason:admission.reason,
      agreement:isOverride&&auto.profile?resolved.profile!.id===auto.profile.id:undefined,receiverVerification:'Family candidate is inferred; no individual success added'};
    const signature=snapshotHash(JSON.stringify(selection));if(selectionLogs.get(remote)!==signature){selectionLogs.delete(remote);selectionLogs.set(remote,signature);if(selectionLogs.size>128)selectionLogs.delete(selectionLogs.keys().next().value!);trace('CLIENT_AUTO_SELECTION',selection);}
    if(!admission.policy)return;const {policy:chosen,...metadata}=admission;
    const cap=chosen.capabilities.find(c=>normalizedIp(c.remoteIp)===normalizedIp(remote)),trial=mpeg2TrialState(chosen.mpeg2ReceiverTrials,cap,chosen.targetProfile,!!metadata.binding,process.env.PT3_MPEG2_CANDIDATE_AUTO==='1'&&metadata.route==='automatic');
    if((trial.configured||trial.automatic)&&metadata.binding&&chosen.targetProfile==='mpeg2-jp-pcr-split-v1')metadata.binding=snapshotHash(JSON.stringify({base:metadata.binding,mpeg2ReceiverTrial:trial.revision}));
    return {...chosen,_admission:metadata};
  }
  const mpeg2Peers=()=>automatic.peers().flatMap(peer=>peer.endpoints.map(endpoint=>{const selected=clientPolicy(policyValue,peer.remoteIp),cap=selected?.capabilities.find(c=>normalizedIp(c.remoteIp)===normalizedIp(peer.remoteIp));const eligible=peer.fresh&&!!selected?._admission?.binding&&selected?.targetProfile==='mpeg2-jp-pcr-split-v1'&&cap?.deviceId===endpoint.capability.deviceId&&cap.controlUrl===endpoint.capability.controlUrl;return {endpoint,eligible,automaticCandidateEligible:selected?._admission?.route==='automatic',reason:eligible?'current-bound-mpeg2-client':'Current request/endpoint/target not confirmed; open receiver Browse first'};}));
  function avcState(p:ExperimentalJitPolicy,cap:CapabilitySnapshot|undefined){
    const corroborated=automatic.peers().filter(peer=>peer.fresh).flatMap(peer=>peer.endpoints).filter(e=>cap&&e.capability.deviceId===cap.deviceId&&e.capability.controlUrl===cap.controlUrl&&e.capability.sinkHash===cap.sinkHash&&e.capability.implementation?.fingerprint===cap.implementation?.fingerprint);
    const current=cap?.origin==='current-read'?cap:corroborated.length===1?corroborated[0].capability:cap;
    return receiverAvcFrameRate(p.avcFrameRates,current,p.targetProfile,!!p._admission?.binding);
  }
  const avcPeers=()=>automatic.peers().flatMap(peer=>peer.endpoints.map(endpoint=>{const selected=clientPolicy(policyValue,peer.remoteIp),cap=selected?.capabilities.find(c=>normalizedIp(c.remoteIp)===normalizedIp(peer.remoteIp));const eligible=peer.fresh&&!!selected?._admission?.binding&&selected?.targetProfile==='legacy-jp-observed'&&cap?.deviceId===endpoint.capability.deviceId&&cap.controlUrl===endpoint.capability.controlUrl;return {endpoint,eligible,reason:eligible?'Current bound AVC output contract':'Open the receiver list to confirm an unambiguous AVC endpoint; other contracts stay unchanged'};}));
  const avcSettings=createAvcFrameRateSettings(path.join(directory,'jit.json'),avcPeers,deps.capability,()=>activeDeliveries>0||heads.busy||requests.status().occupied>0||preparing.size>0||timingPreparing.size>0||[...sessions.values()].some(s=>s.runtime.status().active||s.runtime.status().executors));
  const mpeg2Settings=createMpeg2TrialSettings(path.join(directory,'jit.json'),mpeg2Peers,deps.capability,()=>preparing.size>0||[...sessions.values()].some(s=>s.runtime?.status().active||s.runtime?.status().executors));
  function resourceBinding(p:ExperimentalJitPolicy,cap:CapabilitySnapshot,entry:ExperimentalEntry,mpeg2:boolean,correction:ReturnType<typeof commonAvcCadence>,dual:ReturnType<typeof selectDualAudio>['plan']){
    const avc=avcState(p,cap);
    const highCandidate=avcHighRateCandidate(entry.lightweightProbe);
    const baseBinding=!mpeg2&&(deps.avc5994Compatibility||avc.configured||avc.enabled&&highCandidate)?snapshotHash(JSON.stringify({
      base:p._admission?.binding,compatibility:deps.avc5994Compatibility?AVC_5994_JIT.revision:avc.revision,
      ...(avc.enabled&&highCandidate?{outputSelection:AVC_5994_JIT.revision}:{})
    })):p._admission?.binding;
    const binding=wmaInputBinding(baseBinding,scopedWmaInputPermission(p.wmaInputPermissions,cap,p.targetProfile,entry.fingerprint,entry.lightweightProbe));
    if(!mpeg2&&cameraTsInput(entry.lightweightProbe)){
      return snapshotHash(JSON.stringify({version:'camera-ts-avc-v1',binding,
        receiver:[cap.deviceId,cap.controlUrl,cap.sinkHash],target:p.targetProfile,source:entry.fingerprint}));
    }
    if(mpeg2&&entry.revisionedCadence){
      return snapshotHash(JSON.stringify({version:'catalog-mpeg2-source-v1',binding,receiver:[cap.deviceId,cap.sinkHash],target:p.targetProfile,source:entry.fingerprint,audio:dual}));
    }
    if(!mpeg2&&entry.revisionedCadence&&cadenceCandidate(entry.lightweightProbe)){
      // Both grids share the same advertised transport and NPT. Bind the source
      // revision and both allowed audio mappings, independent of probe progress.
      const audio=(c?:string)=>selectDualAudio(p.dualAudioPermissions,cap,entry.lightweightProbe,p.targetProfile,false,!!p._admission?.binding,entry.fingerprint,c).plan;
      return snapshotHash(JSON.stringify({version:'catalog-avc-cadence-v1',binding,receiver:[cap.deviceId,cap.sinkHash],target:p.targetProfile,source:entry.fingerprint,audio:[audio(),audio(COMMON_AVC_CFR)]}));
    }
    return dualAudioBinding(receiverCfrBinding(binding,correction),dual);
  }
  function copyResource(entry:ExperimentalEntry,remote:string,p:ExperimentalJitPolicy|undefined):JitResource|undefined {
    const result=audioCopyPlan(entry,p,remote,copyIsolation);
    if(p?.audioCopyTrial?.enabled){const key='copy/'+remote+'/'+entry.objectId,value=result.reason;if(selectionLogs.get(key)!==value){selectionLogs.set(key,value);trace('AUDIO_COPY_ELIGIBILITY',{sourceId:entry.objectId,isolated:!!copyIsolation,reason:value,accepted:!!result.plan});}}
    if(!result.plan)return;const plan=result.plan;
    return {protocolInfo:plan.transport.protocolInfo,durationSeconds:plan.duration,targetProfile:AUDIO_COPY_PROFILE,clientBinding:plan.binding,audioCopy:plan};
  }
  function resource(entry: ExperimentalEntry, remote: string, p: ExperimentalJitPolicy): JitResource | undefined {
    entry={...entry,lightweightProbe:jitPlaybackProbe(entry.lightweightProbe)};
    const copy=copyResource(entry,remote,p);if(copy)return copy;
    const resolved=clientPolicy(p,remote);if(!resolved)return; p=resolved;
    const item = entry.objectId.startsWith('experimental/catalog-item/')?undefined:p.items.find(i => i.objectId === entry.objectId);
    const cap = p.capabilities.find(c => normalizedIp(c.remoteIp) === normalizedIp(remote));
    const profile = p.policy.profiles.find(v => v.id === p.targetProfile);
    if(entry.sourceStale||!cap||snapshotHash(cap.sink)!==cap.sinkHash||!profile)return;
    const mpeg2Trial=mpeg2TrialState(p.mpeg2ReceiverTrials,cap,p.targetProfile,!!p._admission?.binding,process.env.PT3_MPEG2_CANDIDATE_AUTO==='1'&&p._admission?.route==='automatic');
    if(isMpeg2JitTarget(profile))trace('MPEG2_TRIAL_SELECTION',{sourceId:entry.objectId,deviceId:cap.deviceId,...mpeg2Trial,legacyGlobalFlagIgnored:p.mpeg2InputTrial===true});
    const inputIssue=movInputIssue(entry.filename,entry.lightweightProbe,isMpeg2JitTarget(profile)?undefined:hdrNormalizationPlan(entry.lightweightProbe));if(inputIssue){trace('CATALOG_INPUT_UNSUPPORTED',{sourceId:entry.objectId,reason:inputIssue});return;}
    if(isMpeg2JitTarget(profile)){const input=mpeg2InputEligibility(entry.lightweightProbe);if(mpeg2UnprocessableInput(entry.lightweightProbe)||(mpeg2Trial.wmaProInput||mpeg2Trial.dualAudio)&&!input.eligible){trace('MPEG2_INPUT_REJECTED',{sourceId:entry.objectId,reason:input.reason});return;}}
    if(scopedWmaInputPermission(p.wmaInputPermissions,cap,p.targetProfile,entry.fingerprint,entry.lightweightProbe)&&!p._admission?.binding)return;
    const trial=matchingJitTrial(p.clientTrials,cap,profile);
    if(item&&!trial&&(hdrHost?.ready===false||hdrHost?.hlgOnly)&&hdrHostRejects(hdrHost,hdrNormalizationPlan(entry.lightweightProbe)))return;
    const admitted=(!item||trial)?catalogJitCandidate(entry,p,cap,undefined,hdrHost):undefined;
    if(trial&&!admitted){if(isMpeg2JitTarget(profile))trace('MPEG2_RESOURCE_REJECTED',{sourceId:entry.objectId,trial:mpeg2Trial,wmaPro:automaticWmaProInput(entry.lightweightProbe,cap,p.targetProfile,p.automaticClients?.wmaInputs,p.wmaInputPermissions,entry.fingerprint,mpeg2Trial.wmaProInput),sourceTechnical:mpeg2InputEligibility(entry.lightweightProbe),reason:'source-technical-or-input-policy-gate'});return;}
    if(item?(!matchingFingerprint(item.sourceFingerprint,entry.fingerprint)||!Number.isFinite(item.durationSeconds)||item.durationSeconds<=0):!admitted)return;
    const v = profile.video.value, t = profile.transport.value;
    if (!isMpeg2JitTarget(profile)&&(v.codec !== 'h264' || v.profile !== 'Main' || v.level !== 40 || v.codedWidth !== 1920 || v.codedHeight !== 1088 || v.bitDepth !== 8 || v.chroma !== '420' || v.scan !== 'progressive' ||
      v.maxDpbFrames < 1 || v.maxBitrate < 10e6 || v.maxCpbBits < 10e6 || t.framing !== 'jp-content-packet' || t.seek !== 'time' || t.profileName !== 'AVC_TS_JP_AAC_T')) return;
    if (!trial&&!parseSinkProtocolInfo(cap.sink).some(s=>s.protocol==='http-get'&&s.mime===profile.transport.value.mime&&s.profileName===profile.transport.value.profileName)) return;
    if (!trial&&!p.policy.observations.some(o => o.deviceId === cap.deviceId && o.sinkHash === cap.sinkHash && o.observation.profileId === p.targetProfile && o.observation.outcome === 'success' && o.observation.framing === 'jp-content-packet')) return;
    const avc=!isMpeg2JitTarget(profile);
    const baseCorrection=commonAvcCadence(entry.lightweightProbe,avc);
    const resourceDual=selectDualAudio(p.dualAudioPermissions,cap,entry.lightweightProbe,p.targetProfile,!avc,!!p._admission?.binding,entry.fingerprint,baseCorrection,mpeg2Trial.dualAudio);
    const correction=baseCorrection??commonAvcCadence(entry.lightweightProbe,avc,!resourceDual.plan&&avcState(p,cap).enabled);
    if(isMpeg2JitTarget(profile)&&mpeg2ColorPlan(entry.lightweightProbe)&&
      entry.lightweightProbe.streams.filter((s:any)=>s.codec_type==='audio').length===2&&!resourceDual.plan){
      trace('MPEG2_INPUT_REJECTED',{sourceId:entry.objectId,reason:'normalized-source-requires-both-audio-tracks',audioReason:resourceDual.reason});return;
    }
    if(isMpeg2JitTarget(profile))trace('MPEG2_RESOURCE_AUDIO_SELECTION',{sourceId:entry.objectId,reason:resourceDual.reason,plan:resourceDual.plan,trial:mpeg2Trial});
    return { protocolInfo: isMpeg2JitTarget(profile)?MPEG2_JIT_PROTOCOL:JIT_PROTOCOL, durationSeconds: item?.durationSeconds??admitted!.duration, targetProfile: p.targetProfile,clientBinding:resourceBinding(p,cap,entry,isMpeg2JitTarget(profile),correction,resourceDual.plan) };
  }
  return {
    receive,
    async observeClient(req:IncomingMessage,xml='',forBrowse=false){
      const p=await policy();await automatic.observe(await this.client(req),req.headers,xml,p?.automaticClients?.enabled&&p.automaticClients.version===AUTOMATIC_CLIENT_VERSION,forBrowse);
    },
    automaticIdle:()=>automatic.idle(),
    async avcFrameRateStatus(){await policy();return avcSettings.inspect();},
    async configureAvcFrameRate(input:unknown){assert.ok(!outputChanging,'Output configuration already in progress');outputChanging=true;try{await policy();const result=await avcSettings.configure(input);await policy();trace('AVC_FRAME_RATE_SETTING',{result});return result;}finally{outputChanging=false;}},
    async mpeg2TrialStatus(){await policy();return mpeg2Settings.inspect();},
    async configureMpeg2Trial(input:unknown){await policy();const result=await mpeg2Settings.configure(input);await policy();trace('MPEG2_TRIAL_SETTING',{result});return result;},
    clientDiagnostics:()=>({clients:automatic.peers().flatMap(peer=>peer.endpoints.map(e=>({
      deviceId:e.capability.deviceId,remoteIp:peer.remoteIp,description:e.description,
      family:e.capability.implementation?.family,fresh:peer.fresh
    })))}),
    automaticStatus:()=>({...automatic.status(),revision:(automatic.status().revision+policyRevision)>>>0}),
    async revision(){await policy();return (automatic.status().revision+policyRevision)>>>0;},
    closeAutomatic:async()=>{await copyRuntime.stop();await automatic.close();},
    async client(req: IncomingMessage) {
      const remote = normalizedIp(req.socket.remoteAddress || '');
      if (!['127.0.0.1', '::1'].includes(remote)) return remote;
      // Verification authenticates stored identity, not the diagnostic admission
      // view. Automatic-only masking must not change this PC-only request MAC.
      const p = await readShadowJson<ExperimentalJitPolicy>(path.join(directory,'jit.json')).catch(()=>undefined);
      // Explicit PC verification only. LAN clients cannot impersonate a DMP.
      if(p&&req.headers['x-pt3-jit-verify']===snapshotHash(JSON.stringify(p))){
        const candidates=p.capabilities.filter(c=>!req.headers['x-pt3-jit-device']||c.deviceId===req.headers['x-pt3-jit-device']);
        if(candidates.length===1)return candidates[0].remoteIp;
      }
      return remote;
    },
    async decorate(entry: ExperimentalEntry, remote: string): Promise<ExperimentalEntry> {
      const raw=await policy(),copy=copyResource(entry,remote,raw);if(copy)return {...entry,jit:copy};
      const p = clientPolicy(raw,remote);
      const cap=p?.capabilities.find(c=>normalizedIp(c.remoteIp)===normalizedIp(remote));
      if(p?.catalogMetadataResources&&cap&&p.items.some(i=>i.objectId===entry.objectId)&&entry.lightweightProbe){
        const generic=catalogJitCandidate(entry,p,cap);
        trace('CATALOG_OVERLAY_SHADOW',{sourceId:entry.objectId,genericAccepted:!!generic,strategy:generic?.execution.strategy,targetProfile:p.targetProfile,transforms:generic?.execution.transforms,actualPath:'existing overlay remains unchanged'});
      }
      const jit=p?resource(entry,remote,p):undefined;
      if(p?.targetProfile==='mpeg2-jp-pcr-split-v1')trace('MPEG2_ELIGIBILITY',{sourceId:entry.objectId,stage:'browse',...mpeg2InputDiagnostics(entry.lightweightProbe,!!jit)});
      return { ...entry, jit };
    },
    async genericView(){return !!(await policy())?.catalogGenericView;},
    async protocolInfos(remote: string, entries: ExperimentalEntry[]) {
      const raw=await policy(),copyProtocols=entries.some(e=>copyResource(e,remote,raw))?[AUDIO_COPY_PROTOCOL]:[];
      const p = clientPolicy(raw,remote),cap=p?.capabilities.find(c=>normalizedIp(c.remoteIp)===normalizedIp(remote));
      const target=p?.policy.profiles.find(v=>v.id===p.targetProfile);
      const trial=cap&&target?matchingJitTrial(p?.clientTrials,cap,target):undefined;
      const generic=p?.catalogMetadataResources&&cap&&snapshotHash(cap.sink)===cap.sinkHash&&(target?.transport.value.profileName==='AVC_TS_JP_AAC_T'||!!target&&isMpeg2JitTarget(target))&&target.transport.value.framing==='jp-content-packet'&&
        (trial||parseSinkProtocolInfo(cap.sink).some(s=>s.protocol==='http-get'&&s.profileName===target.transport.value.profileName&&s.mime===target.transport.value.mime)&&
        p.policy.observations.some(o=>o.deviceId===cap.deviceId&&o.sinkHash===cap.sinkHash&&o.observation.profileId===p.targetProfile&&o.observation.outcome==='success'&&o.observation.framing==='jp-content-packet'));
      return [...new Set([...copyProtocols,...(p && (generic||entries.some(e => !copyResource(e,remote,p)&&resource(e, remote, p))) ? [target&&isMpeg2JitTarget(target)?MPEG2_JIT_PROTOCOL:JIT_PROTOCOL] : [])])];
    },
    status() { return [...[...sessions.entries()].map(([client, s]) => ({ client, ...s.runtime.status() })),...copyRuntime.status()]; },
    busy:()=>requests.status().occupied>0,
    async deliver(req: IncomingMessage, res: ServerResponse, entry: ExperimentalEntry, observe?: (signal?:AbortSignal,refineMpeg2?:boolean,refineFields?:boolean)=>Promise<DisplayCadenceEvidence|undefined>) {
      if(outputChanging){res.writeHead(409,{'Content-Length':0,'Retry-After':'1'}).end();return;}
      const {began,generation,requestId}=receive(req), remote = await this.client(req), sessionId = `${remote}/${entry.objectId}`;
      if(outputChanging){res.writeHead(409,{'Content-Length':0,'Retry-After':'1'}).end();return;}
      let lease:JitRequestLease|undefined;
      const head=req.method==='HEAD'?heads.acquire(res):undefined;if(req.method==='HEAD'&&!head)return;
      activeDeliveries++;
      const preparationSignal=()=>lease?.signal??head?.signal;
      const stage = (name: string, detail: unknown = {}) => trace('EXPERIMENTAL_JIT_STAGE', { sourceId: entry.objectId,client:remote,requestId,generation, stage: name, secondsSinceGet: (performance.now() - began) / 1000, detail });
      stage('GET_RECEIVED', { method: req.method, headers: req.headers });
      try {
        const copyPolicy=await policy(),copy=copyResource(entry,remote,copyPolicy);
        if(copy?.audioCopy){
          assert(![19090,19190,19143].includes(req.socket.localPort??0),'Copy experiment cannot use protected ports');
          const binding=new URL(req.url??'/', 'http://localhost').searchParams.get('clientBinding');
          if(binding!==copy.clientBinding){res.writeHead(409).end();return;}
          const request=audioCopyRequest(req.method,req.headers,copy.audioCopy);
          if(request.status){trace('AUDIO_COPY_REQUEST_REJECTED',{requestId,...request});res.writeHead(request.status,{'Content-Length':0}).end();return;}
          if(req.method==='GET'){lease=requests.begin(remote,generation,requestId,res,copyPolicy?.maxConcurrentSessions??2);if(!lease)return;await lease.ready();}
          const inspected=await deps.inspect(directory,entry.fingerprint,preparationSignal());
          const actual=copyResource({...entry,lightweightProbe:inspected.probe},remote,copyPolicy);
          assert(actual?.clientBinding===copy.clientBinding,'Copy source facts differ from advertised plan');
          if(req.method==='GET')for(const [id,old]of sessions)if(id.startsWith(remote+'/')){await old.runtime.stop();sessions.delete(id);}
          stage('AUDIO_COPY_SELECTION',{strategy:'audio-transcode',plan:copy.audioCopy,receiverVerified:false,fallback:'Existing 1080 full-transcode remains an independent candidate; never switch this URL'});
          await copyRuntime.deliver(req,res,copy.audioCopy,remote,requestId,preparationSignal());return;
        }
        await this.observeClient(req);
        const cached=await policy(),resolution=cached?resolveJitClient(cached,remote):undefined;
        if(!resolution?.profile||cached?.automaticClients?.priority==='automatic-first')await automatic.refresh(remote);
        stage('CLIENT_RESOLUTION',{remoteIp:remote,deviceId:resolution?.capability?.deviceId,sinkHash:resolution?.capability?.sinkHash,targetProfile:resolution?.profile?.id,reason:resolution?.reason??'JIT policy unavailable',unknowns:resolution?.unknowns});
        const p = clientPolicy(cached,remote);
        const rejectUnavailableHdr=()=>{
          stage('HDR_HOST_REJECTED',{reason:HDR_HOST_UNAVAILABLE});
          res.writeHead(503,{'Content-Length':0,'Cache-Control':'no-store'}).end();
        };
        if(p&&(hdrHost?.ready===false||hdrHost?.hlgOnly)&&hdrHostRejects(hdrHost,hdrNormalizationPlan(entry.lightweightProbe))){rejectUnavailableHdr();return;}
        assert.ok(p && resource(entry, remote, p), 'No opted-in JIT target for this client/source');
        const auto=automatic.resolve(cached!,remote),advertised=resource(entry,remote,p)!;
        stage('CLIENT_FAMILY_SELECTION',{...auto,route:p._admission?.route,reason:p._admission?.reason,override:p._admission?.route==='explicit-override'||p._admission?.route==='individual-first',actualTarget:p.targetProfile,agreement:resolution?.profile&&auto.profile?resolution.profile.id===auto.profile.id:undefined,receiverVerification:'family candidate is not individual success'});
        const bindingParameter=new URL(req.url??'/', 'http://localhost').searchParams.get('clientBinding');
        assert.equal(bindingParameter??undefined,advertised.clientBinding,'Missing, stale or different-client Browse binding');
        const current = await fs.stat(entry.fingerprint.path);
        assert.ok(current.isFile() && matchingFingerprint(entry.fingerprint, { path: entry.fingerprint.path, size: current.size, mtimeMs: current.mtimeMs }), 'Source fingerprint changed');
        if (req.headers.range) { res.writeHead(400); res.end('Byte Range unsupported; use TimeSeekRange'); return; }
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
        if(req.headers['timeseekrange.dlna.org']){try{parseTimeSeek(String(req.headers['timeseekrange.dlna.org']),resource(entry,remote,p)!.durationSeconds);}catch(e){const status=timeSeekErrorStatus(e);trace('EXPERIMENTAL_JIT_SEEK_REJECTED',{status,reason:String(e)});res.writeHead(status,{'Content-Length':0,'Cache-Control':'no-store'});res.end();return;}}
        const origin=req.method==='GET'&&req.headers['timeseekrange.dlna.org']===undefined&&req.headers.range===undefined;
        // Only defer replacing a disconnected encoder while revalidating
        // the same origin request. All capability / source checks still run.
        const retry=origin&&sessions.has(sessionId)?candidates.get(remote):undefined;
        let deferredLimit:1|2|undefined;
        if(req.method==='GET'){
          const cap=p.capabilities.find(c=>normalizedIp(c.remoteIp)===remote);
          const highCandidate=avcState(p,cap).enabled&&avcHighRateCandidate(entry.lightweightProbe);
          const limit=deps.avc5994Compatibility||highCandidate?1:p.maxConcurrentSessions??2;
          assert.ok(limit===1||limit===2,'JIT maxConcurrentSessions must be 1 or 2');
          if(retry?.waiting)deferredLimit=limit;
          else {
            lease=requests.begin(remote,generation,requestId,res,limit);if(!lease)return;
            await lease.ready();
          }
        }
        const check=()=>{lease?.check();head?.check();};
        const target=p.policy.profiles.find(v=>v.id===p.targetProfile)!;
        const mpeg2Target=isMpeg2JitTarget(target);
        const temporalPolicy=mpeg2TemporalFieldsPolicy(p.mpeg2TemporalFields);
        const productFields=mpeg2Target&&entry.revisionedCadence===true&&temporalPolicy.enabled;
        const loopbackTrial=mpeg2Target&&temporalPolicy.enabled&&overrides.mpeg2AutoFieldTrial===true&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress??'');
        const autoFields=productFields||loopbackTrial;
        if(mpeg2Target)stage('MPEG2_TEMPORAL_POLICY',{...temporalPolicy,revisionedCadence:entry.revisionedCadence===true,autoFields});
        let fieldTrial=false;
        const advertisedRequiresLow=mpeg2Target&&mpeg2InputEligibility(entry.lightweightProbe).requiresLowCadence===true;
        let displayCadence=entry.lightweightProbe?.displayCadence;
        if(observe){
          try { displayCadence=await observe(preparationSignal(),advertisedRequiresLow,autoFields); }
          catch(error){
            check();
            const temporary=error instanceof Error&&(error.name==='TimeoutError'||/^Cadence observation (busy|retry pending|cooling down)$/.test(error.message));
            if(!mpeg2Target||advertisedRequiresLow||!temporary)throw error;
            stage('MPEG2_INPUT_CADENCE_DEFERRED',{reason:String(error)});
          }
        }
        check();
        const rawInspection = await deps.inspect(directory, entry.fingerprint,preparationSignal());check();const inspected={...rawInspection,probe:jitPlaybackProbe(rawInspection.probe)};
        const playbackProbe={...inspected.probe,displayCadence};
        if(mpeg2Target){
          const cadence=resolvedDisplayCadence(playbackProbe);
          const input=mpeg2InputEligibility(playbackProbe);
          const requiresLow=advertisedRequiresLow||input.requiresLowCadence===true;
          stage('MPEG2_INPUT_CADENCE',{cadence,observation:displayCadence,requiresLow,output:'30000/1001 interlaced MPEG-2',
            eligibility:mpeg2InputDiagnostics(playbackProbe,true,requiresLow?{...input,requiresLowCadence:true}:input)});
          const fields=mpeg2FieldSelection(playbackProbe,autoFields,input);
          fieldTrial=fields.mode==='B';
          if(autoFields)stage('MPEG2_FIELD_SELECTION',{...fields,requiresLow,policy:productFields?MPEG2_TEMPORAL_FIELDS_POLICY:'loopback-trial',scope:'opening observation only; fixed output contract, source clock audited through Seek and EOF'});
          if(requiresLow&&(!input.eligible||!fieldTrial&&!mpeg2CadenceReady(playbackProbe))){
            res.writeHead(displayCadence?.failure?503:422,{'Content-Length':0,'Cache-Control':'no-store'});
            res.end();
            return;
          }
        }
        const hdr=mpeg2Target?undefined:hdrNormalizationPlan(playbackProbe);
        if(hdrHostRejects(hdrHost,hdr)){rejectUnavailableHdr();return;}
        const actualInputIssue=movInputIssue(entry.filename,playbackProbe,hdr);
        if(actualInputIssue){stage('INPUT_FACTS_REJECTED',{reason:actualInputIssue});res.writeHead(422,{'Content-Length':0});res.end();return;}
        const geometry=movGeometryPlan(entry.filename,playbackProbe,hdr);if((geometry||hdr)&&(mpeg2Target||!commonAvcCadence(playbackProbe,true))){stage('INPUT_FACTS_REJECTED',{reason:'mov-oriented-cadence-or-output-unverified',cadence:resolvedDisplayCadence(playbackProbe)});res.writeHead(displayCadence?.failure?503:422,{'Content-Length':0});res.end();return;}
        stage('SOURCE_METADATA', { cacheHit: inspected.cacheHit }); stage('CACHE_LOOKUP', { metadata: inspected.cacheHit, cadence: 'incremental at start; fingerprint/policy checkpoint cache on seek' });
        const duration=advertised.durationSeconds;
        const originalDuration=Number(playbackProbe.format.duration);
        const editEnd=jitPresentationDuration(playbackProbe,!mpeg2Target);
        assert.ok(Math.abs(originalDuration-duration)<.001||Math.abs(editEnd-duration)<.001,'Duration differs from catalog metadata');
        const presentationEnd=duration===editEnd&&editEnd>originalDuration?editEnd:undefined;
        const devices = await deps.devices();check();
        const registered = devices.filter(d => normalizedIp(d.remoteIp) === remote);
        if(!registered.length&&advertised.clientBinding&&auto.endpoint)registered.push(auto.endpoint.device);
        assert.equal(registered.length,1,'Ambiguous or unregistered DMP');
        const device=registered[0],selected=resolveJitClient(p,remote);assert.ok(selected.capability&&selected.profile,'No unique client target');
        assert.ok(!device.deviceId||device.deviceId===selected.capability.deviceId,'Registered UDN differs from Browse identity');
        const cap = await deps.capability(device, preparationSignal()?AbortSignal.any([preparationSignal()!,AbortSignal.timeout(10000)]):AbortSignal.timeout(10000));check();
        assert.ok(cap.deviceId===selected.capability.deviceId&&cap.sinkHash===selected.capability.sinkHash&&cap.sinkHash===snapshotHash(cap.sink)&&normalizedIp(cap.remoteIp)===remote&&new URL(cap.controlUrl).href===new URL(selected.capability.controlUrl).href, 'Current capability differs from advertised client binding');
        const advertisedTrial=matchingJitTrial(p.clientTrials,selected.capability,selected.profile);
        assert.ok(!advertisedTrial||matchingJitTrial(p.clientTrials,cap,selected.profile),'Current implementation differs from fingerprint-bound trial');
        stage('CLIENT_TARGET_CONFIRMED',{deviceId:cap.deviceId,remoteIp:remote,sinkHash:cap.sinkHash,acquiredAt:cap.acquiredAt,targetProfile:selected.profile.id,reason:selected.reason,compatibilityAxes:cap.compatibilityAxes,unknowns:selected.unknowns});
        if(matchingJitTrial(p.clientTrials,cap,p.policy.profiles.find(v=>v.id===p.targetProfile)!)||entry.objectId.startsWith('experimental/catalog-item/')||!p.items.some(i=>i.objectId===entry.objectId)){
          const actual=catalogJitCandidate({...entry,lightweightProbe:inspected.probe},p,cap);
          assert.ok(actual&&JSON.stringify(actual.execution.transport)===JSON.stringify(p.policy.profiles.find(v=>v.id===p.targetProfile)!.transport.value), 'Advertised target cannot execute');
          stage('CATALOG_DECISION_CONFIRMED',{strategy:actual.execution.strategy,transforms:actual.execution.transforms,targetProfile:p.targetProfile,verification:actual.verification});
        }
        const authorization=avcState(p,cap);
        if(observeCameraFields&&authorization.enabled&&!mpeg2Target&&cameraTsInput(playbackProbe)){
          playbackProbe.cameraFieldObservation=await observeCameraFields(entry.fingerprint,preparationSignal());
          check();
          stage('AVCHD_FIELD_OBSERVATION',playbackProbe.cameraFieldObservation);
        }
        const avc=!isMpeg2JitTarget(selected.profile);
        const baseCorrection=commonAvcCadence(playbackProbe,avc);
        const dual=selectDualAudio(p.dualAudioPermissions,cap,inspected.probe,p.targetProfile,!avc,!!p._admission?.binding,entry.fingerprint,baseCorrection,mpeg2TrialState(p.mpeg2ReceiverTrials,cap,p.targetProfile,!!p._admission?.binding,process.env.PT3_MPEG2_CANDIDATE_AUTO==='1'&&p._admission?.route==='automatic').dualAudio);
        if(!dual.plan&&authorization.enabled&&avcHighRateEligible(playbackProbe))assert.equal(cap.implementation?.fingerprint,selected.capability.implementation?.fingerprint,'Current AVC endpoint differs from the Browse binding');
        // An existing two-track output keeps its own cadence contract.
        const receiverCfr=baseCorrection??commonAvcCadence(playbackProbe,avc,!dual.plan&&authorization.enabled);
        assert.equal(resourceBinding(p,cap,{...entry,lightweightProbe:playbackProbe},isMpeg2JitTarget(selected.profile),receiverCfr,dual.plan),advertised.clientBinding,'Receiver audio/CFR admission changed between Browse and GET');
        stage('WMA_INPUT_SELECTION',{scoped:!!scopedWmaInputPermission(p.wmaInputPermissions,cap,p.targetProfile,entry.fingerprint,inspected.probe),automaticInputPolicy:p.automaticClients?.wmaInputs,technicalAdmission:automaticWmaProInput(inspected.probe,cap,p.targetProfile,p.automaticClients?.wmaInputs,p.wmaInputPermissions,entry.fingerprint,mpeg2TrialState(p.mpeg2ReceiverTrials,cap,p.targetProfile,!!p._admission?.binding,process.env.PT3_MPEG2_CANDIDATE_AUTO==='1'&&p._admission?.route==='automatic').wmaProInput),clock:'unchanged existing conversion; input permission does not enable common PCM/index clock'});
        stage('DUAL_AUDIO_SELECTION',{plan:dual.plan,reason:dual.reason,deviceId:cap.deviceId,target:p.targetProfile,otherReceiversUnchanged:true});
        stage('RECEIVER_CFR_TRIAL',{receiverCfr,cadence:resolvedDisplayCadence(playbackProbe),observation:playbackProbe.displayCadence,scope:receiverCfr?'common AVC; source cadence class and streaming PTS':'retained timing'});
        stage('CURRENT_CAPABILITY', { deviceId: cap.deviceId, sinkHash: cap.sinkHash });
        if (res.destroyed) return;
        const timing=p.policy.profiles.find(v=>v.id===p.targetProfile)!.video.value.timing;
        if(req.method==='GET')assert.ok(!timingPreparing.has(remote),'Previous timing preparation not cleaned up');
        if(req.method==='GET')timingPreparing.add(remote);
        const controller=new AbortController(),cancelAnalysis=()=>controller.abort();res.once('close',cancelAnalysis);
        const mpeg2=isMpeg2JitTarget(p.policy.profiles.find(v=>v.id===p.targetProfile)!);const timingMode=mpeg2||receiverCfr?'original':p.timingPolicy??'auto';
        const chosen=await deps.timing(directory,entry.fingerprint,timing,inspected.probe,timingMode,{cacheOnly:false,signal:preparationSignal()?AbortSignal.any([preparationSignal()!,controller.signal]):controller.signal}).finally(()=>{res.off('close',cancelAnalysis);if(req.method==='GET')timingPreparing.delete(remote);});
        check();
        stage('TIMING_POLICY',{...chosen,requestMethod:req.method,selectionFinal:req.method==='GET',requestedMode:timingMode,selectedPolicy:mpeg2?'mpeg2-receiver-cfr-v1':chosen.clock?'quantized-evidence-v1':'original',sourceFingerprint:entry.fingerprint,unknowns:mpeg2?'Separate provisional MPEG-2 CFR target; receiver live JIT/seek unconfirmed':'Inferred reconstruction; unchanged target level and audio clock'});
        if(res.destroyed)return;
        const trial=matchingJitTrial(p.clientTrials,cap,target);
        const highProfile=(authorization.enabled||deps.avc5994Compatibility&&trial)&&avc5994Profile(target,playbackProbe,receiverCfr,dual.plan,chosen.clock);
        stage('AVC_OUTPUT_CONTRACT',{requestMethod:req.method,configured:authorization.configured,reason:authorization.reason,rate:highProfile?'60000/1001':'established-contract',normativeConformance:highProfile?'unconfirmed JP compatibility condition':'existing contract'});
        if (req.method === 'HEAD') {
          const h = req.headers['timeseekrange.dlna.org'];
          const range = h ? parseTimeSeek(String(h), duration) : { start: 0, end: duration };
          let actual = 0;
          if (range.start > 0) {
            const seekTiming=highProfile?highProfile.video.value.timing:timing;
            const minimum = minimumRemovalTicks(seekTiming.constraint).minimumTicks;
            const timeBase=seekTrackTimeBase(playbackProbe);
            const correction=mpeg2||receiverCfr||chosen.clock?0:retainedPtsCorrection(playbackProbe);
            const seek = mpeg2 ? mpeg2Seek(range.start) : cameraTsInput(playbackProbe)
              ? cameraTsSeek(range.start,minimum,highProfile?'60000/1001':'30000/1001') :
              usesBoundedAudioGridSeek(playbackProbe,receiverCfr===COMMON_AVC_CFR)
               ? await boundedGridSeek(entry.fingerprint.path,range.start,duration,minimum,AbortSignal.any([AbortSignal.timeout(8000),...(preparationSignal()?[preparationSignal()!]:[])]),timeBase)
               : await deps.resolveSeek(entry.fingerprint.path, await deps.checkpoints(entry.fingerprint.path, minimum, snapshotHash(JSON.stringify(highProfile?{timing:seekTiming,avcFrameRate:'60000/1001'}:chosen.clock?{timing,clock:chosen.clock}:timing)),undefined,undefined,chosen.clock,preparationSignal(),Math.min(duration,range.start+3),timeBase,correction,presentationEnd), range.start,preparationSignal(),timeBase);
            actual = jitPresentationStart(seek,!mpeg2&&playbackProbe.streams?.every((s:any)=>s.codec_type!=='audio')===true);
          }
          check();res.writeHead(200, { 'Content-Type': 'video/vnd.dlna.mpeg-tts', 'Accept-Ranges': 'none', 'contentFeatures.dlna.org': mpeg2?MPEG2_JIT_FEATURES:JIT_FEATURES, 'transferMode.dlna.org': 'Streaming', 'TimeSeekRange.dlna.org': `npt=${Math.max(0, actual).toFixed(6)}-${(range.end ?? duration).toFixed(6)}/${duration.toFixed(6)}` }); res.end(); return;
        }
        const key = snapshotHash(JSON.stringify({ fingerprint: entry.fingerprint, presentationEnd, policy: p.policy, target: p.targetProfile, avc5994Compatibility:!!deps.avc5994Compatibility, avcOutputRevision:authorization.revision, avcFrameRate:highProfile?'60000/1001':undefined, avcRecipe:highProfile?AVC_5994_JIT.revision:undefined, deviceId:cap.deviceId,controlUrl:cap.controlUrl, receiverCfr,...(playbackProbe.streams?.some((s:any)=>s.audioGapPadding===true)?{audioClock:'source-normalized-audio-v2'}:{}), ...(fieldTrial?{mpeg2FieldMode:productFields?MPEG2_TEMPORAL_FIELDS_POLICY:'loopback-trial'}:{}), dualAudio:dual.plan, clientTrial:trial, sinkHash: cap.sinkHash,...(timingMode!=='original'?{timingChoice:{key:chosen.key,clock:chosen.clock}}:{}) }));
        const identity=snapshotHash(JSON.stringify([sessionId,key,policyRevision,advertised.clientBinding,
          cap.implementation?.fingerprint,cap.playbackProfile,req.headers['user-agent'],req.headers['transfermode.dlna.org']]));
        if(deferredLimit){
          if(retry?.waiting&&identity===retry.identity){
            const fresh=await fs.stat(entry.fingerprint.path);
            assert.ok(fresh.size===current.size&&fresh.mtimeMs===current.mtimeMs,'Source changed during retry');
            if(retry.waiting){
              const done=requests.adopt(remote,retry.generation,generation,res,()=>retry.attach(res));
              if(done){
                stage('OPENING_REUSED',{previousGeneration:retry.generation});
                await done;
                if(res.writableEnded&&presentationEnd===undefined&&editEnd>originalDuration)return editEnd;
                return;
              }
            }
          }
          lease=requests.begin(remote,generation,requestId,res,deferredLimit);if(!lease)return;
          await lease.ready();
        }
        assert.ok(!preparing.has(remote),'Previous runtime preparation not cleaned up');
        preparing.add(remote);
        let runtime: Runtime;
        try {

          for (const [id, old] of sessions) {
            if (id.startsWith(remote + '/') && (id !== sessionId || old.key !== key)) { await old.runtime.stop(); sessions.delete(id); }
            else if (!requests.has(id.slice(0,id.indexOf('/'))) && !old.runtime.status().active && id !== sessionId) sessions.delete(id);
          }
          const existing = sessions.get(sessionId);
          if (existing) runtime = existing.runtime;
          else {
            const sourceConfig:Parameters<typeof createJitServer>[0]={ source: entry.fingerprint.path, reference: '', address: '127.0.0.1', port: 19090, seconds: 150, durationMode:'source', startupSeconds: CATALOG_JIT_STARTUP_SECONDS, timeSeek: true, logDirectory: path.join(directory, 'jit-logs',snapshotHash(sessionId)), audioCacheDirectory:path.join(directory,'jit-logs','audio-end-cache'),...(dual.plan?{dualAudio:dual.plan}:{}),...(receiverCfr?{receiverCfr}:{}),...(chosen.clock?{experimentalClock:chosen.clock,encoderNominalRate:chosen.encoderNominalRate}:{}) };const sourceRuntime:Parameters<typeof createJitServer>[1]={
              ...(fieldTrial?(productFields?{mpeg2TemporalFields:MPEG2_TEMPORAL_FIELDS_POLICY}:{mpeg2FieldTrial:true as const}):{}),
              ...(dual.permission&&dual.plan?{dualAudioPermission:dual.permission}:{}),
              clientTrial:trial,
              ...(advertised.clientBinding?{device,acquireCapability:async(d:RegisteredDmp,signal:AbortSignal)=>{
                const current=await deps.capability(d,signal);
                assert.ok(current.deviceId===cap.deviceId&&current.sinkHash===cap.sinkHash&&current.controlUrl===cap.controlUrl&&current.implementation?.fingerprint===cap.implementation?.fingerprint,'Automatic runtime binding changed');
                assert.deepEqual(current.playbackProfile,cap.playbackProfile,'Receiver playback profile changed');
                assert.equal(clientPolicy(cached!,remote)?._admission?.binding,p._admission?.binding,'Client admission evidence expired or changed');return current;
              }}:{}),
              reference: { sourceFingerprint: entry.fingerprint, policy: p.policy, targetProfile: p.targetProfile, capabilitySnapshot: cap }, probe: playbackProbe, presentationEnd,
              timingAuthorization:chosen.clock?chosen:undefined,
              trace: (category, detail) => {trace(category, { sourceId: entry.objectId, client: remote, detail });if(category==='TIMING_MODEL_ERROR'&&chosen.clock)void rejectJitTiming(directory,chosen,JSON.stringify(detail)).catch(e=>trace('TIMING_CACHE_ERROR',{error:String(e)}));}
            };const chosenInput=avc5994CompatibilityInput(sourceConfig,sourceRuntime,authorization.enabled,authorization.record,authorization.enabled);stage('AVC_OUTPUT_SELECTION',{configured:authorization.configured,reason:authorization.reason,outputRate:chosenInput.config.avcFrameRate??'established-contract',normativeConformance:'unconfirmed for 1080p59.94 compatibility output'});runtime=await deps.createRuntime(chosenInput.config,chosenInput.runtime);
            sessions.set(sessionId, { key, runtime });
          }
        } finally { preparing.delete(remote); }
        if (res.destroyed) return;
        check();
        const original = req.url; req.url = '/jit/media.tts';
        const opening=origin&&lease?new JitOpening(generation,identity):undefined;
        if(opening){
          openings.set(res,opening);candidates.set(remote,opening);
          lease!.onReplace(()=>opening.cancel());
        }
        try { await runtime.handle(req, res, began,requestId); } finally {
          req.url=original;
          if(opening){
            openings.delete(res);opening.cancel();
            if(candidates.get(remote)===opening)candidates.delete(remote);
          }
        }
        // Finish the request using its published endpoint. A fresh Browse can
        // advertise a corroborated edit after a successful full-origin GET.
        if(req.method==='GET'&&!req.headers['timeseekrange.dlna.org']&&res.statusCode===200&&res.writableEnded&&
           presentationEnd===undefined&&editEnd>originalDuration)return editEnd;
      } catch (e) {
        trace(res.destroyed ? 'EXPERIMENTAL_JIT_CANCELLED' : 'EXPERIMENTAL_JIT_ERROR', { sourceId: entry.objectId, error: String(e),...(e instanceof JitSeekUnavailableError?{seekRejection:{code:e.code,requested:e.requested,lastPicture:e.lastPicture}}:{}) });
        if (!res.headersSent && !res.destroyed) { res.writeHead(jitSeekFailureStatus(e,typeof req.headers['timeseekrange.dlna.org']==='string'), { 'Content-Length': 0 }); res.end(); } else res.destroy();
      } finally {lease?.finish();head?.finish();activeDeliveries--;}
    }
  };
}
