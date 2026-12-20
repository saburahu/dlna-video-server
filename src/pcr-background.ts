import {promises as fs} from 'node:fs';
import path from 'node:path';
import {pcrWork,PcrDeferred} from './pcr-work.js';
import {sourcePathKey,withinSourcePath,type RecordingInventory} from './library-discovery.js';
import {DiagnosticLog} from './diagnostic-log.js';
import type {DatabaseSync} from 'node:sqlite';

export interface PcrBackgroundPolicy {enabled:boolean;paused:boolean;readBytesPerSecond:number;settleMs:number;idleGraceMs:number;minFreeBytes:number}
export const DEFAULT_PCR_POLICY:PcrBackgroundPolicy={enabled:true,paused:false,readBytesPerSecond:32*1024*1024,settleMs:120000,idleGraceMs:15000,minFreeBytes:2*1024**3};
export function validatePcrPolicy(input:unknown):PcrBackgroundPolicy{
 const p={...DEFAULT_PCR_POLICY};
 for(const key of Object.keys(p) as (keyof PcrBackgroundPolicy)[])if(input&&Object.hasOwn(input,key))Object.assign(p,{[key]:(input as any)[key]});
 for(const k of ['enabled','paused'] as const)if(typeof p[k]!=='boolean')throw Error('Invalid '+k);
 for(const k of ['readBytesPerSecond','settleMs','idleGraceMs','minFreeBytes'] as const)if(!Number.isSafeInteger(p[k])||p[k]<0)throw Error('Invalid '+k);
 if(p.readBytesPerSecond<65536||p.readBytesPerSecond>64*1024**2)throw Error('Invalid PCR resource limit');return p;
}
export function createPcrBackground(data:string,folders:()=>string[],trace:(event:string,detail:unknown)=>void,deps:{now?:()=>number;free?:()=>Promise<number>;busy?:()=>boolean;preview?:(source:string,rate:number)=>Promise<void>;metadata?:(source:string,options:{background:true;bytesPerSecond:number})=>Promise<void>}={}){
 data=path.resolve(data);const cacheDir=path.join(data,'pcr-cache'),policyFile=path.join(data,'pcr-cache-policy.json'),now=deps.now??Date.now;
 let configuration:Promise<unknown>=Promise.resolve();let opening:Promise<void>|undefined;let db:DatabaseSync|undefined,policy={...DEFAULT_PCR_POLICY},timer:ReturnType<typeof setTimeout>|undefined,maintenance:Promise<void>|undefined,generation:Promise<void>|undefined;
 let closed=false,started=false,pending:RecordingInventory|undefined,lastMedia=now(),lastSpaceCheck=0,lastError:string|null=null,freeBytes:number|null=null,reason='starting';
 const counters={metadataSuccess:0,metadataFailed:0,metadataDeferred:0,scans:0};
 async function initialize(){
  if(db)return;await fs.mkdir(data,{recursive:true});new DiagnosticLog(cacheDir).assertSeparate(folders());
  try{policy=validatePcrPolicy(JSON.parse(await fs.readFile(policyFile,'utf8')));}catch(e:any){if(e.code!=='ENOENT')throw e;}
  const {DatabaseSync}=await import('node:sqlite');if(closed)return;db=new DatabaseSync(path.join(data,'pcr-cache.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
   CREATE TABLE IF NOT EXISTS pcr_sources(path_key TEXT PRIMARY KEY,source TEXT NOT NULL,root TEXT NOT NULL,size INTEGER NOT NULL,mtime REAL NOT NULL,fingerprint TEXT NOT NULL,state TEXT NOT NULL,stable_since REAL NOT NULL,observations INTEGER NOT NULL,last_seen INTEGER NOT NULL,retry_at REAL NOT NULL DEFAULT 0,error TEXT,cache_name TEXT,cache_key TEXT,cache_bytes INTEGER NOT NULL DEFAULT 0,missing_since REAL,missing_count INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX IF NOT EXISTS pcr_queue ON pcr_sources(state,retry_at,stable_since,path_key);
   CREATE TABLE IF NOT EXISTS pcr_roots(path_key TEXT PRIMARY KEY,source TEXT NOT NULL,identity TEXT,last_complete REAL,blocked TEXT);
   CREATE TABLE IF NOT EXISTS endpoint_clocks(path_key TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,duration REAL NOT NULL,bitrate REAL NOT NULL);
   DROP TABLE IF EXISTS pcr_files;
   UPDATE pcr_sources SET state='pending' WHERE state IN ('building','ready');`);
  const columns=new Set((db.prepare('PRAGMA table_info(pcr_sources)').all() as any[]).map(c=>c.name));
  for(const [name,type]of [['metadata_state','TEXT'],['metadata_retry_at','INTEGER NOT NULL DEFAULT 0'],['metadata_error','TEXT'],['metadata_attempts','INTEGER NOT NULL DEFAULT 0']])if(!columns.has(name))db.exec(`ALTER TABLE pcr_sources ADD COLUMN ${name} ${type}`);
  // Validate the existing metadata schema/fingerprint lazily, one row at a time.
  db.exec("UPDATE pcr_sources SET metadata_state=NULL,metadata_retry_at=0,metadata_error=NULL WHERE metadata_state='ready' OR metadata_state IS NULL");
  pcrWork.pause(policy.paused||!policy.enabled);pcrWork.observer(trace);
 }
 async function open(){if(opening)return opening;if(db)return;opening=initialize().catch(e=>{db?.close();db=undefined;throw e;}).finally(()=>{opening=undefined;});return opening;}
 async function ingest(snapshot:RecordingInventory){
  if(JSON.stringify(snapshot.roots)!==JSON.stringify(folders()))return;
  const roots=[...snapshot.roots].map(r=>path.resolve(r)).sort((a,b)=>b.length-a.length),serial=Number((db!.prepare('SELECT coalesce(max(last_seen),0)+1 value FROM pcr_sources').get() as any).value);counters.scans++;
  const actualRoots=new Map<string,string>(),identities=new Map<string,string>();for(const root of roots){try{const actual=await fs.realpath(root),s=await fs.stat(actual);actualRoots.set(sourcePathKey(root),actual);identities.set(sourcePathKey(root),JSON.stringify([sourcePathKey(actual),s.dev,s.ino]));}catch{}}
  if(JSON.stringify(snapshot.roots)!==JSON.stringify(folders()))return;
  db!.exec('BEGIN');try{
   for(const root of roots){const key=sourcePathKey(root),identity=identities.get(key),old=db!.prepare('SELECT identity FROM pcr_roots WHERE path_key=?').get(key) as any;
    const failed=snapshot.failedPaths.some(f=>withinSourcePath(f,root)||withinSourcePath(root,f));
    db!.prepare('INSERT INTO pcr_roots(path_key,source,identity,last_complete,blocked) VALUES(?,?,?,?,?) ON CONFLICT(path_key) DO UPDATE SET identity=coalesce(pcr_roots.identity,excluded.identity),source=excluded.source,last_complete=excluded.last_complete,blocked=excluded.blocked').run(key,root,identity??null,!failed&&identity?now():null,!identity||failed?'incomplete-scan':old?.identity&&old.identity!==identity?'root-identity-changed':null);
   }
   for(const {file,stat} of snapshot.entries){const root=roots.find(r=>withinSourcePath(file,actualRoots.get(sourcePathKey(r))??r));if(!root)continue;const key=sourcePathKey(file),fingerprint=`${stat.size}:${stat.mtimeMs}`,old=db!.prepare('SELECT * FROM pcr_sources WHERE path_key=?').get(key) as any;
    const changed=!old||old.fingerprint!==fingerprint||['missing','detached','cleaned'].includes(old.state);
    db!.prepare(`INSERT INTO pcr_sources(path_key,source,root,size,mtime,fingerprint,state,stable_since,observations,last_seen) VALUES(?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(path_key) DO UPDATE SET root=excluded.root,size=excluded.size,mtime=excluded.mtime,fingerprint=excluded.fingerprint,state=excluded.state,stable_since=excluded.stable_since,observations=excluded.observations,last_seen=excluded.last_seen,missing_since=NULL,missing_count=0,retry_at=CASE WHEN pcr_sources.fingerprint=excluded.fingerprint THEN pcr_sources.retry_at ELSE 0 END,error=CASE WHEN pcr_sources.fingerprint=excluded.fingerprint THEN pcr_sources.error ELSE NULL END`)
     .run(key,old?.source??path.resolve(file),sourcePathKey(root),stat.size,stat.mtimeMs,fingerprint,changed||['missing','detached'].includes(old?.state)?'pending':old.state,changed?now():old.stable_since,changed?1:old.observations+1,serial);
    if(changed)db!.prepare('DELETE FROM endpoint_clocks WHERE path_key=? AND fingerprint<>?').run(key,fingerprint);
    if(changed)db!.prepare('UPDATE pcr_sources SET metadata_state=NULL,metadata_retry_at=0,metadata_error=NULL,metadata_attempts=0 WHERE path_key=?').run(key);
   }
   for(const old of db!.prepare('SELECT * FROM pcr_sources WHERE last_seen<>?').all(serial) as any[]){
    db!.prepare('DELETE FROM endpoint_clocks WHERE path_key=?').run(old.path_key);
    const current=roots.some(r=>sourcePathKey(r)===old.root),root=db!.prepare('SELECT blocked FROM pcr_roots WHERE path_key=?').get(old.root) as any;
    if(!current)db!.prepare("UPDATE pcr_sources SET state='detached',missing_count=0 WHERE path_key=?").run(old.path_key);
    else if(!root?.blocked)db!.prepare("UPDATE pcr_sources SET state='missing',missing_since=coalesce(missing_since,?),missing_count=missing_count+1 WHERE path_key=?").run(now(),old.path_key);
    else db!.prepare('UPDATE pcr_sources SET missing_count=0 WHERE path_key=?').run(old.path_key);
   }
   db!.exec('COMMIT');
  }catch(e){db!.exec('ROLLBACK');throw e;}
 }
 async function space(){if(freeBytes===null||now()-lastSpaceCheck>5000){freeBytes=deps.free?await deps.free():await fs.statfs(data).then(s=>s.bavail*s.bsize);lastSpaceCheck=now();}return freeBytes!;}
 async function generateMetadata(row:any){
  try{
   if(pcrWork.busy()||deps.busy?.())throw new PcrDeferred('playback');
   const st=await fs.stat(row.source);if(`${st.size}:${st.mtimeMs}`!==row.fingerprint)throw new PcrDeferred('source-changed');
   await deps.metadata!(row.source,{background:true,bytesPerSecond:policy.readBytesPerSecond});
   db!.prepare("UPDATE pcr_sources SET metadata_state='ready',metadata_retry_at=0,metadata_error=NULL,metadata_attempts=0 WHERE path_key=? AND fingerprint=?").run(row.path_key,row.fingerprint);counters.metadataSuccess++;
  }catch(e){const deferred=e instanceof PcrDeferred||(e as Error).name==='AbortError';if(deferred)counters.metadataDeferred++;else counters.metadataFailed++;
   const attempts=(row.metadata_attempts??0)+(deferred?0:1),exhausted=attempts>=3;
   db!.prepare("UPDATE pcr_sources SET metadata_state=?,metadata_retry_at=?,metadata_error=?,metadata_attempts=? WHERE path_key=? AND fingerprint=?").run(exhausted?'failed':'pending',exhausted?0:now()+(deferred?5000:attempts===1?60000:300000),String(e),attempts,row.path_key,row.fingerprint);
   if(e instanceof PcrDeferred&&e.reason==='source-changed')db!.prepare("UPDATE pcr_sources SET state='pending',observations=1,stable_since=? WHERE path_key=?").run(now(),row.path_key);
   trace('RECORDING_METADATA_DEFERRED',{source:row.source,deferred,error:String(e)});
  }
 }
 async function cycle(){
  await open();if(closed)return;if(pending){const snapshot=pending;pending=undefined;await ingest(snapshot);}
  if(pcrWork.busy()||deps.busy?.()){lastMedia=now();reason='playback';if(deps.busy?.())pcrWork.interrupt('jit-playback');return;}
  if(!policy.enabled||process.env.PT3_PCR_BACKGROUND_DISABLED==='1'){reason='disabled';return;}
  if(policy.paused){reason='paused';return;}
  if(now()-lastMedia<policy.idleGraceMs){reason='idle-grace';return;}
  if(await space()<policy.minFreeBytes+64*1024**2){reason='low-free-space';pcrWork.interrupt(reason);return;}
  // The server supplies preview. This mode never falls through to index or EIT generation.
  if(deps.preview&&!generation){
   db!.exec('CREATE TEMP TABLE IF NOT EXISTS previews (path_key TEXT PRIMARY KEY, fingerprint TEXT)');
   const next=db!.prepare(`SELECT s.* FROM pcr_sources s JOIN pcr_roots r ON r.path_key=s.root
    LEFT JOIN previews v ON v.path_key=s.path_key AND v.fingerprint=s.fingerprint
    WHERE v.path_key IS NULL AND r.blocked IS NULL AND s.state IN ('pending','failed','ready','unsupported')
    AND s.mtime<=? ORDER BY s.mtime DESC LIMIT 1`).get(now()-policy.settleMs) as any;
   if(next){
    reason='listing';
    generation=(async()=>{
     try{await deps.preview!(next.source,policy.readBytesPerSecond);counters.metadataSuccess++;}
     catch(e){if(e instanceof PcrDeferred){counters.metadataDeferred++;return;}counters.metadataFailed++;trace('PCR_PREVIEW_FAILED',{error:String(e)});}
     if(closed)return;
     db!.prepare('INSERT OR REPLACE INTO previews VALUES (?,?)').run(next.path_key,next.fingerprint);
    })().finally(()=>{generation=undefined;});
    return;
   }
  }
  if(deps.metadata&&!deps.preview&&!generation){const candidate=db!.prepare("SELECT s.* FROM pcr_sources s JOIN pcr_roots r ON r.path_key=s.root WHERE s.state='pending' AND s.observations<2 AND s.retry_at<=? AND s.stable_since<=? AND s.mtime<=? AND r.blocked IS NULL ORDER BY s.retry_at,s.path_key LIMIT 1").get(now(),now()-policy.settleMs,now()-policy.settleMs) as any;
   if(candidate)try{const s=await fs.stat(candidate.source);if(`${s.size}:${s.mtimeMs}`===candidate.fingerprint)db!.prepare('UPDATE pcr_sources SET observations=2 WHERE path_key=?').run(candidate.path_key);
    else db!.prepare('UPDATE pcr_sources SET size=?,mtime=?,fingerprint=?,stable_since=?,retry_at=?,observations=1 WHERE path_key=?').run(s.size,s.mtimeMs,`${s.size}:${s.mtimeMs}`,now(),now()+policy.settleMs,candidate.path_key);
   }catch(e:any){db!.prepare("UPDATE pcr_sources SET state=?,retry_at=?,error=? WHERE path_key=?").run(e.code==='ENOENT'?'missing':'pending',now()+60000,String(e),candidate.path_key);}
  }
   const metadata=deps.metadata&&!generation&&!deps.preview&&db!.prepare("SELECT s.* FROM pcr_sources s LEFT JOIN pcr_roots r ON r.path_key=s.root WHERE s.state='pending' AND s.observations>=2 AND coalesce(s.metadata_state,'pending')='pending' AND s.metadata_retry_at<=? AND r.blocked IS NULL ORDER BY s.metadata_retry_at,s.path_key LIMIT 1").get(now()) as any;
   if(metadata){reason='metadata';generation=generateMetadata(metadata).finally(()=>{generation=undefined;});return;}
  reason=generation?'listing':'listing-complete';
 }
 function run(){if(maintenance)return maintenance;maintenance=cycle().catch(e=>{lastError=String(e);reason='error';trace('PCR_BACKGROUND_ERROR',{error:String(e)});}).finally(()=>{maintenance=undefined;});return maintenance;}
 async function tick(){await run();if(!closed){timer=setTimeout(tick,reason==='listing'?100:1000);timer.unref();}}
 return {
  // A Browse hint only. No verified index, programme or event can be
  // constructed from this row. Failure to persist must not affect playback.
  rememberClock(source:string,key:string,duration:number,bitrate:number){
   try{db?.prepare('INSERT OR REPLACE INTO endpoint_clocks VALUES (?,?,?,?)').run(sourcePathKey(source),key,duration,bitrate);}
   catch(e){lastError=String(e);}
  },
  endpoint(source:string,key:string){
   try{
    const row=db?.prepare('SELECT duration,bitrate FROM endpoint_clocks WHERE path_key=? AND fingerprint=?').get(sourcePathKey(source),key) as {duration:number;bitrate:number}|undefined;
    if(row&&Number.isFinite(row.duration)&&row.duration>0&&Number.isFinite(row.bitrate)&&row.bitrate>0)return row;
   }catch(e){lastError=String(e);}
   return undefined;
  },
  /** Cache refresh remains read-only w.r.t. TS; only enqueue invalidated cache rows. */
  async recheckMetadata(sources:string[]){await open();if(closed)return;
   if(deps.preview){
    if(db!.prepare("SELECT 1 FROM sqlite_temp_master WHERE name='previews'").get()){
     const clear=db!.prepare('DELETE FROM previews WHERE path_key=?');
     for(const source of sources)clear.run(sourcePathKey(source));
    }
    return;
   }
   db!.exec('BEGIN');try{for(const source of sources)db!.prepare("UPDATE pcr_sources SET metadata_state='pending',metadata_retry_at=0,metadata_attempts=0 WHERE path_key=? AND state IN ('ready','unsupported')").run(sourcePathKey(source));db!.exec('COMMIT');}catch(e){db!.exec('ROLLBACK');throw e;}},
  accept(snapshot:RecordingInventory){pending=snapshot;},
  start(){if(!started&&!closed){started=true;void tick();}},
  runOnce:run,
  async inspect(){await open();try{await space();}catch(e){lastError=String(e);}return this.status();},
  status(){const listing=deps.preview&&db?.prepare("SELECT 1 FROM sqlite_temp_master WHERE name='previews'").get()?
   db.prepare("SELECT count(*) total,count(v.path_key) checked FROM pcr_sources s LEFT JOIN previews v ON v.path_key=s.path_key AND v.fingerprint=s.fingerprint WHERE s.state NOT IN ('missing','detached','cleaned')").get():undefined;
   const counts=db?.prepare('SELECT state,count(*) count FROM pcr_sources GROUP BY state').all()??[];const rootHolds=db?.prepare('SELECT source,blocked reason FROM pcr_roots WHERE blocked IS NOT NULL').all()??[],recentErrors=db?.prepare('SELECT source,error,retry_at FROM pcr_sources WHERE error IS NOT NULL ORDER BY retry_at DESC LIMIT 5').all()??[];const metadataCounts=db?.prepare("SELECT coalesce(metadata_state,'pending') state,count(*) count FROM pcr_sources GROUP BY metadata_state").all()??[];return {listing,policy:{...policy},reason,rootHolds,recentErrors,metadataCounts,freeBytes,lastError,...counters,counts,work:pcrWork.status()};},
  configure(patch:Partial<PcrBackgroundPolicy>){const job=configuration.then(async()=>{await open();if(closed)throw Error('PCR manager stopped');const next=validatePcrPolicy({...policy,...patch}),tmp=policyFile+'.tmp';await fs.writeFile(tmp,JSON.stringify(next,null,2));await fs.rename(tmp,policyFile);policy=next;pcrWork.pause(policy.paused||!policy.enabled);lastSpaceCheck=0;return this.status();});configuration=job.catch(()=>{});return job;},
  async stop(){closed=true;if(timer)clearTimeout(timer);pcrWork.cancelBackground('shutdown');await configuration;await maintenance;await generation;await opening?.catch(()=>{});pcrWork.observer(()=>{});db?.close();db=undefined;}
 };
}
