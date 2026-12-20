import {stableId} from '../src/core.js';import {pathToFileURL} from 'node:url';import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {broadcastSyntheticTs as syntheticTs} from './recording-ts-fixture.js';

test('confirmed legacy recordings use bounded clocks and Browse never reopens warm TS files', {timeout:120000},async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'pt3-pcr-folder-')),data=path.join(root,'state'),media=path.join(root,'録画','深い','fixture');await fs.mkdir(media,{recursive:true});await fs.mkdir(path.join(data,'experimental-catalog'),{recursive:true});
 const bytes=syntheticTs(5000,5000);
 await Promise.all(Array.from({length:3},(_,i)=>fs.writeFile(path.join(media,`${String(i).padStart(4,'0')}.ts`),bytes)));
 const hook=path.join(root,'observe.mjs'),trace=path.join(root,'reads.txt');
 await fs.writeFile(trace,'');
 await fs.writeFile(hook,`import fs from 'node:fs';import {syncBuiltinESMExports} from 'node:module';
 const orig=fs.promises.open;fs.promises.open=async function(file,...args){
 if(/\\d{4}\\.ts$/.test(file))fs.appendFileSync(${JSON.stringify(trace)},new Error().stack.includes('ts-source-classification')?'C':'P');
 return orig.call(this,file,...args)};syncBuiltinESMExports();`);
 const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
 const rows=[];
 await fs.mkdir(path.join(data,'eit-cache'));
 for(const name of await fs.readdir(media)){
 const filePath=path.join(media,name);const stat=await fs.stat(filePath),big=await fs.stat(filePath,{bigint:true});
 const identity=[big.dev,big.ino,big.birthtimeNs].join(':');
 const metadata={state:'confirmed',method:'full-clock-overlap',serviceId:1,eventId:2,startTime:'2025-01-01T00:00:00.000Z',durationSeconds:60};
 await fs.writeFile(path.join(data,'eit-cache',hash(identity)+'.json'),JSON.stringify({version:2,identity,size:stat.size,mtimeMs:stat.mtimeMs,metadata,sha256:hash(JSON.stringify(metadata))}));
 rows.push({id:stableId(filePath),filePath,title:name,size:stat.size,modified:stat.mtime.toISOString(),published:true,analysis:'pending',metadata});
 }
 await fs.writeFile(path.join(data,'programs.json'),JSON.stringify(rows));
 await fs.writeFile(path.join(data,'settings.json'),JSON.stringify({port:0,folders:[path.join(root,'録画')],interfaceAddress:'127.0.0.1',profile:'regza-zp2-buffered'}));
 await fs.writeFile(path.join(data,'experimental-catalog','library.json'),JSON.stringify({version:'recording-library-v1',enabled:true}));
 await fs.writeFile(path.join(data,'experimental-catalog','automatic.json'),JSON.stringify({enabled:true,scanIntervalMs:600000}));
 const child=spawn(process.execPath,['--import',pathToFileURL(hook).href,'--import','tsx','src/server.ts'],{cwd:process.cwd(),env:{...process.env,PT3_DATA_DIR:data,PT3_EXPERIMENTAL_CATALOG_DIR:path.join(data,'experimental-catalog'),PT3_LOG_DIR:path.join(root,'logs'),PT3_DISABLE_SSDP:'1'},stdio:['ignore','pipe','pipe']});
 t.after(async()=>{if(child.exitCode===null){const ended=once(child,'exit');child.kill();await ended;}await fs.rm(root,{recursive:true,force:true});});
 const base=await new Promise<string>((resolve,reject)=>{let output='';const timer=setTimeout(()=>reject(Error(output)),20000);const consume=(b:Buffer)=>{output+=b.toString();const m=/http:\/\/(?:localhost|127\.0\.0\.1):\d+/.exec(output);if(m){clearTimeout(timer);resolve(m[0].replace('localhost','127.0.0.1'));}};child.stdout.on('data',consume);child.stderr.on('data',consume);child.once('error',e=>{clearTimeout(timer);reject(e);});});
 const status=()=>fetch(base+'/api/status').then(r=>r.json());
 const worker=()=>fetch(base+'/api/experimental/catalog/status').then(r=>r.json());
 // This is a correctness fixture, not a five-second disk throughput benchmark.
 // Concurrent large-library fixtures can delay completion on the same volume.
 const waitForScans=async(min:number)=>{const deadline=Date.now()+20000;let state=await worker();while(state.scans<min&&Date.now()<deadline){await new Promise(r=>setTimeout(r,50));state=await worker();}assert.ok(state.scans>=min,'inventory scans did not complete');};
 await waitForScans(1);
 const browse=async(id:string,start=0,count=100,sort="",statusCode=200)=>{const at=performance.now();const r=await fetch(base+'/upnp/control/content-directory',{method:'POST',headers:{soapaction:'"urn:schemas-upnp-org:service:ContentDirectory:1#Browse"'},body:`<ObjectID>${id}</ObjectID><BrowseFlag>BrowseDirectChildren</BrowseFlag><StartingIndex>${start}</StartingIndex><RequestedCount>${count}</RequestedCount><Filter>*</Filter><SortCriteria>${sort}</SortCriteria>`});assert.equal(r.status,statusCode);const soap=await r.text(),didl=soap.replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&').replaceAll('&quot;','"');return {soap,didl,ms:performance.now()-at};};
 let folder='folders';for(let i=0;i<3;i++){const p=await browse(folder);folder=/<container id="([^"]+)"/.exec(p.didl)![1];}
 // Wait for the normal idle preview. Programme duration (60s) is not the TS clock.
 await fetch(base+'/api/pcr-cache',{method:'POST',headers:{'X-PT3-Management':'1','content-type':'application/json'},body:JSON.stringify({settleMs:0,idleGraceMs:0,minFreeBytes:0})});
 const db=new DatabaseSync(path.join(data,'pcr-cache.sqlite'),{readOnly:true});
 try{
  const clocks=()=>Number(db.prepare('SELECT count(*) AS n FROM endpoint_clocks').get()?.n);
  const deadline=Date.now()+15000;
  while(clocks()<3 && Date.now()<deadline)await new Promise(r=>setTimeout(r,100));
  assert.equal(clocks(),3,JSON.stringify(await fetch(base+'/api/pcr-cache').then(r=>r.json())));
 }finally{db.close();}
 assert.deepEqual((await fetch(base+'/api/programs').then(r=>r.json())).map((p:any)=>p.metadata.state),Array(3).fill('confirmed'));
 const firstReads=await fs.readFile(trace,'utf8');
 assert.ok(firstReads.includes('P'));
 for(const id of [folder,'all',folder]){
  const page=await browse(id);
  assert.match(page.soap,/<NumberReturned>3</);
  assert.equal(page.didl.match(/duration="00:00:01.000"/g)?.length,3);
  assert.equal(page.didl.match(/seek=pcr/g)?.length,3);
  assert.equal(await fs.readFile(trace,'utf8'),firstReads);
 }
 assert.equal((await status()).pcrCache.builds,0);
 const page=await browse(folder);
 const url=/<res\b[^>]*>([^<]+)<\/res>/.exec(page.didl)![1];
 const seek=await fetch(url,{headers:{'TimeSeekRange.dlna.org':'npt=0.3-0.7'}});
 assert.equal(seek.status,200);
 assert.ok((await seek.arrayBuffer()).byteLength>0);
});
