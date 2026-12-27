import type {HdrNormalizationPlan} from './hdr-normalization.js';
import {HDR_VT_RECIPE,HDR_AMF_RECIPE,HDR_VULKAN_RECIPE,type HdrAcceleration} from './hdr-jit-pipeline.js';

const enums=[
 new Set(['tv','pc','unknown']),
 new Set(['gbr','bt709','fcc','bt470bg','smpte170m','smpte240m','ycgco','bt2020nc','bt2020c','smpte2085','chroma-derived-nc','chroma-derived-c','ictcp','ipt-c2','ycgco-re','ycgco-ro','unknown']),
 new Set(['bt709','bt470m','bt470bg','smpte170m','smpte240m','film','bt2020','smpte428','smpte431','smpte432','jedec-p22','ebu3213','unknown']),
 new Set(['bt709','gamma22','gamma28','smpte170m','smpte240m','linear','log','log_sqrt','iec61966-2-4','bt1361e','iec61966-2-1','bt2020-10','bt2020-12','smpte2084','smpte428','arib-std-b67','unknown']),
];
const colourLine=/^color_range:([a-z0-9_-]+)\s+color_space:([a-z0-9_-]+)(?:\s+color_primaries:([a-z0-9_-]+)\s+color_trc:([a-z0-9_-]+))?$/;
const colourContinuation=/^color_primaries:([a-z0-9_-]+)\s+color_trc:([a-z0-9_-]+)$/;
const showinfo=/^\[(Parsed_showinfo_\d+ @ (?:0x)?[a-fA-F\d]+)\]\s+(.*)$/;
const frameLine=/^n:\s*(\d+)\s+pts:\s*\S+.*?\bfmt:([a-zA-Z0-9_]+)\s+.*?\bs:(\d+)x(\d+)\s+i:[PTB]\s+iskey:[01]\s+type:[A-Z?]\s*$/;
const knownFormat=/^(?:yuvj?\d+p(?:\d+(?:le|be))?|p0[01]0le|nv12|vulkan|d3d11|cuda|amf)$/;
const MAX_UNVERIFIED_OUTPUT_SECONDS=5;

export type HdrObservation='normal'|'abnormal'|'indeterminate';

interface Frame { context:string; ordinal:number; format:string; width:number; height:number; colour?:string[]; }

/** showinfo is evidence, not a wire protocol. Each record belongs to one
 * decoded frame and filter instance. Never recover values by editing tokens. */
export class HdrDecodedAudit {
 private frame?:Frame;
 private context?:string;
 private ordinal=-1;
 private pendingMismatch?:string;
 private lastConfirmedOutput=0;
 private seenOutput=0;
 private expectedColour:string[];
 private expectedGeometry:string;
 private terminal?:Error;
 private counts={normal:0,abnormal:0,indeterminate:0};
 private degraded=false;

 constructor(plan:HdrNormalizationPlan,acceleration?:HdrAcceleration,
  private readonly observe?:(event:'indeterminate'|'recovered',counts:Readonly<typeof this.counts>)=>void){
  const resized=acceleration===HDR_AMF_RECIPE;
  const format=resized||acceleration===HDR_VT_RECIPE?'p010le':acceleration===HDR_VULKAN_RECIPE?'vulkan':'yuv420p10le';
  this.expectedGeometry=format+' '+(resized?plan.fitWidth:plan.input.width)+'x'+(resized?plan.fitHeight:plan.input.height);
  this.expectedColour=['tv','bt2020nc','bt2020',plan.input.transfer];
 }

 push(line:string,complete=true){
  const parsed=complete?showinfo.exec(line):null;
  if(!parsed){
   // Another writer may intervene between portions of a record. Discard a
   // partially collected record rather than attributing the remainder.
   if(!complete||this.frame?.colour)this.discardFrame();
   return;
  }
  const [,context,body]=parsed;
  const header=frameLine.exec(body);
  if(header){
   this.discardFrame();
   const ordinal=Number(header[1]);
   if(context!==this.context){
    if(ordinal!==0){this.record('indeterminate');return;}
    this.context=context;
    this.ordinal=-1;
   }
   if(ordinal!==this.ordinal+1){
    this.ordinal=ordinal;
    this.record('indeterminate');
    return;
   }
   this.ordinal=ordinal;
   this.frame={context,ordinal,format:header[2],width:+header[3],height:+header[4]};
   return;
  }
  if(!this.frame)return;
  if(context!==this.frame.context){this.discardFrame();return;}
  if(this.frame.colour){
   const rest=colourContinuation.exec(body);
   if(rest){this.classify([...this.frame.colour,...rest.slice(1)]);return;}
  }else{
   const colour=colourLine.exec(body);
   if(colour){
    if(colour[3]!==undefined){this.classify(colour.slice(1));return;}
    this.frame.colour=colour.slice(1,3);
    return;
   }
  }
  this.discardFrame();
 }

 private classify(values:string[]){
  const frame=this.frame!;
  this.frame=undefined;
  if(!values.every((value,i)=>enums[i].has(value))||!knownFormat.test(frame.format)){
   this.record('indeterminate');
   return;
  }
  const geometry=frame.format+' '+frame.width+'x'+frame.height;
  if(geometry===this.expectedGeometry&&values.every((value,i)=>value===this.expectedColour[i])){
   this.record('normal');
   return;
  }
  this.record('abnormal',[geometry,...values].join(' / '));
 }

 private discardFrame(){
  if(this.frame){this.frame=undefined;this.record('indeterminate');}
 }

 private record(result:HdrObservation,detail?:string){
  this.counts[result]++;
  if(result==='normal'){
   this.lastConfirmedOutput=this.seenOutput;
   if(this.degraded)this.observe?.('recovered',this.summary());
   this.degraded=false;
  }else if(!this.degraded){
   this.degraded=true;
   this.observe?.('indeterminate',this.summary());
  }
  if(result==='abnormal'&&detail===this.pendingMismatch){
   this.terminal??=Error('Confirmed HDR decoded colour or geometry mismatch: '+detail);
   throw this.terminal;
  }
  this.pendingMismatch=result==='abnormal'?detail:undefined;
 }

 /** Pace the grace budget by delivered media, also when stderr is silent. */
 checkOutput(mediaSeconds:number,starting=false){
  if(this.terminal)throw this.terminal;
  this.seenOutput=mediaSeconds;
  if(starting&&!this.counts.normal)throw Error('HDR colour audit unavailable at startup');
  if(mediaSeconds-this.lastConfirmedOutput>MAX_UNVERIFIED_OUTPUT_SECONDS)
   throw Error('HDR colour audit unavailable for more than 5 seconds of output');
 }

 finish(){
  this.discardFrame();
  this.checkOutput(this.seenOutput,true);
  return this.summary();
 }

 summary(){return {...this.counts};}
}
