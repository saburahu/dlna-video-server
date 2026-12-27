import {hdrNormalizationPlan} from './hdr-normalization.js';
import {INPUT_FACTS_VERSION,inputFacts} from './input-facts.js';
import {observeOpeningCadence, cadenceCandidate, needsCadenceRefresh, needsMpeg2CadenceDetail, needsMpeg2FieldDetail, type DisplayCadenceEvidence} from './display-cadence.js';
import {sourceProtection} from './source-protection.js';
import {inspectWebp} from './webp-metadata.js';
import {installedWebpDecoder} from './image-delivery.js';
import path from 'node:path';
import {stat} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {catalogSourceKey,openMediaIndex,type CatalogRow,type MediaIndex} from './media-catalog-index.js';
import {inspectJitMetadata} from './experimental-jit.js';
import {readShadowJson,saveShadowJson} from './playback-shadow-store.js';
import {DiagnosticLog} from './diagnostic-log.js';
import {sourcePathKey,type RecordingInventory} from './library-discovery.js';

export interface AutomaticCatalogPolicy {enabled:boolean;scanIntervalMs?:number;probeGapMs?:number}
export const DEFAULT_SCAN_INTERVAL_MS=30*60*1000;
export interface RecordingScanState {file:string;size:number;mtimeMs:number}
export function compactCatalogProbe(probe:any){
 const fields=['index','id','codec_type','codec_name','codec_tag_string','aacLcConfig','aacLcClockIssue','audioGapPadding','aacOpeningClockChecked','sample_fmt','start_pts','duration_ts','profile','level','coded_width','coded_height','width','height','pix_fmt','field_order','channels','channel_layout','sample_rate','time_base','r_frame_rate','avg_frame_rate','start_time','duration','tags','disposition','sample_aspect_ratio','display_aspect_ratio','bits_per_raw_sample','color_range','color_space','color_transfer','color_primaries','side_data_list'];
 return {movPresentation:probe.movPresentation,movDisplayHeader:probe.movDisplayHeader,inputFacts:inputFacts(probe),colorMetadataVersion:2,...(sourceProtection(probe)?{protection:sourceProtection(probe)}:{}),format:{duration:probe.format?.duration,format_name:probe.format?.format_name,start_time:probe.format?.start_time,size:probe.format?.size,bit_rate:probe.format?.bit_rate,tags:Object.fromEntries(['major_brand','minor_version','compatible_brands','creation_time'].filter(k=>probe.format?.tags?.[k]!==undefined).map(k=>[k,probe.format.tags[k]]))},executionDecoders:probe.executionDecoders,inputPictureStructure:probe.inputPictureStructure,inputPictureStructureEvidence:probe.inputPictureStructureEvidence,displayCadence:probe.displayCadence,streams:(probe.streams??[]).map((s:any)=>Object.fromEntries(fields.filter(k=>s[k]!==undefined).map(k=>[k,s[k]])))};
}
// "pending" alone also describes old rows queued for header migration.
// Version only the intermediate compact payload, in the same SQL update as
// its source key check. A completed payload has no such version.
const DEFERRED_HEADER_VERSION=1;
function reusableHeader(row:CatalogRow){
 if(row.probeStatus!=='pending'&&row.probeStatus!=='failed')return false;
 const m=row.metadata as ReturnType<typeof compactCatalogProbe>&{deferredHeaderVersion?:number};
 return m?.deferredHeaderVersion===DEFERRED_HEADER_VERSION&&
  m.colorMetadataVersion===2&&m.inputFacts?.version===INPUT_FACTS_VERSION&&
  Array.isArray(m.streams)&&m.streams.length===m.inputFacts.streams?.length&&
  Number(m.format?.duration)===row.durationSeconds&&Number(m.format?.duration)>0&&
  needsCadenceRefresh(m);
}
function waitForObservation<T>(work:Promise<T>,signal:AbortSignal){
 return new Promise<T>((resolve,reject)=>{
  const abort=()=>reject(signal.reason);
  signal.addEventListener('abort',abort,{once:true});
  if(signal.aborted)abort();
  work.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
 });
}

/** Independent cooperative low-priority worker. SQL pending queue, one bounded header probe at a time. */
export function createCatalogBackground(directory:string,folders:()=>string[],trace:(event:string,detail:unknown)=>void,
 dependencies:{probe?:typeof inspectJitMetadata;observeCadence?:typeof observeOpeningCadence;busy?:()=>boolean;recordings?:(inventory:RecordingInventory)=>Promise<unknown>;recordingState?:()=>RecordingScanState[]}={}){
 const cadenceRetryMs=30_000;
 const probe=dependencies.probe??inspectJitMetadata;
 const observeCadence=dependencies.observeCadence??(dependencies.probe?undefined:observeOpeningCadence);
 let db:MediaIndex|undefined,timer:ReturnType<typeof setTimeout>|undefined,job:Promise<void>|undefined,controller:AbortController|undefined;
 let closed=false,lastScan=0,requested=0,completed=0,skipProbeThrough=0,scanController:AbortController|undefined;
 let previousTs:RecordingScanState[]=[];
 let activeProbe:{row:CatalogRow;controller:AbortController;promise:Promise<DisplayCadenceEvidence|undefined>}|undefined;
 const demand=new Map<string,number>();
 // Replace only the requesting client's page. The closure belongs to that
 // Browse, so a late response cannot put an older page back in front.
 const pages=new Map<string,Set<string>>();
 function beginPage(client:string,metadata=false){
  const page=metadata?new Set(pages.get(client)):new Set<string>();
  pages.delete(client);
  pages.set(client,page);
  if(pages.size>8)pages.delete(pages.keys().next().value!);
  return (ids:string[])=>{
   if(pages.get(client)!==page)return;
   const ordered=metadata?[...ids,...page]:ids;
   page.clear();
   for(const id of ordered){page.add(id);if(page.size===200)break;}
  };
 }
 function visibleHeader(index:MediaIndex){
  for(const [client,page] of [...pages].reverse()){
   for(const id of page){
    page.delete(id);
    const r=index.get(id);
    if(r?.availability!=='available'||r.probeStatus!=='pending'||r.metadata)continue;
    // Round-robin between active clients, without duplicating jobs.
    const rest=[...pages].filter(([key])=>key!==client);
    pages.clear();pages.set(client,page);
    for(const [key,ids] of rest)pages.set(key,ids);
    for(const other of pages.values())other.delete(id);
    return r;
   }
  }
 }
 let lastCadenceFailure:'error'|'timeout'|undefined;
 let progress:{revision:number;counts:Record<ReturnType<typeof cadenceState>,number>}|undefined;
 function cadenceState(r:CatalogRow|undefined):'image'|'ineligible'|'pending'|'error'|'timeout'|'low'|'high'|'unknown'|'absent'{
  if(r?.availability!=='available')return 'absent';
  if(r.container==='webp')return 'image';
  if(r.metadata&&!cadenceCandidate(r.metadata))return 'ineligible';
  const evidence=(r.metadata as {displayCadence?:DisplayCadenceEvidence}|undefined)?.displayCadence;
  if(evidence?.version===1)return evidence.failure??evidence.cadence;
  return r.probeStatus==='failed'?'error':'pending';
 }
 function updateProgress(index:MediaIndex,before:CatalogRow|undefined,revision:number,id:string){
  if(progress?.revision!==revision){progress=undefined;return;}
  progress.counts[cadenceState(before)]--;
  progress.counts[cadenceState(index.get(id))]++;
  progress.revision=index.updateId;
 }
 function cadenceProgress(index?:MediaIndex){
  const revision=index?.updateId??0;
  if(!progress||progress.revision!==revision){
   const counts={image:0,ineligible:0,pending:0,error:0,timeout:0,low:0,high:0,unknown:0,absent:0};
   for(const row of index?.cadenceRows()??[])counts[cadenceState(row)]++;
   progress={revision,counts};
  }
  const {image,ineligible,pending,error,timeout,low,high,unknown}=progress.counts;
  const completed=low+high+unknown,total=completed+pending+error+timeout;
  const row=activeProbe&&index?.get(activeProbe.row.objectId);
  const state=row?.analysisKey===activeProbe?.row.analysisKey?cadenceState(row):'absent';
  const processing=state==='pending'||state==='error'||state==='timeout'?1:0;
  return {total,completed,excluded:image+ineligible,image,ineligible,lastCadenceFailure,
   pending:pending-(state==='pending'?1:0),processing,low,high,unknown,
   error:error-(state==='error'?1:0),timeout:timeout-(state==='timeout'?1:0),
   backgroundEnabled:stats.automaticEnabled,backgroundActive:!!activeProbe&&!demand.has(activeProbe.row.analysisKey),
   priorityActive:!!activeProbe&&demand.has(activeProbe.row.analysisKey),priorityWaiting:demand.size,
   provisional:!stats.lastScanCompletedAt||stats.scanState==='scanning'||stats.scanState==='partial',
   pausedForPlayback:!!dependencies.busy?.(),updatedAt:new Date().toISOString()};
 }
 const stats={running:false,queued:0,active:0,maxConcurrent:0,probed:0,cacheHits:0,headerReuses:0,failed:0,scans:0,metadataUpdateMs:0,lastError:null as string|null,
  scanState:'idle',scanIntervalMs:DEFAULT_SCAN_INTERVAL_MS,automaticEnabled:false,lastScanStartedAt:null as string|null,lastScanCompletedAt:null as string|null,
  tsCount:0,lastScan:null as null|{added:number;updated:number;deleted:number;unchanged:number;failedPaths:string[];elapsedMs:number;publicationMs:number;foldersChanged:boolean},deferredReason:null as string|null};
 const policy=()=>readShadowJson<AutomaticCatalogPolicy>(path.join(directory,'automatic.json'));
 async function cycle(force=false,skipProbe=false){
  if(closed)return;
  const p=await policy();if(closed)return;stats.scanIntervalMs=p?.scanIntervalMs??DEFAULT_SCAN_INTERVAL_MS;stats.automaticEnabled=p?.enabled===true;
  if(!p?.enabled&&!force){stats.running=false;stats.queued=0;return;}
  new DiagnosticLog(directory).assertSeparate(folders());
  db??=await openMediaIndex(directory);if(!stats.running){db.recoverProbes();db.queueHeaderProbes();db.queueMovDisplayHeaders();db.queueAvcInputRefresh();db.queueAudioGapRefresh();db.queueCadenceRefresh();stats.running=true;}
  if(force||Date.now()-lastScan>=Math.max(1000,stats.scanIntervalMs)){
   if(!force&&dependencies.busy?.()){stats.deferredReason='playback-active';return;}
   stats.deferredReason=null;stats.scanState='scanning';stats.lastScanStartedAt=new Date().toISOString();stats.lastError=null;
   const roots=[...folders()],entries:RecordingInventory['entries']=[],before=dependencies.recordingState?.()??previousTs;
   scanController=new AbortController();
   const result=await db.scan(roots,directory,undefined,e=>entries.push(e),{signal:scanController.signal,beforeDirectory:async()=>{await new Promise<void>(r=>setTimeout(r,dependencies.busy?.()?10:0));}});scanController=undefined;
   if(closed)return;
   if(JSON.stringify(roots)!==JSON.stringify(folders())){requested++;skipProbeThrough=requested;stats.scanState='superseded';return;}
   if(dependencies.recordings)await dependencies.recordings({roots,entries,failedPaths:result.failedPaths});
   const after=dependencies.recordingState?.()??entries.map(e=>({file:e.file,size:e.stat.size,mtimeMs:e.stat.mtimeMs}));
   const old=new Map(before.map(e=>[sourcePathKey(e.file),e])),next=new Map(after.map(e=>[sourcePathKey(e.file),e]));
   let added=0,updated=0,unchanged=0;for(const[k,e]of next){const prev=old.get(k);if(!prev)added++;else if(prev.size!==e.size||prev.mtimeMs!==e.mtimeMs)updated++;else unchanged++;}
   previousTs=after;stats.tsCount=after.length;stats.lastScan={added:added+result.added,updated:updated+result.changed,deleted:[...old.keys()].filter(k=>!next.has(k)).length+result.missing,unchanged:unchanged+result.unchanged,failedPaths:result.failedPaths,elapsedMs:Date.now()-Date.parse(stats.lastScanStartedAt),publicationMs:result.publicationMs,foldersChanged:result.foldersChanged};
   lastScan=Date.now();stats.scans++;stats.lastScanCompletedAt=new Date().toISOString();stats.scanState=result.failedPaths.length?'partial':'complete';trace('CATALOG_SCAN',result);
  }
  stats.queued=db.probeQueue();
  if(closed||skipProbe||(requested>completed&&skipProbeThrough>=requested)||!p?.enabled||dependencies.busy?.()||!stats.queued)return;
  if(activeProbe||demand.size)return;
  // On large imports publish headers first. A HEAD/GET may immediately
  // take over the second phase using the existing priority observer.
  const batch=stats.queued>16&&!!observeCadence;
  const r=visibleHeader(db)??(batch?db.nextHeader():undefined)??db.nextProbe();
  if(r)await startProbe(db,r,false,false,false,batch&&!r.metadata).catch(()=>{});
 }
 function startProbe(index:MediaIndex,r:CatalogRow,priority:boolean,refineMpeg2=false,refineFields=false,headersFirst=false){
  const revision=index.updateId;
  assert.ok(!closed&&!activeProbe&&index.probeStarted(r),'Cannot start catalog observation');
  updateProgress(index,r,revision,r.objectId);
  const ctl=new AbortController();
  controller=ctl;
  const timeout=setTimeout(()=>ctl.abort(new DOMException('Catalog probe timed out','TimeoutError')),30000);
  stats.active=1;stats.maxConcurrent=Math.max(stats.maxConcurrent,stats.active);
  const fp={path:r.path,size:r.size,mtimeMs:r.mtimeMs};
  const promise=(async()=>{
   try{
    assert.equal(catalogSourceKey(fp),r.analysisKey,'Catalog fingerprint mismatch');
    const deferred=reusableHeader(r);
    // A pending migration must refresh the source even on foreground demand.
    const reuse=deferred||priority&&r.probeStatus==='ready';
    const result=reuse?{probe:r.metadata,cacheHit:false}:r.container==='webp'
     ?{probe:{image:await inspectWebp(r.path,ctl.signal),imageDecoderAvailable:await installedWebpDecoder()},cacheHit:false}
     :await probe(directory,fp,ctl.signal);
    const stored=r.metadata as {displayCadence?:DisplayCadenceEvidence}|undefined;
    const previous=stored?.displayCadence?.version===1?stored.displayCadence:undefined;
    const retry=priority&&previous?.retryAfter!==undefined;
    let cadence=previous;
    const defer=headersFirst&&needsCadenceRefresh(result.probe);
    if(!defer&&(retry||needsCadenceRefresh(result.probe))){
     cadence=await observeCadence?.(r.path,ctl.signal,hdrNormalizationPlan(result.probe)?.sampleFromPts?32:96,priority?6000:3000);
     if(cadence?.failure&&!retry)cadence={...cadence,retryAfter:Date.now()+cadenceRetryMs};
    }else if(refineFields&&previous&&needsMpeg2FieldDetail(previous)){
     const fresh=await observeCadence?.(r.path,ctl.signal);
     cadence={...previous,field5994:fresh?.field5994??{state:fresh?.failure?'unavailable':'other'}};
    }else if(refineMpeg2&&previous&&needsMpeg2CadenceDetail(previous)){
     const fresh=await observeCadence?.(r.path,ctl.signal);
     cadence=fresh?.cadence==='unknown'&&!fresh.failure
      ?{...previous,timing:fresh.timing??'unavailable',...(fresh.intervals?{intervals:fresh.intervals}:{})}
      :{...previous,timing:'unavailable'};
    }
    ctl.signal.throwIfAborted();
    const current=await stat(r.path);
    ctl.signal.throwIfAborted();
    assert.ok(current.isFile()&&current.size===r.size&&current.mtimeMs===r.mtimeMs,'Source changed during metadata probe');
    const began=performance.now(),metadata=r.container==='webp'?result.probe:
      reuse?{...result.probe,displayCadence:cadence}:compactCatalogProbe({...result.probe,displayCadence:cadence});
    const before=index.get(r.objectId),revision=index.updateId;
    if(defer)metadata.deferredHeaderVersion=DEFERRED_HEADER_VERSION;
    else if(reuse)delete metadata.deferredHeaderVersion;
    const saved=index.setMetadata(r.objectId,fp,metadata,r.container==='webp'?0:Number(metadata.format.duration),defer);
    updateProgress(index,before,revision,r.objectId);
    if(cadence?.failure)lastCadenceFailure=cadence.failure;
    stats.metadataUpdateMs+=performance.now()-began;stats.probed++;if(result.cacheHit)stats.cacheHits++;if(deferred)stats.headerReuses++;
    trace('CATALOG_METADATA',{sourceId:r.objectId,cacheHit:result.cacheHit,headerReused:deferred,saved,priority,cadence,updateId:index.updateId});
    if(priority||cadence)assert.ok(saved,'Catalog source changed during observation');
    return cadence;
   }catch(error){
    const cancelled=closed||(ctl.signal.aborted&&ctl.signal.reason?.name!=='TimeoutError');
    const before=index.get(r.objectId),revision=index.updateId;
    index.probeFailed(r,String(error),cancelled);updateProgress(index,before,revision,r.objectId);
    if(!cancelled){stats.failed++;lastCadenceFailure=ctl.signal.reason?.name==='TimeoutError'?'timeout':'error';}
    trace('CATALOG_PROBE_FAILED',{sourceId:r.objectId,error:String(error),cancelled});
    throw error;
   }finally{
    clearTimeout(timeout);controller=undefined;activeProbe=undefined;stats.active=0;stats.queued=index.probeQueue();
   }
  })();
  activeProbe={row:r,controller:ctl,promise};
  return promise;
 }
 async function prioritize(index:MediaIndex,r:CatalogRow,request?:AbortSignal,refineMpeg2=false,refineFields=false){
  const key=r.analysisKey;
  const currentRow=index.get(r.objectId);
  assert.ok(currentRow?.availability==='available'&&currentRow.analysisKey===key,'Catalog source changed before observation');
  r=currentRow;
  const observation=(row:CatalogRow)=>(row.metadata as {displayCadence?:DisplayCadenceEvidence}|undefined)?.displayCadence;
  const needsObservation=(row:CatalogRow)=>needsCadenceRefresh(row.metadata)||observation(row)?.retryAfter!==undefined||
   refineMpeg2&&needsMpeg2CadenceDetail(observation(row))||refineFields&&needsMpeg2FieldDetail(observation(row));
  function ready(evidence:DisplayCadenceEvidence|undefined){
   if(evidence?.retryAfter!==undefined)throw Error('Cadence observation retry pending');
   return evidence;
  }
  if(!needsObservation(r)||!observeCadence){
   const current=activeProbe;
   if(current&&!demand.has(current.row.analysisKey)){
    controller?.abort();
    await waitForObservation(current.promise.catch(()=>undefined),AbortSignal.any([AbortSignal.timeout(4250),...(request?[request]:[])]));
   }
   return ready(observation(r));
  }
  if(closed||(!demand.has(key)&&demand.size>=2))throw Error('Cadence observation busy');
  const signal=AbortSignal.any([AbortSignal.timeout(request?10000:7000),...(request?[request]:[])]);
  demand.set(key,(demand.get(key)??0)+1);
  try{
   while(!closed){
    signal.throwIfAborted();
    const fresh=index.get(r.objectId);
    assert.ok(fresh?.availability==='available'&&fresh.analysisKey===key,'Catalog source changed before observation');
    if(!needsObservation(fresh))return ready(observation(fresh));
    const cached=observation(fresh);
    if((cached?.retryAfter??0)>Date.now()&&(!request||cached?.failure!=='timeout'))throw Error('Cadence observation cooling down');
    const current=activeProbe;
    if(!current){
     const result=await waitForObservation(startProbe(index,fresh,true,refineMpeg2,refineFields),signal);
     if(request&&result?.retryAfter!==undefined&&result.failure==='timeout')continue;
     return ready(result);
    }
    if(current.row.analysisKey===key){
     try{
      const result=await waitForObservation(current.promise,signal);
      if(request&&result?.retryAfter!==undefined&&result.failure==='timeout'||refineMpeg2&&needsMpeg2CadenceDetail(result)||refineFields&&needsMpeg2FieldDetail(result))continue;
      return ready(result);
     }
     catch(error){signal.throwIfAborted();if(!current.controller.signal.aborted||closed)throw error;continue;}
    }
    if(!demand.has(current.row.analysisKey))controller?.abort();
    await waitForObservation(current.promise.catch(()=>undefined),signal);
   }
   throw Error('Catalog observation stopped');
  }finally{
   const left=demand.get(key)!-1;
   if(left)demand.set(key,left);
   else{
    demand.delete(key);
    if(signal.aborted&&activeProbe?.row.analysisKey===key)controller?.abort();
   }
  }
 }
 function run(force=false,skipProbe=false):Promise<void>{if(closed)return Promise.resolve();if(force){requested++;if(skipProbe)skipProbeThrough=requested;if(!demand.has(activeProbe?.row.analysisKey??''))controller?.abort();}const target=requested;
  const wait=(active:Promise<void>):Promise<void>=>active.then(()=>!closed&&completed<target?run():undefined);
  if(job)return wait(job);
  job=(async()=>{let first=true;while(!closed&&(first||completed<requested)){first=false;const ticket=requested;await cycle(ticket>completed,ticket>completed&&ticket<=skipProbeThrough);completed=ticket;}})().catch(error=>{completed=requested;stats.lastError=String(error);stats.scanState=closed?'stopped':'failed';trace('CATALOG_BACKGROUND_ERROR',{error:String(error)});throw error;}).finally(()=>{job=undefined;});return wait(job);}
 async function tick(){await run().catch(()=>{});if(!closed){const p=await policy().catch(()=>undefined);timer=setTimeout(tick,stats.queued?Math.max(20,p?.probeGapMs??100):1000);timer.unref();}}
 return {start(){if(!closed&&!timer&&!job)void tick();},runOnce:(forceScan=false)=>run(forceScan),scanNow:()=>run(true,true),
  prioritize,cadenceProgress,beginPage,
  async configureInterval(seconds:number){if(!Number.isSafeInteger(seconds)||seconds<30||seconds>86400)throw Error('Scan interval must be 30..86400 seconds');const p=await policy();await saveShadowJson(path.join(directory,'automatic.json'),{enabled:true,...p,scanIntervalMs:seconds*1000});stats.scanIntervalMs=seconds*1000;},
  status:()=>{const queued=db?.probeQueue()??stats.queued,metadataFailed=db?.probeFailures()??0;return {...stats,queued,metadataFailed,
   metadataState:stats.active?'analyzing':queued?(!stats.automaticEnabled?'paused':dependencies.busy?.()?'deferred':'pending'):metadataFailed?'failed':'complete',
   otherVideoCount:db?.count()??0,imageCount:db?.photoCount()??0};},
  async stop(){closed=true;if(timer)clearTimeout(timer);controller?.abort();scanController?.abort();await Promise.allSettled([job,activeProbe?.promise]);db?.close();db=undefined;stats.running=false;stats.scanState='stopped';}};
}
