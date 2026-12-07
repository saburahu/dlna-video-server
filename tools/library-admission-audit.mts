
import assert from 'node:assert/strict';
import {readFile, realpath, mkdir, stat, readdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {parseArgs} from 'node:util';
import {catalogJitCandidate} from '../src/catalog-jit-candidate.ts';
import {canonicalPathKey, indexedExperimentalEntry} from '../src/media-catalog-index.ts';
import {automaticClientSelection} from '../src/automatic-jit-client.ts';
import {requestFamilyFeatures} from '../src/client-family.ts';
import {inspectJitMetadata} from '../src/experimental-jit.ts';
import {compactCatalogProbe} from '../src/catalog-background.ts';
import {needsCadenceRefresh, observeOpeningCadence} from '../src/display-cadence.ts';
import {avcHighRateEligible, commonAvcCadence} from '../src/compatible-container-cfr.ts';
import {HDR_HOST_UNAVAILABLE,hdrHostCapability,hdrNormalizationPlan,selectHdrAcceleration} from '../src/hdr-normalization.ts';
import {receiverAvcFrameRate} from '../src/receiver-avc-frame-rate.ts';
import {isMpeg2JitTarget} from '../src/mpeg2-jit-target.ts';

const {values}=parseArgs({options:{
 snapshot:{type:'string'}, out:{type:'string'}, receiver:{type:'string'},
 previous:{type:'string'}, 'host-status':{type:'string'}, refresh:{type:'boolean'}, inventory:{type:'boolean'},
 'http-results':{type:'string',multiple:true},
}});
assert(values.snapshot&&values.out&&values.receiver,
 'Usage: node --import tsx tools/library-admission-audit.mts --snapshot COPY --out NEW_DIRECTORY --receiver RECEIVER_JSON [--previous RESULT] [--host-status STATUS_JSON] [--refresh] [--inventory]');
const read=async(file:string)=>JSON.parse(await readFile(file,'utf8'));
const snapshot=await realpath(values.snapshot);
const out=path.resolve(values.out);
const relation=path.relative(snapshot,out);
assert(relation&&relation.startsWith('..'+path.sep),'Output must be outside the detached input snapshot');
await mkdir(out);
const config=path.join(snapshot,'experimental-catalog');
const raw=await read(path.join(config,'jit.json'));
const receiver=await read(values.receiver);
const selected=automaticClientSelection(receiver.endpoints,requestFamilyFeatures(receiver.headers,receiver.browseXml??''),raw);
assert(selected.profile&&selected.trial&&selected.endpoint,'Snapshot does not establish the selected receiver route');
const cap=selected.endpoint.capability;
const avc=!isMpeg2JitTarget(selected.profile);
const hostReport=values['host-status']?await read(values['host-status']):undefined;
const host=hostReport?hdrHostCapability(JSON.stringify(hostReport.hdrRuntime)):undefined;
assert(!values['host-status']||host,'Expected a portable status snapshot with a valid hdrRuntime result');
const high=receiverAvcFrameRate(raw.avcFrameRates,cap,selected.profile.id,true).enabled;
const policy={...raw,targetProfile:selected.profile.id,clientTrials:[selected.trial],capabilities:[cap]};
const roots=(await read(path.join(snapshot,'settings.json'))).folders.map(canonicalPathKey);
const rootsSet=new Set(roots);
const db=new DatabaseSync(path.join(config,'media-index.sqlite'),{readOnly:true});
const rows=[];
const known=new Set<string>();
const groups=new Map<string,{count:number;path:string;withAudio:boolean;cache:{size:number;mtimeMs:number;metadata:any}}>();
const identity=(file:string)=>canonicalPathKey(file);
const rootOf=(file:string)=>roots.find((root:string)=>file.startsWith(root+path.sep));

try{
 for(const r of db.prepare("SELECT * FROM media WHERE availability='available' AND container!='webp' ORDER BY id").iterate()){
  if(!rootsSet.has(r.root))continue;
  const file=String(r.source_path);
  known.add(identity(file));
  const indexed=r.metadata?JSON.parse(String(r.metadata)):undefined;
  const fingerprint={path:file,size:Number(r.size),mtimeMs:Number(r.mtime)};
  const entry=(metadata:any)=>indexedExperimentalEntry({
   objectId:String(r.id),filename:String(r.filename),container:r.container as any,availability:'available',
   ...fingerprint,analysisKey:String(r.analysis_key),indexedAt:String(r.indexed_at),updatedAt:String(r.updated_at),metadata,
  });
  let probe=indexed;
  let reasons:string[]=[];
  const cached=catalogJitCandidate(entry(indexed),policy,cap,reasons);
  let candidate=cached;
  let effectiveProbeStatus=String(r.probe_status);
  let refreshError;
  const unavailableCadence=probe&&hdrNormalizationPlan(probe)&&!commonAvcCadence(probe,true,true);
  if(values.refresh&&(!candidate||effectiveProbeStatus!=='ready'||unavailableCadence)){
   try{
    const current=await stat(file);
    assert(current.isFile()&&current.size===fingerprint.size&&current.mtimeMs===fingerprint.mtimeMs,'Snapshot fingerprint no longer matches');
    const inspected=(await inspectJitMetadata(out,fingerprint,AbortSignal.timeout(30000))).probe;
    const cadence=needsCadenceRefresh(inspected)?await observeOpeningCadence(file,AbortSignal.timeout(20000)):indexed?.displayCadence;
    probe=compactCatalogProbe({...inspected,displayCadence:cadence});
    effectiveProbeStatus='ready';
    reasons=[];
    candidate=catalogJitCandidate(entry(probe),policy,cap,reasons);
   }catch(error){
    effectiveProbeStatus='failed';
    refreshError=String(error);
   }
  }
  const hdr=hdrNormalizationPlan(probe);
  const fixed=commonAvcCadence(probe,avc,high);
  const cadenceBlocked=!!candidate&&!!hdr&&!fixed&&probe?.displayCadence?.version===1&&!probe.displayCadence.failure;
  if(cadenceBlocked)reasons.push('runtime-hdr-cadence-unavailable');
  const hostBlocked=!!candidate&&!!hdr&&host?.ready===false;
  if(hostBlocked)reasons.push(HDR_HOST_UNAVAILABLE);
  const outputRate=fixed&&high&&avcHighRateEligible(probe)?'60000/1001':undefined;
  const route=candidate&&!cadenceBlocked&&!hostBlocked?(!avc?'MPEG-2 JIT':
    (hdr?(hdr.input.transfer==='smpte2084'?'PQ/':'HLG/'):'')+(outputRate?'AVC 59.94p':fixed?'AVC 29.97p':'AVC retained PTS')):'blocked';
  const v=probe?.streams?.find((s:any)=>s.codec_type==='video');
  const hdrExecution=hdr&&route!=='blocked'&&avc?(selectHdrAcceleration(host,hdr,outputRate)??'vulkan-two-process-compatibility'):undefined;
  const a=probe?.streams?.filter((s:any)=>s.codec_type==='audio')??[];
  const classification=JSON.stringify([route,r.container,v?.codec_name,v?.profile,v?.pix_fmt,v?.field_order,v?.color_transfer,v?.color_range,
   v?.color_space,v?.side_data_list?.some((s:any)=>s.side_data_type==='Display Matrix')??false,a.map((s:any)=>[s.codec_name,s.channels,s.sample_rate,s.audioGapPadding??false])]);
  const group=groups.get(classification);
  if(group)group.count++;
  else if(route!=='blocked')groups.set(classification,{count:1,path:file,withAudio:a.length>0,cache:{size:fingerprint.size,mtimeMs:fingerprint.mtimeMs,metadata:probe}});
  rows.push({id:String(r.id),path:file,root:r.root,size:fingerprint.size,mtimeMs:fingerprint.mtimeMs,classification,route,cachedCandidate:!!cached,
    snapshotProbeStatus:r.probe_status,effectiveProbeStatus,inputCandidate:!!candidate,needsHdr:!!hdr,hdrExecution,hostBlocked,reasons,refreshError,probeError:r.probe_error??undefined});
 }

 for(const r of await read(path.join(snapshot,'programs.json'))){
  const file=identity(r.filePath),root=rootOf(file);
  if(!root||known.has(file))continue;
  known.add(file);
  rows.push({id:r.id,path:r.filePath,root,route:r.published?'recording/native':'blocked',reasons:r.published?[]:['recording-catalog-unpublished']});
 }
}finally{db.close();}

const inventory={failedPaths:[] as string[],linksSkipped:0};
if(values.inventory){
 const extensions=/\.(?:avi|asf|mp4|m4v|mov|3gp|3g2|mkv|wmv|webm|mpg|mpeg|ts|m2ts|mts|m2t|vob|ogv|ogg|flv|dv|rmvb|rm|f4v|mxf|mp2|mpe|nut|wtv)$/i;
 const seen=new Set<string>();
 for(const root of roots){
  const pending=[root];
  while(pending.length){
   const folder=pending.pop()!;
   let entries;
   try{entries=await readdir(folder,{withFileTypes:true});}catch{inventory.failedPaths.push(folder);continue;}
   for(const entry of entries){
    const file=path.join(folder,entry.name);
    if(entry.isSymbolicLink()){inventory.linksSkipped++;continue;}
    if(entry.isDirectory()){pending.push(file);continue;}
    if(!entry.isFile()||!extensions.test(entry.name))continue;
    const key=identity(file);
    if(seen.has(key))continue;
    seen.add(key);
    if(!known.has(key))rows.push({path:file,root,route:'blocked',reasons:['not-indexed']});
   }
  }
 }
 for(const row of rows)if(!seen.has(identity(row.path)))row.reasons.push('index-path-not-seen-in-inventory');
}
const previous=values.previous?new Map<string,any>((await read(values.previous)).rows.map((r:any)=>[identity(r.path),r])):undefined;
const delta=rows.flatMap(r=>{
 const prior=previous?.get(identity(r.path));
 previous?.delete(identity(r.path));
 if(!prior||prior.route===r.route&&JSON.stringify(prior.reasons)===JSON.stringify(r.reasons))return [];
 return [{path:r.path,before:prior.route,after:r.route,reasons:r.reasons}];
});
const regressions=delta.filter(r=>r.before!=='blocked'&&r.after==='blocked');
const attempts=new Map<string,{passed:boolean;openPass:boolean;errors:string[]}>();
for(const file of values['http-results']??[]){
 for(const trial of await read(file)){
  if(trial.seek!==undefined)continue;
  const key=identity(trial.path);
  const status=attempts.get(key)??{passed:false,openPass:false,errors:[]};
  if(trial.passed===true){
   status.passed=true;
   if(!trial.cache)status.openPass=true;
  }else status.errors.push(...(trial.reasons?.length?trial.reasons:[trial.error??'HTTP verification failed']));
  attempts.set(key,status);
 }
}
const observed=rows.map(row=>({...row,runtime:attempts.get(identity(row.path))}));
const result={axes:{outputProfile:selected.profile.id,automaticEvidence:selected.evidence?.id,highRateEnabled:high,hdrHost:host?.ready===undefined?'unverified':host.ready?'ready':'unavailable'},hostBlocked:rows.filter(r=>r.hostBlocked).length,total:rows.length,candidates:rows.filter(r=>r.route!=='blocked').length,regressions,delta,inventory,rows:observed,
 runtimeFailures:observed.filter(row=>row.runtime&&!row.runtime.passed),
 missingFromSnapshot:previous?[...previous.values()].map(r=>r.path):[],
 representativeGroups:[...groups].map(([classification,v])=>({classification,...v})),
 cacheDifferences:rows.filter(r=>'cachedCandidate' in r&&(r.snapshotProbeStatus!==r.effectiveProbeStatus||r.cachedCandidate!==r.inputCandidate))};
await writeFile(path.join(out,'result.json'),JSON.stringify(result,null,2),{flag:'wx'});
console.log(JSON.stringify({total:result.total,candidates:result.candidates,regressions:regressions.length,groups:groups.size,cacheDifferences:result.cacheDifferences.length}));
if(regressions.length)process.exitCode=2;
