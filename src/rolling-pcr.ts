import type {PcrWorkControl} from './pcr-work.js';
import {open, type FileHandle} from 'node:fs/promises';
import {inspectTs,PCR_WRAP,readPcr,type PcrIndex,type PcrIndexPoint} from './core.js';
import {packetAt,timeSeekSlice} from './time-seek.js';

const HZ=27000000, N=4096, TS=188;
export const smallRecording=N*TS*2;
async function read(f:FileHandle,start:number,end:number){
 const b=Buffer.allocUnsafe((end-start)*TS);
 for(let n=0;n<b.length;){
  const r=await f.read(b,n,b.length-n,start*TS+n);
  if(!r.bytesRead)throw Error('Recording truncated');
  n+=r.bytesRead;
 }
 return b;
}
function samples(b:Buffer,start:number,pid:number){
 const points:PcrIndexPoint[]=[];
 for(let i=0;i<b.length;i+=TS){
  if(b[i]!==0x47)throw Error('Recording lost TS alignment');
  if((b[i+1]&128)||((b[i+1]&31)*256+b[i+2])!==pid)continue;
  const raw=readPcr(b,i);
  if(raw!==null)points.push({packet:start+i/TS,pcr:raw,unwrappedPcr:raw,discontinuityBefore:false});
 }
 return points;
}
const near=(raw:number,expected:number)=>raw+Math.round((expected-raw)/PCR_WRAP)*PCR_WRAP;

// Request-local only. Never serialize sparse observations as a verified full index.
export async function recordingClock(file:string,size:number,pid?:number,window=N,control?:PcrWorkControl){
 const f=await open(file,'r'),count=Math.floor(size/TS);
 try{

  const sample=async(start:number,end:number)=>{
   control?.check();
   const bytes=await read(f,start,end);
   if(control)await control.charge(bytes.length,'listing-clock');
   return bytes;
  };
  const head=await sample(0,Math.min(count,window));
  if(pid===undefined){
   const t=inspectTs(head);
   if(t.packetSize!==TS||t.syncOffset!==0||t.pcrPid===null)throw Error('Missing aligned recording PCR PID');
   pid=t.pcrPid;
  }
  const points=samples(head,0,pid);
  if(points.length<2)throw Error('Missing starting PCR pair');
  const tail=Math.max(window,count-window);
  // For very long captures sample sparse interior anchors to disambiguate
  // the ~26.5 h PCR modulus. Keep startup I/O bounded even for huge files.
  const stride=Math.max(Math.floor(8*1024**3/TS),Math.ceil(count/32));
  for(let n=stride;n+N<tail;n+=stride){
   const observed=samples(await sample(n,n+N),n,pid);
   if(observed.length>=2)points.push(observed[Math.floor(observed.length/2)]);
  }
  if(tail<count)points.push(...samples(await sample(tail,count),tail,pid));
  if(count>2*window&&points.at(-2)!.packet<tail)throw Error('Missing ending PCR pair');
  // Ignore isolated damaged observations inside either endpoint window.
  for(let i=1;i+1<points.length;){
   const [a,b,c]=points.slice(i-1,i+2);
   const diff=near(c.pcr,a.pcr)-a.pcr,step=near(b.pcr,a.pcr)-a.pcr;
   if(c.packet-a.packet<N&&diff>0&&diff<HZ&&(step<=0||step>=diff))points.splice(i,1);
   else i++;
  }
  if(count>2*window&&(points[1]?.packet>=window||points.at(-2)!.packet<tail))throw Error('Incomplete PCR pairs');
  let offset=0;
  for(let i=1;i<points.length;i++){
   const a=points[i-1],b=points[i];
   if(a.pcr-b.pcr>PCR_WRAP/2)offset+=PCR_WRAP;
   b.unwrappedPcr+=offset;
   if(b.unwrappedPcr<=a.unwrappedPcr)throw Error('Ambiguous endpoint clock');
  }
  const a=points[0],b=points.at(-1)!,durationSeconds=(b.unwrappedPcr-a.unwrappedPcr)/HZ;
  const index:PcrIndex={pid,points,packetCount:count,firstPacket:a.packet,lastPacket:b.packet,
    durationSeconds,averageBitrate:(b.packet-a.packet)*TS*8/durationSeconds,discontinuities:0,invalidIntervals:0};
  return index;
 }finally{await f.close();}
}

// Only called for requested rows with no validated cached duration.
// Increase the endpoint window for sparse PCR or a delayed PMT. Never scan
// between windows to obtain a duration or substitute the EIT scheduled length.
export async function browseClock(file:string,size:number,control?:PcrWorkControl){
 for(const window of [1536,N,8*N]){
  try{return await recordingClock(file,size,undefined,window,control);}
  catch(error){control?.check();if(window===8*N||size<=window*TS)throw error;}
 }
 throw Error('No recording clock');
}

// Resolve both NPT bounds on actual local PCR pairs, including block rounding.
export async function refine(file:string,index:PcrIndex,block:number,header:string,closed:()=>boolean){
 const f=await open(file,'r');
 let p=index.points;
 try{
  const covered=[[0,p.filter(q=>q.packet<N).at(-1)!.packet],
   [p.find(q=>q.packet>=index.packetCount-N)?.packet??index.packetCount,index.packetCount]];
  for(let i=0;i<48;i++){
   const s=timeSeekSlice(index,block,header);
   // Check the requested positions AND rounded wire boundaries. A single
   // Content Packet may span more than an entire probe window.
   const target=[packetAt(index,s.requested.start),packetAt(index,s.requested.end),
    s.firstPacket,s.endPacket].find(n=>!covered.some(([lo,hi])=>lo<=n&&hi>=n));
   if(target===undefined)return;
   if(closed())throw Error('Disconnected');
   const gap=p.findIndex(q=>q.packet>target);
   if(gap<1)throw Error('Seek outside observed PCR pairs');
   const a=p[gap-1],b=p[gap];
   const mid=i%3===2&&b.packet-a.packet>N?Math.floor((a.packet+b.packet)/2):target;
   const start=Math.max(0,mid-N/2),end=Math.min(index.packetCount,start+N);
   const window=samples(await read(f,start,end),start,index.pid);
   if(window.length<2)return;
   covered.push([start===0?0:window[0].packet,end===index.packetCount?end:window.at(-1)!.packet]);
   const seen=new Set(p.map(q=>q.packet));
   const merged=[...p];
   for(const q of window)if(!seen.has(q.packet)){
    q.unwrappedPcr=near(q.pcr,a.unwrappedPcr+(b.unwrappedPcr-a.unwrappedPcr)*(q.packet-a.packet)/(b.packet-a.packet));
    merged.push(q);
   }
   merged.sort((x,y)=>x.packet-y.packet);
   if(merged.some((q,i)=>i&&q.unwrappedPcr<=merged[i-1].unwrappedPcr))return;
   index.points=p=merged;


  }
 }finally{await f.close();}
}

// Hold one block until the next has been scanned. Both ATS and pacing consume
// the same clock. Keep the origin pair and enough history for pipeline queues.
export async function* rollingSource(file:string,index:PcrIndex,start:number,end:number,stats:{bridges:number}){
 const f=await open(file,'r');
 let p=index.points;
 try{
  const prefix=p.filter(q=>q.packet<start);
  index.points=prefix.length<2?p.slice(0,2):[...prefix.slice(0,2),...prefix.slice(Math.max(2,prefix.length-2))];
  const clock=index.points;
  // Avoid pushing a complete lookahead window through the synchronous
  // per-packet converter in a single event-loop turn.
  function* chunks(data:Buffer){
   for(let offset=0;offset<data.length;offset+=TS*320)yield data.subarray(offset,offset+TS*320);
  }
  let pending:Buffer|undefined;
  for(let n=start;n<end+N;n+=N){
   const stop=Math.min(n+N,index.packetCount);
   if(stop<=n)break;
   const data=await read(f,n,stop);
   function add(packet:number,raw?:number){
    const a=clock.at(-2)!,b=clock.at(-1)!;
    if(packet<=b.packet)return;
    const expected=b.unwrappedPcr+(packet-b.packet)*(b.unwrappedPcr-a.unwrappedPcr)/(b.packet-a.packet);
    let ticks=raw===undefined?expected:near(raw+b.unwrappedPcr-b.pcr,expected);
    if(raw===undefined||ticks<=b.unwrappedPcr||Math.abs(ticks-expected)>HZ){
     ticks=Math.round(expected);stats.bridges++;
    }
    clock.push({packet,pcr:raw??(b.pcr+ticks-b.unwrappedPcr)%PCR_WRAP,unwrappedPcr:ticks,discontinuityBefore:false});
   }
   for(const q of samples(data,n,index.pid))add(q.packet,q.pcr);
   if(clock.at(-1)!.packet<n&&stop<index.packetCount)add(n);
   if(pending)yield* chunks(pending);
   pending=n<end?data.subarray(0,(end-n)*TS):undefined;
   let trim=2;
   while(trim+2<clock.length&&clock[trim+2].packet<n-16*N)trim++;
   if(trim>2)clock.splice(2,trim-2);
  }
  if(pending)yield* chunks(pending);
 }finally{await f.close();}
}
