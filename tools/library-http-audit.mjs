
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createServer, Server} from 'node:http';
import {fork, execFile} from 'node:child_process';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import {registerHooks} from 'node:module';
import {randomUUID, createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {promisify, parseArgs} from 'node:util';

const tool=fileURLToPath(import.meta.url);
const project=path.dirname(path.dirname(tool));
const execute=promisify(execFile);
const timeout=(ms)=>AbortSignal.timeout(ms);
const sleep=(ms)=>new Promise(resolve=>setTimeout(resolve,ms));
const read=async(file)=>JSON.parse(await fs.readFile(file,'utf8'));
const save=(file,value)=>fs.writeFile(file,JSON.stringify(value,null,2));
const userAgent='UPnP/1.0 DLNADOC/1.50 Intel_SDK_for_UPnP_devices/1.2';

function catalogEntry(state){
 const db=new DatabaseSync(path.join(state,'experimental-catalog','media-index.sqlite'),{readOnly:true});
 try{
  const rows=db.prepare("SELECT id, probe_status, metadata FROM media WHERE availability='available'").all();
  assert.equal(rows.length,1);
  assert(rows[0].probe_status==='ready'&&rows[0].metadata,'Expected probed catalog metadata');
  return {id:rows[0].id,metadataHash:createHash('sha256').update(rows[0].metadata).digest('hex')};
 }finally{db.close();}
}

async function worker(scopeFile){
 const scope=await read(scopeFile);
 assert(process.send&&scope.state===await fs.realpath(process.cwd())&&path.dirname(scopeFile)===scope.state);
 for(const [key,value] of Object.entries({PT3_DATA_DIR:scope.state,PT3_LOG_DIR:path.join(scope.state,'logs'),
  PT3_EXPERIMENTAL_CATALOG_DIR:path.join(scope.state,'experimental-catalog'),PT3_BIND_LOOPBACK:'1',PT3_DISABLE_SSDP:'1'}))assert.equal(process.env[key],value);
 const address=new URL(scope.locator);
 assert(address.protocol==='http:'&&address.hostname==='127.0.0.1');
 await fs.writeFile(path.join(scope.state,scope.ownerFile??'owner.json'),JSON.stringify({pid:process.pid,token:scope.token}),{flag:'wx'});
 const src=name=>pathToFileURL(path.join(scope.build,name)).href;
 const library=src('library-discovery.js'), clients=src('client-family-discovery.js');
 const file=JSON.stringify(scope.source);
 const libraryShim='data:text/javascript,'+encodeURIComponent(`
  import {stat} from 'node:fs/promises';
  import path from 'node:path';
  export * from ${JSON.stringify(library+'?original')};
  export async function* discoverLibrary(roots,extensions,state) {
   state.signal?.throwIfAborted();const file=${file};
   if(roots.length!==1||roots[0].toLowerCase()!==path.dirname(file).toLowerCase())throw Error('Isolated media roots differ');
   if(extensions.test(file))yield {file,stat:await stat(file),root:roots[0]};
  }`);
 const clientShim='data:text/javascript,'+encodeURIComponent(`
  import {readClientLocations} from ${JSON.stringify(clients+'?original')};
  export * from ${JSON.stringify(clients+'?original')};
  export function discoverClientEndpoints(ip,known,trace){
   if(ip!=='127.0.0.1')throw Error('Loopback only');
   return readClientLocations(ip,new Map([[${JSON.stringify(scope.locator)},[]]]),new Set(),known,trace);
  }`);
 registerHooks({resolve(specifier,context,next){
  const resolved=next(specifier,context);
  if(resolved.url===library&&/\/(store|media-catalog-index)\.js$/.test(context.parentURL??''))return {url:libraryShim,shortCircuit:true};
  if(resolved.url===clients&&context.parentURL?.endsWith('/experimental-jit.js'))return {url:clientShim,shortCircuit:true};
  return resolved;
 }});
 const original=Server.prototype.listen;
 Server.prototype.listen=function(port,host,...rest){
  assert.equal(port,0);assert.equal(host,'127.0.0.1');
  this.once('listening',()=>process.send({pid:process.pid,port:this.address().port,token:scope.token}));
  return original.call(this,port,host,...rest);
 };
 process.on('message',m=>{if(m?.token===scope.token&&m.stop===true)process.emit('SIGTERM');});
 process.on('disconnect',()=>process.emit('SIGTERM'));
 await import(src('server.js'));
}

function receiver(){
 const description=`<root xmlns="urn:schemas-upnp-org:device-1-0"><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType><friendlyName>Offline receiver fixture</friendlyName><manufacturer>Fixture</manufacturer><modelName>Intel stack fixture</modelName><UDN>uuid:${randomUUID()}</UDN><serviceList><service><serviceType>urn:schemas-upnp-org:service:ConnectionManager:1</serviceType><serviceId>urn:upnp-org:serviceId:ConnectionManager</serviceId><SCPDURL>/xml/ConnectionManager.xml</SCPDURL><controlURL>/MediaServer/ConnectionManager/Control</controlURL><eventSubURL>/MediaServer/ConnectionManager/Event</eventSubURL></service><service><serviceType>urn:schemas-upnp-org:service:ContentDirectory:1</serviceType><serviceId>urn:upnp-org:serviceId:ContentDirectory</serviceId><SCPDURL>/xml/ContentDirectory.xml</SCPDURL><controlURL>/MediaServer/ContentDirectory/Control</controlURL><eventSubURL>/MediaServer/ContentDirectory/Event</eventSubURL></service></serviceList></device></root>`;
 return createServer((req,res)=>{
  res.setHeader('Server','Intel_SDK_for_UPnP_devices/1.2');
  res.setHeader('Content-Type','text/xml');
  res.end(req.method==='POST'?'<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:GetProtocolInfoResponse xmlns:u="urn:schemas-upnp-org:service:ConnectionManager:1"><Source></Source><Sink></Sink></u:GetProtocolInfoResponse></s:Body></s:Envelope>':description);
 });
}

async function browse(origin){
 const xml='<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:Browse xmlns:u="urn:schemas-upnp-org:service:ContentDirectory:1"><ObjectID>all</ObjectID><BrowseFlag>BrowseDirectChildren</BrowseFlag><Filter>*</Filter><StartingIndex>0</StartingIndex><RequestedCount>5</RequestedCount><SortCriteria/></u:Browse></s:Body></s:Envelope>';
 const res=await fetch(origin+'/upnp/control/content-directory',{method:'POST',signal:timeout(5000),headers:{
  'User-Agent':userAgent,'Content-Type':'text/xml',SOAPAction:'"urn:schemas-upnp-org:service:ContentDirectory:1#Browse"'},body:xml});
 assert.equal(res.status,200);
 return (await res.text()).replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&quot;','"').replaceAll('&amp;','&');
}

async function captureJp(response,mediaSeconds,file){
 let carry=Buffer.alloc(0),last,elapsed=0,ended=false;
 const reader=response.body.getReader(),sha=createHash('sha256');
 const output=await fs.open(file,'wx');let bytes=0;
 const began=performance.now();
 let firstByte;
 try{
  while(elapsed<mediaSeconds){
   const {done,value}=await reader.read();
   if(done){ended=true;break;}
   firstByte??=performance.now()-began;
   carry=Buffer.concat([carry,value]);
   let at=0;const parts=[];
   while(at+14<=carry.length){
    const size=carry.readUInt32BE(at+10);
    assert(size>0&&size%192===0&&size<=8192*192,'Bad JP block length');
    const end=at+14+size;
    if(end>carry.length)break;
    const payload=Buffer.alloc(size/192*188);
    for(let pos=at+14,j=0;pos<end;pos+=192,j+=188){
     const stamp=carry.readUInt32BE(pos);
     assert.equal(carry[pos+4],0x47);
     if(last!==undefined){const delta=(stamp-last)>>>0;assert(delta>0&&delta<27000000,'TTS discontinuity');elapsed+=delta/27000000;}
     last=stamp;carry.copy(payload,j,pos+4,pos+192);
    }
    parts.push(payload);at=end;
   }
   if(parts.length){const chunk=Buffer.concat(parts);await output.writeFile(chunk);sha.update(chunk);bytes+=chunk.length;}
   carry=carry.subarray(at);
  }
 }finally{
  if(!ended)await reader.cancel().catch(()=>{});
  await output.close();
 }
 assert(bytes&&(!ended||!carry.length),'Incomplete HTTP/JP payload');
 return {sha256:sha.digest('hex'),elapsed,ended,firstByteMs:firstByte};
}

async function verify(test,suite,build,ffmpeg,ffprobe,defaults,seconds,restart){
 const source=path.resolve(test.path);
 const before=await fs.lstat(source);
 assert(before.isFile());
 const state=restart?.state??await fs.mkdtemp(path.join(suite,'run-'));
 const config=path.join(state,'experimental-catalog');
 if(!restart){
  await fs.mkdir(config);
  await fs.mkdir(path.join(state,'logs'));
  for(const name of ['jit.json','library.json','automatic.json'])await fs.copyFile(path.join(defaults,name),path.join(config,name));
 }
 if(test.cache&&!restart){
  assert(test.cache.size===before.size&&test.cache.mtimeMs===before.mtimeMs,'Cached input fingerprint differs');
  const {openMediaIndex}=await import(pathToFileURL(path.join(build,'media-catalog-index.js')).href);
  const index=await openMediaIndex(config);
  try{
   const root=path.dirname(source);
   await index.scan([root],config,{realpath:async()=>root,stat:async file=>{
    assert.equal(file.toLowerCase(),source.toLowerCase());return before;
   },opendir:async()=>[{name:path.basename(source),isFile:()=>true,isDirectory:()=>false,isSymbolicLink:()=>false}]});
   const row=index.find(source);
   assert(row&&index.setMetadata(row.objectId,{path:row.path,size:before.size,mtimeMs:before.mtimeMs},test.cache.metadata,Number(test.cache.metadata.format.duration)));
   index.enable(true);
  }finally{index.close();}
 }
 if(!restart)await save(path.join(state,'settings.json'),{port:0,interfaceAddress:'127.0.0.1',folders:[path.dirname(source)],profile:'regza-zp2-buffered',friendlyName:'Offline library audit',udn:'uuid:'+randomUUID()});
 const fixture=receiver();
 fixture.listen(0,'127.0.0.1');
 await once(fixture,'listening');
 const scope={source,state,build,token:randomUUID(),ownerFile:restart?'owner-restart.json':'owner.json',locator:'http://127.0.0.1:'+fixture.address().port+'/description.xml'};
 const manifest=path.join(state,restart?'scope-restart.json':'scope.json');
 await save(manifest,scope);
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^PT3_|^NODE_OPTIONS$/i.test(key)));
 Object.assign(env,{PT3_BIND_LOOPBACK:'1',PT3_DISABLE_SSDP:'1',PT3_DATA_DIR:state,PT3_LOG_DIR:path.join(state,'logs'),
  PT3_SHADOW_DIR:path.join(state,'playback-shadow'),PT3_EXPERIMENTAL_CATALOG_DIR:config,PT3_FFMPEG:ffmpeg,PT3_FFPROBE:ffprobe,PT3_HDR_FFMPEG:ffmpeg});
 if(test.hdrCompatibility==='single-process'||test.hdrCompatibility==='two-process')env.PT3_HDR_COMPATIBILITY=test.hdrCompatibility;
 if(test.hdrRuntime!==undefined){
  assert(test.hdrRuntime?.unified===true&&typeof test.hdrRuntime.ready==='boolean','Invalid isolated host readiness record');
  env.PT3_HDR_RUNTIME_DIAGNOSTIC=JSON.stringify(test.hdrRuntime);
 }
 const log=await fs.open(path.join(state,restart?'process-restart.log':'process.log'),'wx');
 const child=fork(tool,['--worker',manifest],{cwd:state,env,execArgv:[],windowsHide:true,stdio:['ignore',log.fd,log.fd,'ipc']});
 const exited=once(child,'exit');
 let verified=false;
 try{
  const [ready]=await once(child,'message',{signal:timeout(20000)});
  const owner=await read(path.join(state,scope.ownerFile));
  verified=owner.pid===child.pid&&owner.token===scope.token;
  assert(verified&&ready.pid===child.pid&&ready.token===scope.token&&ready.port>=1024&&ready.port!==19190);
  const origin='http://127.0.0.1:'+ready.port;
  const input=JSON.parse((await execute(ffprobe,['-v','error','-show_streams','-show_format','-of','json',source],{windowsHide:true,timeout:10000})).stdout);
  const withAudio=input.streams.some(stream=>stream.codec_type==='audio');
  let didl,url;
  const browseDeadline=Date.now()+25000;
  do{
   didl=await browse(origin);
   url=/<res [^>]*>(http[^<]+)<\/res>/.exec(didl)?.[1];
   if(test.expectNoResource&&/<item\b/.test(didl))break;
   if(!url)await sleep(125);
  }while(!url&&Date.now()<browseDeadline);
  await fs.writeFile(path.join(state,restart?'browse-restart.xml':'browse.xml'),didl);
  const objectId=/<item\b[^>]*\bid="([^"]+)"/.exec(didl)?.[1];
  if(restart)assert.equal(objectId,restart.objectId,'Restart changed the catalog object ID');
  if(test.expectNoResource){
   assert(test.hdrRuntime?.ready===false&&/<item\b/.test(didl)&&!url,'Expected catalogued item without media resource');
   return {state,passed:true,noResource:true,objectId};
  }
  assert(url&&new URL(url).origin===origin&&new URL(url).pathname.startsWith('/library/jit/'),'DMP Browse has no isolated JIT resource');
  const npt=test.seek;
  const headers={'User-Agent':userAgent,'transfermode.dlna.org':'Streaming',...(npt===undefined?{}:{'TimeSeekRange.dlna.org':`npt=${npt}-`})};
  const head=await fetch(url,{method:'HEAD',headers,signal:timeout(25000)});
  await save(path.join(state,'head.json'),{status:head.status,headers:Object.fromEntries(head.headers)});
  assert.equal(head.status,200,'DMP HEAD');
  const began=performance.now();
  const full=test.full===true;
  const budget=full?Math.ceil((Number(input.format.duration)-(npt??0))*1600+120000):35000;
  assert(Number.isFinite(budget)&&budget<=3600000,'Invalid full HTTP verification time budget');
  const get=await fetch(url,{headers,signal:timeout(budget)});
  const headerMs=performance.now()-began;
  await save(path.join(state,'get.json'),{status:get.status,headers:Object.fromEntries(get.headers)});
  assert.equal(get.status,200,'DMP GET');
  for(const key of ['content-type','contentfeatures.dlna.org','timeseekrange.dlna.org'])assert.equal(get.headers.get(key),head.headers.get(key),key);
  const bodyFile=path.join(state,'received.ts');
  const body=await captureJp(get,full?Infinity:seconds,bodyFile);
  if(full)assert(body.ended,'Full HTTP read must reach EOF');
  const emitted=JSON.parse((await execute(ffprobe,['-v','error','-show_streams','-of','json',bodyFile],{windowsHide:true,timeout:10000})).stdout);
  const video=emitted.streams.find(s=>s.codec_type==='video');
  const audio=emitted.streams.find(s=>s.codec_type==='audio');
  assert.equal(video?.codec_name,'h264');
  assert.equal(audio?.codec_name,withAudio?'aac':undefined);
  // A cancelled HTTP sample can end in the middle of a PES. Limit decoder
  // look-ahead before checking the complete part of the sample.
  const decode=(kind)=>execute(ffmpeg,['-nostdin','-hide_banner','-v','error','-xerror',...(!body.ended?['-threads','1']:[]),'-i',bodyFile,'-map','0:'+kind+':0',
   ...(!body.ended?['-t',String(Math.max(.1,body.elapsed-.45))]:[]),...(full?['-progress','pipe:1','-f','null','-']:['-f','framemd5','pipe:1'])],{windowsHide:true,timeout:full?300000:15000,maxBuffer:4*2**20});
  const counts={};
  for(const kind of withAudio?['v','a']:['v']){
   const {stdout}=await decode(kind);
   counts[kind]=full?Number([...stdout.matchAll(kind==='v'?/^frame=(\d+)/gm:/^out_time_us=(\d+)/gm)].at(-1)?.[1]):stdout.split(/\r?\n/).filter(line=>/^\d+,/.test(line)).length;
   assert(counts[kind]>0,`No decoded ${kind} frames`);
  }
  const after=await fs.stat(source);
  assert(before.size===after.size&&before.mtimeMs===after.mtimeMs,'Media changed during verification');
  let hdr;
  if(test.expectHdrRoute){
   const events=(await fs.readFile(path.join(state,'logs','diagnostics.jsonl'),'utf8')).trim().split(/\r?\n/).map(line=>JSON.parse(line));
   const selected=events.find(e=>e.message==='HDR_EXECUTION_ROUTE')?.detail?.detail?.detail;
   assert.equal(selected?.recipe,test.expectHdrRoute,'Unexpected HDR execution route');
   const end=events.find(e=>e.message==='JIT_END'&&e.detail?.detail?.detail?.connectionId===selected.connectionId)?.detail?.detail?.detail;
   assert.ok(end?.completed,'HDR candidate did not complete pacing');
   hdr={route:selected.recipe,minLead:end.leadMin,underruns:end.underruns};
  }
  return {state,passed:true,...(restart?{objectId,sameCatalogAfterRestart:true}:{}),headerMs,firstByteMs:body.firstByteMs,mediaSeconds:body.elapsed,ended:body.ended,
   videoRate:video.r_frame_rate,sha256:body.sha256,decoded:counts,...(hdr?{hdr}:{})};
 }catch(error){
  const reasons=new Set();
  try{
   const log=await fs.readFile(path.join(state,'logs','diagnostics.jsonl'),'utf8');
   for(const line of log.split(/\r?\n/)){
    if(!line)continue;
    const event=JSON.parse(line);
    if(!/ERROR|REJECT|PROBE_FAILED/.test(event.message))continue;
    const detail=event.detail?.detail?.detail??event.detail?.detail??event.detail;
    const reason=detail?.error??detail?.reason;
    if(typeof reason==='string')reasons.add(reason.split('\n')[0]);
   }
  }catch{/* The transport error and isolated logs remain available. */}
  return {state,passed:false,error:String(error),reasons:[...reasons]};
 }finally{
  if(verified&&child.connected){
   child.send({token:scope.token,stop:true});
   const waited=await Promise.race([exited.then(()=>true),new Promise(resolve=>setTimeout(()=>resolve(false),10000).unref())]);
   assert(waited,'Owned child did not stop');
  }else if(child.connected)child.disconnect();
  fixture.closeAllConnections();
  await new Promise(resolve=>fixture.close(resolve));
  await log.close();
 }
}

if(process.argv[2]==='--worker'){
 await worker(process.argv[3]);
}else{
 const {values}=parseArgs({options:{cases:{type:'string'},out:{type:'string'},build:{type:'string'},runtime:{type:'string'},seconds:{type:'string'}}});
 assert(values.cases&&values.out&&values.build&&values.runtime,
  'Usage: node tools/library-http-audit.mjs --cases MANIFEST --out NEW_DIRECTORY --build DIST_SRC --runtime FFMPEG_DIRECTORY [--seconds 4]');
 const suite=path.resolve(values.out);
 await fs.mkdir(suite);
 const build=await fs.realpath(values.build),runtime=await fs.realpath(values.runtime);
 const suffix=process.platform==='win32'?'.exe':'';
 const seconds=Number(values.seconds??4);
 assert(seconds>=2&&seconds<=30);
 const cases=await read(values.cases);
 assert(Array.isArray(cases)&&cases.length);
 const results=[];
 for(const test of cases){
  assert(typeof test.path==='string'&&path.isAbsolute(test.path));
  const args=[suite,build,path.join(runtime,'ffmpeg'+suffix),path.join(runtime,'ffprobe'+suffix),path.join(project,'packaging','defaults'),seconds];
  let result;
  if(test.hdrRecovery===true){
   assert(test.cache,'HDR recovery requires previously captured catalog metadata');
   const blocked=await verify({...test,expectNoResource:true,hdrRuntime:{unified:true,ready:false}},...args);
   if(blocked.passed&&blocked.objectId){
    const previous=catalogEntry(blocked.state);
    result=await verify({...test,expectNoResource:false,hdrRuntime:{unified:true,ready:true}},...args,blocked);
    if(result.passed){
     assert.deepEqual(catalogEntry(blocked.state),previous,'Restart changed the catalog row or cached metadata');
     result.cachedMetadataPreserved=true;
    }
   }else {
    result={...blocked,passed:false,error:blocked.error??'Missing catalog object before recovery'};
   }
  }else result=await verify(test,...args);
  results.push({...test,...result});
  console.log(results.length,path.basename(test.path),result.passed?'PASS':result.error);
  await save(path.join(suite,'result.json'),results);
 }
 if(results.some(r=>!r.passed))process.exitCode=2;
}
