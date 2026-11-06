import assert from 'node:assert/strict';
/** Exact pixel conversion used by the receiver-tested normalized capture.
 * This is not a tag rewrite and is only selected for the validated MPEG-2 target. */
export const MPEG2_COLOR_FILTER='colorspace=iall=smpte240m:irange=pc:all=bt709:range=tv:format=yuv420p:fast=0:dither=fsb';
const knownNumber=(v:unknown)=> (typeof v==='number'||typeof v==='string'&&v.trim()!=='')&&Number.isFinite(Number(v));
const sdr = {bt709:1, bt470bg:5, smpte170m:6, smpte240m:7} as const;
type ColorField = keyof typeof sdr | 'unspecified';
type Color = {space:ColorField; transfer:ColorField; primaries:ColorField; range:'pc'|'tv'};
const bt709:Color = {space:'bt709',transfer:'bt709',primaries:'bt709',range:'tv'};
const historicalColor:Color = {space:'smpte240m',transfer:'smpte240m',primaries:'smpte240m',range:'pc'};
const historicalPlan={input:historicalColor,output:bt709,filter:MPEG2_COLOR_FILTER};
type ColorPlan = {input:Color;output:Color;filter?:string};
function colorField(value:unknown):ColorField|undefined {
 if(value===undefined||value==='unknown'||value==='unspecified')return 'unspecified';
 if(typeof value==='string'&&Object.hasOwn(sdr,value))return value as keyof typeof sdr;
}
/** Color decisions use stream facts only. Partial limited-range SDR signaling
 * can be carried through without supplying the missing RGB conversion inputs. */
export function mpeg2ColorPlan(probe:any):ColorPlan|undefined {
 const video=probe?.streams?.filter((s:any)=>s.codec_type==='video')??[],v=video[0];
 if(video.length!==1||!['yuv420p','yuvj420p'].includes(v.pix_fmt)||
   !['pc','tv'].includes(v.color_range)||v.pix_fmt==='yuvj420p'&&v.color_range!=='pc'||
   v.bits_per_raw_sample!==undefined&&Number(v.bits_per_raw_sample)!==8||
   v.side_data_list!==undefined&&(!Array.isArray(v.side_data_list)||v.side_data_list.length!==0))return;
 const space=colorField(v.color_space),transfer=colorField(v.color_transfer),primaries=colorField(v.color_primaries);
 if(!space||!transfer||!primaries)return;
 const range=v.color_range as Color['range'];
 if(range!=='pc'&&![space,transfer,primaries].includes('smpte240m'))return;
 const input={space,transfer,primaries,range};
 if([space,transfer,primaries].includes('unspecified')){
  if(range==='tv')return {input,output:input};
  return;
 }
 if(range==='pc'&&[space,transfer,primaries].every(v=>v==='smpte240m'))return historicalPlan;
 return {input,output:bt709,filter:`colorspace=ispace=${space}:itrc=${transfer}:iprimaries=${primaries}:irange=${range}:all=bt709:range=tv:format=yuv420p:fast=0:dither=fsb`};
}

export function mpeg2ColorCodes(output:Color) {
 const code=(v:ColorField)=>v==='unspecified'?2:sdr[v];
 return [code(output.primaries),code(output.transfer),code(output.space)];
}

/** Preserves the original bounded two-track receiver-tested admission. */
export function mpeg2ColorInput(p:any){
 const s=p?.streams??[],v=s.filter((x:any)=>x.codec_type==='video'),a=s.filter((x:any)=>x.codec_type==='audio'),x=v[0],duration=Number(p?.format?.duration);
 if(v.length!==1||a.length!==2||!s.every((x:any)=>Number.isSafeInteger(x.index)&&x.index>=0)||new Set(s.map((x:any)=>x.index)).size!==s.length||!Number.isFinite(duration)||duration<=0)return false;
 if(!String(p?.format?.format_name??'').split(',').includes('mp4')||x.codec_name!=='h264'||!['Main','High'].includes(x.profile)||!Number.isFinite(Number(x.level))||x.level<=0||x.level>41||x.field_order!=='progressive'||x.disposition?.attached_pic)return false;
 if(![x.width,x.height].every((n:number)=>Number.isSafeInteger(n)&&n>0&&n%2===0)||x.width>1920||x.height>1080||!['yuv420p','yuvj420p'].includes(x.pix_fmt)||x.color_range!=='pc'||![x.color_space,x.color_transfer,x.color_primaries].every(c=>c==='smpte240m'))return false;
 if((x.bits_per_raw_sample!==undefined&&Number(x.bits_per_raw_sample)!==8)||(x.side_data_list!==undefined&&(!Array.isArray(x.side_data_list)||x.side_data_list.length!==0)))return false;
 const [n,d]=String(x.avg_frame_rate).split('/').map(Number),[tn,td]=String(x.time_base).split('/').map(Number);if(!Number.isFinite(n/d)||Math.abs(n/d-24000/1001)>.001||!Number.isFinite(tn/td)||!(tn>0&&td>0)||!knownNumber(x.start_time)||Math.abs(Number(x.start_time))>.003)return false;
 return a.every((s:any)=>s.codec_name==='aac'&&s.profile==='LC'&&s.channels===2&&s.channel_layout==='stereo'&&Number(s.sample_rate)===48000&&s.time_base==='1/48000'&&knownNumber(s.start_time)&&Math.abs(Number(s.start_time))<=.003&&Number.isFinite(Number(s.duration))&&Number(s.duration)>0&&Math.abs(Number(s.duration)-duration)<=.064);
}
export function normalizedMpeg2Arguments(original:readonly string[],plan:ColorPlan=historicalPlan){
 const args=[...original],i=args.indexOf('-vf');if(i<0)throw Error('MPEG-2 video filter missing');
 assert.ok(args[i+1].startsWith('showinfo=checksum=0,'),'Expected pre-CFR input observer');
 if(plan.filter)args[i+1]=args[i+1].replace('showinfo=checksum=0,','showinfo=checksum=0,'+plan.filter+',');
 const {primaries,transfer,space,range}=plan.output;
 args.splice(args.indexOf('-c:v'),0,'-color_primaries',primaries,'-color_trc',transfer,'-colorspace',space,'-color_range',range);
 return plan.filter?['-nostats','-filter_threads','1',...args]:['-nostats',...args];
}

/** Observe actual decoder output before the conversion can override its tags/format. */
export class Mpeg2ColorDecodedAudit {
 frames=0;colors=0;
 private readonly fields=new Set<string>();
 constructor(private readonly width:number,private readonly height:number,private readonly plan:ColorPlan=historicalPlan){}
 push(line:string){
  const {range,space,primaries,transfer}=this.plan.input;
  const expected={range,space,primaries,trc:transfer};
  // showinfo writes one colour field at a time. Audio log records can
  // interrupt those fields and terminate the physical stderr line.
  for(const record of line.split(/(?=n:\s*\d+\s+pts:)/)){
   if(/^n:\s*\d+\s+pts:/.test(record)&&/\bs:\d+x\d+\b/.test(record)){
    assert.equal(this.frames,this.colors,'Missing decoded colour record');
    const m=/\bfmt:(\S+).*?\bs:(\d+)x(\d+)\s+i:([PTB])/.exec(record);
    assert.ok(m&&(m[1]==='yuv420p'||m[1]==='yuvj420p'&&range==='pc')&&Number(m[2])===this.width&&Number(m[3])===this.height&&m[4]==='P','Decoded normalized input disagrees with inspected geometry/format');
    this.frames++;
   }
   for(const [,key,actual] of record.matchAll(/\bcolor_(range|space|primaries|trc):(\S+)/g)){
    assert.ok(this.frames===this.colors+1&&!this.fields.has(key),'Unexpected decoded colour record');
    const value=expected[key as keyof typeof expected];
    assert.ok(actual===value||value==='unspecified'&&actual==='unknown','Decoded normalized input disagrees with inspected color_'+key);
    this.fields.add(key);
    if(this.fields.size===4){this.colors++;this.fields.clear();}
   }
  }
 }
 finish(){assert.ok(this.frames>0&&this.frames===this.colors,'Incomplete decoded colour audit');}
}

/** Ordinary MPEG-2 must not silently inherit unsafe facts discovered after the header probe. */
export class Mpeg2DecodedSafetyAudit {
 frames=0;
 push(line:string){
  for(const record of line.split(/(?=\bn:\s*\d+\s+pts:)/)){if(!/^n:\s*\d+\s+pts:/.test(record)||! /\bs:\d+x\d+\b/.test(record))continue;assert.equal(/\bfmt:(\S+)/.exec(record)?.[1],'yuv420p','MPEG-2 decoded pixel format changed outside inspected scope');this.frames++;}
  assert.ok(!/\bcolor_range:pc|\bcolor_(?:space|primaries|trc):(?:smpte240m|bt2020\w*|smpte2084|arib-std-b67)/.test(line),'MPEG-2 decoded colour changed outside ordinary SDR scope');
 }
 finish(){assert.ok(this.frames>0,'Missing ordinary MPEG-2 decoded frame audit');}
}
