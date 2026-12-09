import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import path from 'node:path';
import {spawn, execFile} from 'node:child_process';
import {once} from 'node:events';
import {promisify} from 'node:util';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';

const kit=path.dirname(import.meta.dirname);
const runtime=path.join(kit,'runtime'), ffmpeg=path.join(runtime,'ffmpeg.exe'), ffprobe=path.join(runtime,'ffprobe.exe');
const execute=promisify(execFile);
const results=await fs.mkdtemp(path.join(kit,'HDR-results-'));
const save=(name,value)=>fs.writeFile(path.join(results,name),JSON.stringify(value,null,2));
const smoke=process.argv.slice(2).includes('--smoke');
const fixtures=JSON.parse(await fs.readFile(path.join(kit,'fixtures','index.json'),'utf8'));
const inputs=fixtures.filter(f=>!smoke||f.smoke).map(f=>({path:path.join(kit,'fixtures',f.file),seek:f.seek}));
const compare=path.join(kit,'tools','compare-hdr-compatibility.mjs');
const manifest=path.join(results,'inputs.json'), comparison=path.join(results,'comparison');
await save('inputs.json',inputs);
const options={windowsHide:true, timeout:120000,maxBuffer:8*1024*1024};
const serial=async(binary,args)=>execute(binary,args,options);
const logs=await fs.open(path.join(results,'comparison-output.log'),'wx');
const child=spawn(process.execPath,[compare,'--inputs',manifest,'--runtime',runtime,'--build',path.join(kit,'app','src'),'--out',comparison],
 {windowsHide:true,stdio:['ignore',logs.fd,logs.fd]});
console.log('Results directory: '+results);
console.log('Running Vulkan probe and paired local HTTP sessions…');
const [exit]=await once(child,'close');
await logs.close();

let http=[];
try{http=JSON.parse(await fs.readFile(path.join(comparison,'http','result.json'),'utf8'));}catch{/* host probe may have failed */}
const report={version:1,smoke,compareExit:exit,host:await readHost(),http:[],generation:[],pixels:[]};
const selected=[];
for(const run of http){
 const rows=await readEvents(run.state);
 const event=name=>rows.findLast(row=>row.message===name)?.detail?.detail?.detail;
 const end=event('JIT_END'), audit=event('HDR_COLOUR_AUDIT_COMPLETE'), executor=event('EXECUTOR_START'), colour=event('HDR_COLOUR_START');
 const term=event('EXECUTOR_EXIT');
 report.http.push({label:run.label,passed:run.passed,error:run.error,reasons:run.reasons,
  videoRate:run.videoRate,decoded:run.decoded,headerMs:run.headerMs,firstByteMs:run.firstByteMs,
  naturalEof:end?.completed,frames:end?.stats?.videoPictures,audioFrames:end?.stats?.audioFrames,
  firstVideoPts:end?.stats?.firstVideoPts,lastVideoPts:end?.stats?.lastVideoPts,firstAudioPts:end?.stats?.firstAudioPts,
  lastAudioFramePts:end?.stats?.lastAudioFramePts,pcrIntervals:end?.stats?.pcrIntervals,maxPcrMs:end?.stats?.maxPcrMs,
  audioClock:end?.audioClock,underruns:end?.underruns,minLead:end?.leadMin,execExit:term?.code,colour:audit,
  route:event('HDR_EXECUTION_ROUTE')?.recipe});
 if(run.label?.includes('-origin-')&&executor?.args)selected.push({label:run.label,executor,colour});
}
for(const run of selected){
 console.log('Measuring unpaced generation and pre-encode pictures: '+run.label);
 try{report.generation.push(await generate(run));}
 catch(error){report.generation.push({label:run.label,error:String(error)});}
 try{report.pixels.push({label:run.label,frames:await pixels(run.colour?.args??run.executor.args)});}
 catch(error){report.pixels.push({label:run.label,error:String(error)});}
}
const pairs=[];
for(const first of report.pixels.filter(row=>row.label.endsWith('-pipe'))){
 const second=report.pixels.find(row=>row.label===first.label.replace(/-pipe$/,'-single-process'));
 const a=first.frames,b=second?.frames;
 pairs.push({input:first.label.replace(/-origin-pipe$/,''),frames:a?.length,
  hashesMatch:!!a&&!!b&&a.length===b.length&&a.every((x,i)=>x.hash===b[i].hash),
  clocksMatch:!!a&&!!b&&a.length===b.length&&a.every((x,i)=>x.pts===b[i].pts&&x.duration===b[i].duration)});
}
report.pixelPairs=pairs;
await save('summary.json',report);
const zip=results+'-return.zip';
const tar=path.join(process.env.SystemRoot??'C:/Windows','System32','tar.exe');
const files=['summary.json','comparison-output.log','inputs.json'];
await serial(tar,['-a','-cf',zip,'-C',results,...files]);
console.log('Return this file: '+zip);
process.exitCode=exit===0&&report.generation.length===selected.length&&report.generation.every(r=>r.passed)&&pairs.every(r=>r.hashesMatch&&r.clocksMatch)?0:1;

async function readHost(){
 try{return JSON.parse(await fs.readFile(path.join(comparison,'host.json'),'utf8'));}
 catch{return undefined;}
}
async function readEvents(state){
 if(!state)return [];
 const log=await fs.readFile(path.join(state,'logs','diagnostics.jsonl'),'utf8').catch(()=> '');
 return log.trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
}
function limited(base,seconds){
 const args=['-benchmark',...base],i=args.indexOf('-t'),vf=args.indexOf('-vf');
 if(i>=0)args[i+1]=String(seconds);
 if(vf>=0)args[vf+1]=args[vf+1].replace(/trim=end=[\d.]+/g,'trim=end='+seconds);
 return args;
}
function start(args,input){
 const process=spawn(ffmpeg,args,{windowsHide:true,stdio:[input,'pipe','pipe']});
 let tail='';
 process.stderr.on('data',b=>tail=(tail+b.toString()).slice(-16000));
 const done=once(process,'close').then(([code])=>{
  const r=/bench: utime=(\S+) stime=(\S+) rtime=(\S+)/.exec(tail);
  return {code,cpuSeconds:r?Number(r[1].replace(/s$/,''))+Number(r[2].replace(/s$/,'')):undefined,
   ...(code!==0?{diagnostic:tail.slice(-3000)}:{})};
 });
 return {process,done};
}
async function generate(run){
 const name=run.label, output=path.join(results,name+'-unpaced.ts'),startTime=performance.now();
 const colour=run.colour&&start(limited(run.colour.args,3),'ignore');
 const encoder=start(limited(run.colour?.nativeArgs??run.executor.args,3),colour?'pipe':'ignore');
 let rawNUTBytes=0;
 const work=[encoder.done,pipeline(encoder.process.stdout,createWriteStream(output,{flags:'wx'}))];
 const timeout=setTimeout(()=>{encoder.process.kill();colour?.process.kill();},120000);
 if(colour)work.push(colour.done,pipeline(colour.process.stdout,new Transform({
  transform(chunk,_encoding,next){rawNUTBytes+=chunk.length;next(null,chunk);}
 }),encoder.process.stdin));
 const observed=await Promise.allSettled(work);
 clearTimeout(timeout);
 const elapsed=(performance.now()-startTime)/1000;
 const processes=observed.filter(r=>r.status==='fulfilled'&&r.value&&typeof r.value==='object').map(r=>r.value);
 const metadata=JSON.parse((await serial(ffprobe,['-v','error','-count_frames','-show_entries',
  'stream=codec_type,nb_read_frames:format=duration','-of','json',output])).stdout);
 const stderr=observed.filter(r=>r.status==='rejected').map(r=>String(r.reason));
 return {label:name,elapsed,rawNUTBytes,processes,metadata,stderr,passed:!stderr.length&&processes.every(p=>p.code===0)&&
   metadata.streams.some(s=>s.codec_type==='video'&&Number(s.nb_read_frames)>0)};
}
async function pixels(base){
 const vf=base.indexOf('-vf'),input=base.indexOf('-i');
 assert(vf>0&&input>0);
 const filter=base[vf+1].replace(/trim=end=[\d.]+/g,'trim=end=0.8');
 const {stdout}=await serial(ffmpeg,['-loglevel','error',...base.slice(0,input+2),'-map','0:v:0','-an',
  '-vf',filter,'-c:v','rawvideo','-pix_fmt','yuv420p','-enc_time_base:v','1/90000','-fps_mode','passthrough','-f','framehash','-hash','sha256','pipe:1']);
 const rows=stdout.trim().split(/\r?\n/).filter(line=>line&&!line.startsWith('#')).map(line=>{
  const [stream,dts,pts,duration,size,hash]=line.split(',').map(x=>x.trim());
  assert.equal(stream,'0');return {dts,pts,duration,size,hash};
 });
 assert(rows.length>0,'No pre-encode pixels');
 return rows;
}
