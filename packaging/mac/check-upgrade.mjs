// Run both packages on loopback with a disposable HOME, never with production settings.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
const [rc,prior]=await Promise.all(process.argv.slice(2,4).map(f=>fs.realpath(f)));
assert(rc&&prior&&rc!==prior);
const home=await fs.mkdtemp(path.join(os.tmpdir(),'Public 互換-'));
const data=path.join(home,'Library/Application Support/DLNA Video Server Public');
const catalog=path.join(data,'experimental-catalog');
const settings=path.join(data,'settings.json'),library=path.join(catalog,'library.json');
const dbfile=path.join(catalog,'media-index.sqlite'),log=path.join(data,'logs','rc-check.log');
const children=new Set();
const tools=await fs.realpath(process.argv[4]);
const config=path.join(data,'ffmpeg-dir.txt');
function run(root){
 const child=spawn(path.join(root,'Start.command'),['--local'],{env:{HOME:home,PATH:'/usr/bin:/bin',TMPDIR:home},stdio:['ignore','pipe','pipe']});
 children.add(child);
 child.done=once(child,'exit').then(result=>{children.delete(child);return result});
 child.tail='';
 for(const output of [child.stdout,child.stderr])output.on('data',v=>child.tail=(child.tail+v).slice(-2000));
 return child;
}
async function waitExit(child){
 const timer=setTimeout(()=>child.kill('SIGKILL'),15000);
 try{return await child.done}finally{clearTimeout(timer)}
}
const server=createServer();
server.listen(0,'127.0.0.1');await once(server,'listening');
const {port}=server.address();server.close();await once(server,'close');
const base='http://127.0.0.1:'+port;
async function status(){return (await fetch(base+'/api/status',{signal:AbortSignal.timeout(2000)})).json()}
async function start(root){
 const child=run(root);
 for(let n=0;n<625&&children.has(child);n++){
  await delay(200);
  if(!child.tail.includes('管理画面'))continue;
  let state;try{state=await status()}catch{continue}
  assert(state.running);
  assert.equal(state.productVersion,JSON.parse(await fs.readFile(path.join(root,'app/package.json'),'utf8')).version);
  if(process.env.EXPECT_HLG==='1')assert(state.hdrRuntime?.ready&&state.hdrRuntime.hlgOnly&&state.hdrRuntime.gpuChecked);
  if(process.env.EXPECT_HLG==='0')assert.equal(state.hdrRuntime.ready,false);
  assert.equal((await fetch(base+'/api/settings',{method:'POST',headers:{origin:'https://example.invalid','x-pt3-management':'1'}})).status,403);
  assert.equal((await fetch(base+'/api/settings',{method:'POST'})).status,403);
  assert((await fetch(base)).ok);
  return child;
 }
 throw Error(child.tail)
}
async function stop(child,signal='SIGINT'){
 child.kill(signal);
 assert.deepEqual(await waitExit(child),[0,null],child.tail);
 await assert.rejects(status);
}
async function index(seed=false){
 await fs.access(dbfile);
 const db=new DatabaseSync(dbfile);
 try{
  if(seed)db.exec("INSERT INTO state VALUES('mac_preservation_check',4563)");
  assert.equal(db.prepare("SELECT value FROM state WHERE key='mac_preservation_check'").get()?.value,4563);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 }finally{db.close()}
}
try{
 await fs.mkdir(data,{recursive:true});
 await fs.writeFile(config,tools);
 await fs.writeFile(settings,JSON.stringify({port,profile:'regza-zp2-buffered'}));
 let child=await start(rc);
 const second=run(rc);
 const [code,signal]=await waitExit(second);
 assert.equal(code,1,second.tail);
 assert.equal(signal,null);
 assert.match(second.tail,/DLNA Video Server はすでに起動しています。/);
 assert.match(second.tail,/Control\+C/);
 assert.match(second.tail,/Start\.command/);
 assert.doesNotMatch(second.tail,/database is locked|SQLITE|BEGIN IMMEDIATE|at [^ ]+ \(file:/);
 assert((await status()).running);
 await stop(child);
 console.log('Public local start, duplicate lock, original still serving, SIGINT passed');
 if(process.env.CHECK_RECORDING_DIR){
  const folder=await fs.realpath(process.env.CHECK_RECORDING_DIR);
  await fs.writeFile(settings,JSON.stringify({port,folders:[folder],profile:'regza-zp2-buffered'}));
  child=await start(rc);
  let recordings=[];
  for(let i=0;i<100;i++){
   recordings=(await (await fetch(base+'/api/programs')).json()).filter(p=>p.published&&p.filePath?.toLowerCase().endsWith('.ts'));
   if(recordings.length)break;
   await delay(200);
  }
  assert(recordings.length,'No published recording');
  execFileSync(path.join(rc,'node'),[path.resolve('packaging/mac/check-recording.mjs'),recordings[0].id],
   {env:{HOME:home,PATH:tools+':/usr/bin:/bin',PORT:String(port)},stdio:'inherit',timeout:90000});
  await stop(child);
  await fs.writeFile(settings,JSON.stringify({port,profile:'regza-zp2-buffered'}));
 }
 const saved=path.join(home,'clean-install');
 await fs.rename(data,saved);await fs.mkdir(data);
 await fs.copyFile(path.join(saved,'settings.json'),settings);await fs.writeFile(config,tools);
 child=await start(prior);await stop(child,'SIGTERM');
 await index(true);
 const custom=JSON.parse(await fs.readFile(library));custom.revision=17;
 await fs.writeFile(library,JSON.stringify(custom));
 await fs.mkdir(path.dirname(log),{recursive:true});await fs.writeFile(log,'prior log');
 const paths=[config,settings,library,log,...['jit.json','automatic.json'].map(f=>path.join(catalog,f))];
 const snapshot=()=>Promise.all(paths.map(f=>fs.readFile(f,'utf8')));
 const savedFiles=await snapshot();
 const udn=JSON.parse(await fs.readFile(settings)).udn;
 assert(udn);
 const backup=path.join(home,'backup');
 await fs.cp(data,backup,{recursive:true});
 for(const root of [rc,prior]){
  if(root===prior){
   await fs.rename(data,path.join(home,'after-update'));
   await fs.cp(backup,data,{recursive:true});
  }
  child=await start(root);
  assert.equal((await status()).settings.udn,udn);
  await stop(child);
  await index();assert.deepEqual(await snapshot(),savedFiles);
  console.log(root===rc?'Upgrade passed':'Rollback passed','settings, defaults, SQLite marker/integrity, log');
 }
}finally{
 for(const child of children){child.kill('SIGTERM');await waitExit(child)}
 await fs.rm(home,{recursive:true,force:true});
}
