import {inspectHdrWorker} from './hdr-worker.mjs';
import {externalFFmpeg} from './external-ffmpeg.mjs';
// Distribution host only. Playback remains the unchanged compiled server.
import fs from 'node:fs/promises';
import path from 'node:path';
import {claimPortableLock,samePortablePath} from './portable-lock.mjs';
import {fileURLToPath} from 'node:url';
import net from 'node:net';
import dgram from 'node:dgram';

const root=path.dirname(fileURLToPath(import.meta.url));
const manifest=JSON.parse(await fs.readFile(path.join(root,'manifest.json'),'utf8'));
process.env.PT3_BUILD_ID=manifest.buildId??manifest.release;
if(manifest.candidateFeatures?.mpeg2BoundExpansion==='automatic-v1')process.env.PT3_MPEG2_CANDIDATE_AUTO='1';else delete process.env.PT3_MPEG2_CANDIDATE_AUTO;
const config=JSON.parse(await fs.readFile(path.join(root,'launcher.json'),'utf8'));
const data=path.resolve(config.data),logs=path.join(data,'logs');
if(process.argv[2]&&!samePortablePath(process.argv[2],data))throw Error('Launcher data directory changed during startup');
const {token}=await claimPortableLock(data,root);
await fs.mkdir(logs,{recursive:true});
process.env.PT3_DATA_DIR=data;process.env.PT3_LOG_DIR=logs;
process.env.PT3_EXPERIMENTAL_CATALOG_DIR=path.join(data,'experimental-catalog');
process.env.PT3_SHADOW_DIR=path.join(data,'playback-shadow');
const external=await externalFFmpeg(root,config);
process.env.PT3_FFMPEG=external.ffmpeg;
process.env.PT3_FFPROBE=external.ffprobe;
const hdrRuntime=await inspectHdrWorker(root,config,{PT3_FFMPEG:process.env.PT3_FFMPEG},{gpu:true});
process.env.PT3_HDR_FFMPEG=process.env.PT3_FFMPEG;
process.env.PT3_HDR_RUNTIME_DIAGNOSTIC=JSON.stringify(hdrRuntime);
console.log('HDR_RUNTIME '+JSON.stringify(hdrRuntime));
process.env.PATH=external.directory+path.delimiter+path.join(root,'runtime')+path.delimiter+process.env.PATH;
if(config.disableSsdp)process.env.PT3_DISABLE_SSDP='1';else delete process.env.PT3_DISABLE_SSDP;
process.chdir(root);
const settings=JSON.parse(await fs.readFile(path.join(data,'settings.json'),'utf8'));
await new Promise((resolve,reject)=>{const s=net.createServer();s.once('error',reject);s.listen(settings.port,'0.0.0.0',()=>s.close(resolve));});
if(!config.disableSsdp)await new Promise((resolve,reject)=>{const s=dgram.createSocket({type:'udp4',reuseAddr:true});s.once('error',e=>{s.close();reject(e);});s.bind(1900,()=>s.close(resolve));});
const request=path.join(data,'portable-stop.json');
let stopping=false;
const timer=setInterval(async()=>{try{const r=JSON.parse(await fs.readFile(request,'utf8'));if(r.token===token&&!stopping){stopping=true;clearInterval(timer);process.emit('SIGTERM');}}catch{}},300);
timer.unref();
try{await import('./app/src/server.js');}
catch(e){clearInterval(timer);throw e;}
