import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {snapshotHash,type CapabilitySnapshot} from './playback-shadow.js';
import {readShadowJson,saveShadowJson,type acquireCapability} from './playback-shadow-store.js';
import type {CompatibilityPeer} from './receiver-compatibility.js';
import type {ExperimentalJitPolicy} from './experimental-jit.js';

export interface ReceiverAvcFrameRate {
 version:'receiver-avc-frame-rate-v1';deviceId:string;controlUrl:string;sinkHash:string;implementationFingerprint:string;
 targetProfile:'legacy-jp-observed';mode:'established'|'prefer-5994';configuredAt:string;reference:string;
}
const identity=(c:CapabilitySnapshot)=>({deviceId:c.deviceId,remoteIp:c.remoteIp,controlUrl:c.controlUrl,sinkHash:c.sinkHash,implementation:c.implementation?.fingerprint});
/** The existing bound JP AVC contract selects the grid using input cadence. */
export function receiverAvcFrameRate(records:readonly ReceiverAvcFrameRate[]|undefined,cap:CapabilitySnapshot|undefined,target:string,bound:boolean){
 const related=Array.isArray(records)?records.filter(r=>r?.deviceId===cap?.deviceId):[];
 const base={enabled:false,configured:related.length>0,revision:snapshotHash(JSON.stringify(related)),record:undefined as ReceiverAvcFrameRate|undefined};
 const no=(reason:string)=>({...base,reason});
 if(target!=='legacy-jp-observed')return no('existing-non-avc-contract');
 if(records!==undefined&&!Array.isArray(records))return no('invalid-avc-output-settings');
 if(related.length>1)return no('ambiguous-avc-output-settings');
 const r=related[0];
 if(r&&(r.version!=='receiver-avc-frame-rate-v1'||r.targetProfile!==target||!['established','prefer-5994'].includes(r.mode)||typeof r.reference!=='string'||!r.reference.trim()||!Number.isFinite(Date.parse(r.configuredAt))))return no('invalid-avc-output-record');
 if(r?.mode==='established')return no('established-output-selected');
 if(!bound||!cap||cap.origin!=='current-read'||!cap.implementation?.fingerprint||snapshotHash(cap.sink)!==cap.sinkHash)return no('current-bound-avc-endpoint-required');
 if(!r)return {...base,enabled:true,reason:'bound-avc-input-cadence; normative-conformance-unconfirmed'};
 if(r.controlUrl!==cap.controlUrl||r.sinkHash!==cap.sinkHash||r.implementationFingerprint!==cap.implementation.fingerprint)return no('avc-output-endpoint-changed');
 return {...base,enabled:true,record:r,reason:'operator-selected-5994-compatibility; normative-conformance-unconfirmed'};
}

/** Reuses the existing clients page, current peer binding, jit.json and atomic store. */
export function createAvcFrameRateSettings(file:string,peers:()=>CompatibilityPeer[],acquire:typeof acquireCapability,busy:()=>boolean){
 let tail:Promise<unknown>=Promise.resolve();
 async function inspect(){
  const p=await readShadowJson<ExperimentalJitPolicy>(file),records=p?.avcFrameRates??[];assert.ok(Array.isArray(records),'Invalid AVC output settings');
  const observed=peers(),clients:any[]=[];
  for(const peer of observed){
   const c=peer.endpoint.capability,related=records.filter(r=>r.deviceId===c.deviceId);
   const eligible=peer.eligible&&c.origin==='current-read'&&!!c.implementation?.fingerprint&&observed.filter(v=>v.eligible&&v.endpoint.capability.deviceId===c.deviceId).length===1;
   const state=receiverAvcFrameRate(records,c,'legacy-jp-observed',eligible);
   clients.push({id:snapshotHash(JSON.stringify(identity(c))),revision:snapshotHash(JSON.stringify({identity:identity(c),eligible,related})),deviceId:c.deviceId,remoteIp:c.remoteIp,description:peer.endpoint.description,eligible,configuredMode:related[0]?.mode??'prefer-5994',effectiveMode:state.enabled?'prefer-5994':'established',reason:eligible?state.reason:peer.reason,configured:related.length>0});
  }
  for(const r of records)if(!clients.some(c=>c.deviceId===r.deviceId))clients.push({id:'saved-'+snapshotHash(r.deviceId),revision:snapshotHash(JSON.stringify(records.filter(v=>v.deviceId===r.deviceId))),deviceId:r.deviceId,eligible:false,configured:true,configuredMode:r.mode==='prefer-5994'?'prefer-5994':'established',effectiveMode:'established',reason:'No current bound AVC endpoint; restore established output only'});
  return {version:'receiver-avc-frame-rate-settings-v1',normativeConformance:'unconfirmed',inputScope:'Bound JP AVC and validated progressive high-rate inputs; other routes keep their established contracts',clients};
 }
 async function change(input:any){
  assert.ok(input&&typeof input.id==='string'&&input.id.length<=100&&typeof input.revision==='string'&&['established','prefer-5994'].includes(input.mode),'id/revision/mode required');
  assert.ok(!busy(),'Stop playback and preparation before changing output');
  let state=await inspect(),row=state.clients.find(r=>r.id===input.id);assert.ok(row&&row.revision===input.revision,'Receiver/settings changed; refresh list');
  let c:CapabilitySnapshot|undefined;
  if(input.mode==='established'&&row.eligible){
   const peer=peers().find(p=>p.eligible&&snapshotHash(JSON.stringify(identity(p.endpoint.capability)))===row.id);assert.ok(peer);
   c=await acquire(peer.endpoint.device,AbortSignal.timeout(10000));
   assert.equal(c.origin,'current-read');assert.equal(snapshotHash(c.sink),c.sinkHash);assert.deepEqual(identity(c),identity(peer.endpoint.capability),'Receiver identity changed');
   state=await inspect();row=state.clients.find(r=>r.id===input.id);assert.ok(row?.eligible&&row.revision===input.revision,'Receiver evidence expired or changed');
  }
  const original=await fs.readFile(file,'utf8'),p=JSON.parse(original) as ExperimentalJitPolicy;assert.equal(p.version,'experimental-jit-v1');
  const records=p.avcFrameRates??[];assert.ok(Array.isArray(records));const related=records.filter(r=>r.deviceId===row.deviceId);assert.ok(related.length<=1,'Ambiguous saved records');
  const updated=records.filter(r=>r.deviceId!==row.deviceId);
  if(input.mode==='established'){
   const endpoint=c&&{deviceId:c.deviceId,controlUrl:c.controlUrl,sinkHash:c.sinkHash,implementationFingerprint:c.implementation!.fingerprint};
   const previous=related[0];
   assert.ok(endpoint||previous,'Current bound AVC receiver or a saved setting required');
   updated.push({...(endpoint??previous),version:'receiver-avc-frame-rate-v1',targetProfile:'legacy-jp-observed',mode:'established',configuredAt:new Date().toISOString(),reference:'Browser-selected established output override'});
  }
  assert.ok(!busy(),'Playback began; retry after stop');assert.equal(await fs.readFile(file,'utf8'),original,'Policy changed concurrently; refresh list');
  await saveShadowJson(file,{...p,avcFrameRates:updated});return inspect();
 }
 return {inspect,configure(input:unknown){const job=tail.catch(()=>{}).then(()=>change(input));tail=job;return job;}};
}
