import {jitPlaybackProbe} from './mov-audio-selection.js';
import {jitPresentationDuration} from './mov-presentation-timing.js';
import {HDR_HOST_UNAVAILABLE,hdrNormalizationPlan,type HdrHostCapability} from './hdr-normalization.js';
import {movInputIssue,movGeometryPlan} from './input-facts.js';
import {mpeg2TrialState} from './receiver-mpeg2-trial.js';
import {mpeg2InputEligibility,mpeg2UnprocessableInput} from './mpeg2-input-scope.js';
import {isMpeg2JitTarget} from './mpeg2-jit-target.js';
import {matchingJitTrial,trialProfile} from './jit-client-trial.js';
import {decidePlayback} from './playback-decision.js';
import {sourceFromProbe} from './playback-shadow-store.js';
import {planJitExecution} from './jit-execution-plan.js';
import type {ExperimentalEntry} from './experimental-catalog.js';
import type {ExperimentalJitPolicy} from './experimental-jit.js';
import type {CapabilitySnapshot} from './playback-shadow.js';
import {jitMpegProgramStreamInput,jitSourceCapabilities,jitSourcePixelFormat,LEGACY_VIDEO_DECODERS} from './jit-source-support.js';
import {wmaInputAllowed} from './wma-input-scope.js';
import {scopedWmaInputPermission} from './wma-input-permission.js';
import {automaticWmaProInput} from './automatic-wmapro-input.js';
import {cameraTsInput} from './camera-ts-input.js';

/** Pure metadata admission; cadence is checked by the existing runtime, never guessed from extension. */
export function catalogJitCandidate(entry:ExperimentalEntry,p:ExperimentalJitPolicy,cap:CapabilitySnapshot,reasons?:string[],host?:HdrHostCapability){
 const reject=(reason:string)=>{reasons?.push(reason);return !reasons;};
 try{
  entry={...entry,lightweightProbe:jitPlaybackProbe(entry.lightweightProbe)};
  if(!p.catalogMetadataResources&&reject('catalog-metadata-resources-disabled'))return;
  if(!entry.lightweightProbe){reject('input-metadata-missing');return;}
  if(entry.sourceStale&&reject('source-fingerprint-stale'))return;
  const hdr=hdrNormalizationPlan(entry.lightweightProbe);
  if(hdr&&host?.ready===false&&reject(HDR_HOST_UNAVAILABLE))return;
  const audioClockIssue=entry.lightweightProbe.streams?.find((v:any)=>v.codec_type==='audio')?.aacLcClockIssue;
  if(audioClockIssue&&reject('aac-opening-clock: '+audioClockIssue))return;
  const movIssue=movInputIssue(entry.filename,entry.lightweightProbe,hdr);
  if(movIssue&&reject(movIssue))return;
  const probe=entry.lightweightProbe,duration=Number(probe.format?.duration);
  if((!Number.isFinite(duration)||duration<=0)&&reject('duration-invalid'))return;
  if(probe.streams.filter((s:any)=>s.codec_type==='video').length!==1||probe.streams.find((s:any)=>s.codec_type==='video')?.disposition?.attached_pic){if(reject('primary-video-layout-unsupported'))return;}
  const source=sourceFromProbe(entry.fingerprint.path,entry.fingerprint,probe).characteristics;
  const audio=probe.streams.find((s:any)=>s.codec_type==='audio');
  if(audio?.channels===6&&!['5.1','5.1(side)'].includes(audio.channel_layout)&&reject('six-channel-layout-unverified'))return;
  const legacy=(LEGACY_VIDEO_DECODERS as readonly string[]).includes(source.video.codec);
  const frameSequence=source.video.codec==='hevc'&&source.video.scan===undefined&&probe.inputPictureStructure==='frame-sequence';
  const profile=p.policy.profiles.find(v=>v.id===p.targetProfile);
  if(!profile){reject('target-profile-missing');return;}
  if(hdr&&isMpeg2JitTarget(profile)&&reject('hdr-mpeg2-output-not-connected'))return;
  if(!jitSourcePixelFormat(source.video,hdr,!isMpeg2JitTarget(profile))&&reject('decoded-pixel-format-unsupported'))return;
  if(!['progressive','interlaced'].includes(source.video.scan??'')&&!frameSequence&&!legacy&&reject('picture-scan-unverified'))return;
  if(!legacy&&(!source.video.profile||!Number.isFinite(source.video.level))&&reject('source-profile-level-unverified'))return;
  if((!Number.isSafeInteger(source.video.codedWidth)||!Number.isSafeInteger(source.video.codedHeight)||source.video.codedWidth!<=0||source.video.codedHeight!<=0)&&reject('coded-dimensions-invalid'))return;
  const mpeg2Trial=mpeg2TrialState(p.mpeg2ReceiverTrials,cap,p.targetProfile,!!p._admission?.binding,process.env.PT3_MPEG2_CANDIDATE_AUTO==='1'&&p._admission?.route==='automatic');
  if(isMpeg2JitTarget(profile)&&(mpeg2UnprocessableInput(probe)||(mpeg2Trial.wmaProInput||mpeg2Trial.dualAudio)&&!mpeg2InputEligibility(probe).eligible)&&reject('mpeg2-input-contract'))return;
  const observations=p.policy.observations.filter(o=>o.deviceId===cap.deviceId&&o.sinkHash===cap.sinkHash).map(o=>o.observation);
  const evidence=observations.find(o=>o.profileId===profile.id&&o.outcome==='success'&&o.framing===profile.transport.value.framing)?.evidence;
  const trial=matchingJitTrial(p.clientTrials,cap,profile);
  if(trial?.automaticEvidence&&['avi','asf','ogg'].includes(source.transport.container)&&!p.automaticClients?.legacyInputs&&reject('automatic-legacy-inputs-disabled'))return;
  if(trial?.automaticEvidence?.inputPolicy==='jit-legacy-inputs-v1'&&(source.audio||source.transport.container!=='mp4')&&!wmaInputAllowed(source.audio?.codec??'',Number(audio?.sample_rate),audio?.channels,audio?.channel_layout,p.automaticClients?.wmaInputs,source.video.codec)&&!scopedWmaInputPermission(p.wmaInputPermissions,cap,p.targetProfile,entry.fingerprint,probe)&&!automaticWmaProInput(probe,cap,p.targetProfile,p.automaticClients?.wmaInputs,p.wmaInputPermissions,entry.fingerprint,mpeg2Trial.wmaProInput).eligible&&reject('legacy-wma-source-clock-or-input-scope'))return;
  if(source.transport.container==='mpegts'){
   if((!cameraTsInput(probe)||isMpeg2JitTarget(profile))&&reject('camera-ts-input-contract'))return;
  }else if(trial&&!trial.containers.includes(source.transport.container)&&!(trial.automaticEvidence&&!isMpeg2JitTarget(profile)&&jitMpegProgramStreamInput(source))&&reject('receiver-trial-container-scope'))return;
  if(!evidence&&!trial){reject('output-evidence-unavailable');return;}
  const target=trial?trialProfile(profile,trial):{...profile,video:{...profile.video,evidence:evidence!},audio:{...profile.audio,evidence:evidence!},transport:{...profile.transport,evidence:evidence!}};
  const decision=decidePlayback({source,sinkProtocolInfo:cap.sink,profiles:[target],observations,diagnosticTargets:trial?[{profileId:profile.id,reference:trial.reference}]:undefined,capabilities:jitSourceCapabilities(p.policy.capabilities,probe)});
  const candidate=decision.candidates.find(c=>c.target.id===target.id);if(!candidate){reject(decision.issues.join('; ')||'no-decision-candidate');return;}
  if(candidate.blockers.length){candidate.blockers.forEach(reject);return;}
  const execution=planJitExecution(source,candidate,movIssue?undefined:movGeometryPlan(entry.filename,probe,hdr),hdr);
  if(reasons?.length)return;
  return {duration:jitPresentationDuration(probe,!isMpeg2JitTarget(profile)),execution,decision,verification:trial?'diagnostic-only; client-scoped trial; runtime validation required':'metadata-admitted; runtime validation required'};
 }catch(error){reject(error instanceof Error?error.message:String(error));return;}
}
