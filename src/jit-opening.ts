import type {ServerResponse} from 'node:http';
import type {JitBlock} from './jit-stream.js';
import {waitJitDrain} from './jit-cancellation.js';

// One replay per encoder. Retain only already audited, paced JP blocks.
// The producer pauses at the next block while the receiver reconnects.
export const openings=new WeakMap<ServerResponse,JitOpening>();
export class JitOpening {
 private blocks:JitBlock[]=[];
 private size=0;
 private used=false;
 private pending?:Promise<ServerResponse|undefined>;
 private wake?:(r?:ServerResponse)=>void;
 private timer?:NodeJS.Timeout;
 private deadline=0;
 private target?:ServerResponse;
 private stop?:()=>void;
 constructor(readonly generation:number,readonly identity:string,private graceMs=1500){}
 get waiting(){return !!this.wake&&performance.now()<this.deadline;}
 remember(block:JitBlock){
  if(this.used)return;
  if(block.mediaSeconds>3||this.size+block.bytes.length>5*1024*1024){
   this.used=true;this.blocks=[];return;
  }
  this.blocks.push(block);this.size+=block.bytes.length;
 }
 hold(stop:()=>void){
  if(this.used||!this.size)return false;
  this.used=true;this.stop=stop;
  this.deadline=performance.now()+this.graceMs;
  this.pending=new Promise(resolve=>{this.wake=resolve});
  this.timer=setTimeout(()=>this.cancel(),this.graceMs);
  this.timer.unref();
  return true;
 }
 attach(res:ServerResponse){
  if(!this.waiting||res.destroyed)return false;
  clearTimeout(this.timer);
  this.target=res;
  this.wake!(res);this.wake=undefined;
  return true;
 }
 cancel(){
  clearTimeout(this.timer);this.used=true;
  this.wake?.();this.wake=undefined;
  this.stop?.();this.stop=undefined;
  if(!this.target?.writableEnded)this.target?.destroy();
  this.blocks=[];
 }
 async resume(){
  const res=await this.pending;
  if(!res||res.destroyed)throw Error('No opening retry');
  return res;
 }
 async replay(res:ServerResponse,leadMs:number){
  const start=performance.now();
  for(const b of this.blocks){
   const wait=b.mediaSeconds*1000-leadMs-(performance.now()-start);
   if(wait>1)await new Promise(r=>setTimeout(r,wait));
   if(res.destroyed)throw Error('Replay disconnected');
   if(!res.write(b.bytes))await waitJitDrain(res);
  }
  this.blocks=[];
  return {start,bytes:this.size};
 }
}
