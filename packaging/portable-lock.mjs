import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {promisify} from 'node:util';
import {DatabaseSync} from 'node:sqlite';

const exec=promisify(execFile);
const lockPath=data=>path.join(data,'portable-running.json');
export const samePortablePath=(a,b)=>typeof a==='string'&&typeof b==='string'&&
 (process.platform==='win32'?path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase():path.resolve(a)===path.resolve(b));

export function pidPresent(pid){
 if(!Number.isSafeInteger(pid)||pid<=0)return false;
 try{process.kill(pid,0);return true;}catch(error){return error.code!=='ESRCH';}
}

/** undefined means confirmed absent, null means the process could not be inspected. */
export async function portableProcess(pid){
 if(!pidPresent(pid))return undefined;
 if(process.platform!=='win32')return null;
 const powershell=path.join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
 const script=`$ErrorActionPreference='Stop'; $p=Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; if($p){[Console]::OutputEncoding=[Text.Encoding]::UTF8; [pscustomobject]@{startedAt=$p.CreationDate.ToUniversalTime().ToString('o'); executable=$p.ExecutablePath; commandLine=$p.CommandLine}|ConvertTo-Json -Compress}`;
 try{
  const {stdout}=await exec(powershell,['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:8000,maxBuffer:32768});
  return stdout.trim()?JSON.parse(stdout):pidPresent(pid)?null:undefined;
 }catch{return pidPresent(pid)?null:undefined;}
}

function launcherArgument(commandLine){
 // The portable launcher is the first argument following the executable.
 const match=/^\s*(?:"[^"]+"|\S+)\s+(?:"([^"]+)"|(\S+))(?:\s|$)/.exec(commandLine??'');
 return match?.[1]??match?.[2];
}

export async function inspectPortableOwner(lock,lookup=portableProcess){
 if(!lock||!Number.isSafeInteger(lock.pid)||lock.pid<=0||typeof lock.token!=='string'||!lock.token||
    typeof lock.root!=='string'||!path.isAbsolute(lock.root)||
    (lock.machine!==undefined&&lock.machine!==os.hostname())||(lock.version!==undefined&&lock.version!==2))return 'unknown';
 const p=await lookup(lock.pid);
 if(p===undefined)return 'stale';
 if(!p)return 'unknown';
 const launch=launcherArgument(p.commandLine);
 const isLauncher=launch&&path.isAbsolute(launch)&&samePortablePath(launch,path.join(lock.root,'launch.mjs'));
 if(lock.version===2){
  if(!Number.isFinite(Date.parse(lock.startedAt))||typeof lock.executable!=='string'||!path.isAbsolute(lock.executable))return 'unknown';
  if(Number.isFinite(Date.parse(p.startedAt))&&p.startedAt!==lock.startedAt)return 'stale';
  if(p.executable&&!samePortablePath(p.executable,lock.executable))return 'stale';
  return isLauncher&&p.startedAt===lock.startedAt&&samePortablePath(p.executable,lock.executable)?'owned':'unknown';
 }
 const started=Date.parse(p.startedAt),written=Date.parse(lock.at);
 if(Number.isFinite(started)&&Number.isFinite(written)&&started>written)return 'stale';
 const node=p.executable&&path.basename(p.executable).toLowerCase()==='node.exe';
 if(p.executable&&!node)return 'stale';
 if(node&&launch&&path.isAbsolute(launch)&&!samePortablePath(launch,path.join(lock.root,'launch.mjs')))return 'stale';
 return node&&isLauncher&&Number.isFinite(started)&&Number.isFinite(written)?'owned':'unknown';
}

export async function readPortableState(data){
 let lock;
 try{lock=JSON.parse(await fs.readFile(lockPath(data),'utf8'));}
 catch(error){return {data,running:false,ownership:error.code==='ENOENT'?'none':'unknown'};}
 const ownership=await inspectPortableOwner(lock);
 return {data,lock,running:ownership==='owned',ownership};
}

/** A local SQLite write lock is released by the OS even if the process crashes. */
export async function withPortableGuard(data,job){
 if(process.platform==='win32'&&data.startsWith('\\\\'))throw Error('Portable application data must be local');
 await fs.mkdir(data,{recursive:true});
 const guard=new DatabaseSync(path.join(data,'portable-guard.sqlite'),{timeout:0});
 try{
  try{guard.exec('BEGIN IMMEDIATE');}
  catch(error){if(error.errcode===5||error.errcode===6)throw Error('Another portable operation is in progress');throw error;}
  return await job();
 }finally{guard.close();}
}

export function assertPortableOffline(state){
 if(state.ownership==='owned')throw Error('Stop this data directory before starting, setup, import or backup.');
 if(state.ownership==='unknown')throw Error('Portable lock ownership could not be confirmed. Check the launcher and process before retrying.');
}

export async function claimPortableLock(data,root){
 const own=await portableProcess(process.pid);
 if(!own?.startedAt||!samePortablePath(own.executable,process.execPath))throw Error('Cannot establish portable launcher process identity');
 return withPortableGuard(data,async()=>{
  const state=await readPortableState(data);
  assertPortableOffline(state);
  const filename=lockPath(data);
  if(state.ownership==='stale')await fs.unlink(filename);
  const lock={version:2,pid:process.pid,token:randomUUID(),root,machine:os.hostname(),at:new Date().toISOString(),
   startedAt:own.startedAt,executable:own.executable};
  const file=await fs.open(filename,'wx');
  try{await file.writeFile(JSON.stringify(lock));}finally{await file.close();}
  return lock;
 });
}
