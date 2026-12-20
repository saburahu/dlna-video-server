import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';
import {inspectPortableOwner,withPortableGuard} from './portable-lock.mjs';

const root=path.resolve('test portable app');
const launcher=path.join(root,'launch.mjs');
const executable=path.join(root,'runtime','node.exe');
const startedAt='2026-11-30T02:00:00.0000000Z';
const legacy={pid:1234,token:'old-token',root,machine:os.hostname(),at:'2026-11-30T02:00:01.000Z'};
const v2={...legacy,version:2,startedAt,executable};
const owner={startedAt,executable,commandLine:'"'+executable+'" "'+launcher+'"'};
const inspect=(lock,proc)=>inspectPortableOwner(lock,async()=>proc);

test('portable owner identity distinguishes current, reused, absent and unverifiable PIDs',async()=>{
 assert.equal(await inspect(v2,owner),'owned');
 assert.equal(await inspect(v2,{...owner,startedAt:'2026-11-30T05:00:00.0000000Z'}),'stale');
 assert.equal(await inspect(v2,{...owner,executable:path.join(root,'foreign.exe')}),'stale');
 assert.equal(await inspect(v2,undefined),'stale');
 assert.equal(await inspect(v2,null),'unknown');
 assert.equal(await inspect(v2,{...owner,commandLine:null}),'unknown');
 assert.equal(await inspect({...v2,machine:'another-machine'},undefined),'unknown');
 assert.equal(await inspect({...v2,token:''},undefined),'unknown');
});

test('legacy owner requires the launcher path and a process that predates the lock',async()=>{
 assert.equal(await inspect(legacy,owner),'owned');
 assert.equal(await inspect({...legacy,at:'invalid'},owner),'unknown');
 assert.equal(await inspect(legacy,{...owner,executable:null,commandLine:null,startedAt:'2026-11-30T05:00:00.0000000Z'}),'stale');
 assert.equal(await inspect(legacy,{...owner,executable:path.join(root,'foreign.exe')}),'stale');
 assert.equal(await inspect(legacy,{...owner,commandLine:'"'+executable+'" "'+path.join(root,'another.mjs')+'"'}),'stale');
 assert.equal(await inspect(legacy,{...owner,commandLine:'node -e code'}),'unknown');
});

async function fixture(t){
 const parent=await fs.realpath(os.tmpdir());
 const base=await fs.mkdtemp(path.join(parent,'pt3-portable-owner-'));
 const children=[];
 t.after(async()=>{
  for(const {child,done} of children){
   if(child.exitCode===null&&child.signalCode===null)child.kill();
   await done;
  }
  const resolved=await fs.realpath(base);
  assert.equal(path.dirname(resolved),parent);
  assert.match(path.basename(resolved),/^pt3-portable-owner-/);
  await fs.rm(resolved,{recursive:true});
 });
 const app=path.join(base,'test app'),data=path.join(base,'isolated state');
 await fs.mkdir(path.join(app,'app','src'),{recursive:true});
 await fs.mkdir(data);
 for(const file of ['launch.mjs','control.mjs','retire-pcr.mjs','portable-lock.mjs','firewall.mjs']){
  await fs.copyFile(new URL(file,import.meta.url),path.join(app,file));
 }
 await fs.writeFile(path.join(app,'external-ffmpeg.mjs'),'export const externalFFmpeg=()=>({directory:"",ffmpeg:"",ffprobe:""});');
 await fs.writeFile(path.join(app,'hdr-worker.mjs'),'export const hdrWorkerPath=()=>""; export const inspectHdrWorker=()=>({ready:true});');
 await fs.writeFile(path.join(app,'app','src','server.js'),[
  'const timer=setInterval(()=>{},1000);',
  'process.once("SIGTERM",()=>clearInterval(timer));',
  'console.log("fixture ready");'
 ].join('\n'));
 await fs.writeFile(path.join(app,'manifest.json'),JSON.stringify({release:'fixture'}));
 await fs.writeFile(path.join(app,'launcher.json'),JSON.stringify({data,disableSsdp:true}));
 await fs.writeFile(path.join(data,'settings.json'),JSON.stringify({port:0}));
 const run=(...args)=>{
  const child=spawn(process.execPath,args,{cwd:app,windowsHide:true,stdio:['ignore','pipe','pipe']});
  const result={child,stdout:'',stderr:''};
  child.stdout.setEncoding('utf8').on('data',chunk=>{result.stdout+=chunk;});
  child.stderr.setEncoding('utf8').on('data',chunk=>{result.stderr+=chunk;});
  result.done=once(child,'close').then(([code])=>code);
  children.push(result);
  return result;
 };
 const control=(...args)=>run(path.join(app,'control.mjs'),...args);
 return {app,data,run,control,launch:()=>run(path.join(app,'launch.mjs'))};
}

test('the operation guard rejects a contender and is reusable after release',async t=>{
 const {data}=await fixture(t);
 await withPortableGuard(data,async()=>{
  await assert.rejects(withPortableGuard(data,()=>assert.fail('guard was bypassed')),/operation is in progress/);
 });
 assert.equal(await withPortableGuard(data,()=>42),42);
});

test('Windows launcher recovers a reused PID, elects one owner and stops only that owner',{skip:process.platform!=='win32',timeout:60000},async t=>{
 const f=await fixture(t);
 const lockFile=path.join(f.data,'portable-running.json');
 const stopFile=path.join(f.data,'portable-stop.json');
 const unrelated=f.run('-e','setInterval(()=>{},1000)');
 await fs.writeFile(lockFile,JSON.stringify({...legacy,pid:unrelated.child.pid,root:f.app,at:'2000-01-01T00:00:00.000Z'}));
 const stale=f.control('status');
 assert.equal(await stale.done,0,stale.stderr);
 assert.equal(JSON.parse(stale.stdout).ownership,'stale');
 const noOwnerStop=f.control('stop');
 assert.equal(await noOwnerStop.done,0,noOwnerStop.stderr);
 await assert.rejects(fs.stat(stopFile),{code:'ENOENT'});
 assert.equal(unrelated.child.exitCode,null);

 await fs.writeFile(lockFile,'{"pid":');
 const unverifiedStop=f.control('stop');
 assert.equal(await unverifiedStop.done,1);
 assert.match(unverifiedStop.stderr,/ownership could not be confirmed/);
 await assert.rejects(fs.stat(stopFile),{code:'ENOENT'});
 assert.equal(await fs.readFile(lockFile,'utf8'),'{"pid":');

 // Restore the fixture's legacy lock and contend for the same isolated data directory.
 await fs.writeFile(lockFile,JSON.stringify({...legacy,pid:unrelated.child.pid,root:f.app,at:'2000-01-01T00:00:00.000Z'}));
 const candidates=[f.launch(),f.launch()];
 for(let n=0;n<400&&!candidates.some(p=>p.stdout.includes('fixture ready'));n++)await delay(50);
 const selected=candidates.filter(p=>p.stdout.includes('fixture ready'));
 assert.equal(selected.length,1,candidates.map(p=>p.stderr).join('\n'));
 const [winner]=selected;
 const loser=candidates.find(p=>p!==winner);
 assert.equal(await loser.done,1,loser.stderr);
 assert.match(loser.stderr,/operation is in progress|Stop this data directory/);
 const status=f.control('status');
 assert.equal(await status.done,0,status.stderr);
 const state=JSON.parse(status.stdout);
 assert.equal(state.ownership,'owned');
 assert.equal(state.lock.pid,winner.child.pid);
 assert.equal(state.lock.version,2);

 // A live pre-upgrade launcher remains recognizable and receives its own token.
 const {version,startedAt,executable,...oldOwner}=state.lock;
 await fs.writeFile(lockFile,JSON.stringify(oldOwner));
 const oldStatus=f.control('status');
 assert.equal(await oldStatus.done,0,oldStatus.stderr);
 assert.equal(JSON.parse(oldStatus.stdout).ownership,'owned');

 const stop=f.control('stop');
 assert.equal(await stop.done,0,stop.stderr);
 assert.equal(await winner.done,0,winner.stderr);
 const previous=f.control('status');
 assert.equal(await previous.done,0,previous.stderr);
 assert.equal(JSON.parse(previous.stdout).ownership,'stale');
 const restart=f.launch();
 for(let n=0;n<400&&!restart.stdout.includes('fixture ready');n++)await delay(50);
 assert.match(restart.stdout,/fixture ready/,restart.stderr);
 const restartStop=f.control('stop');
 assert.equal(await restartStop.done,0,restartStop.stderr);
 assert.equal(await restart.done,0,restart.stderr);
 assert.equal(unrelated.child.exitCode,null);
});
