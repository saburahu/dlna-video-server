import assert from 'node:assert/strict';
import {test} from 'node:test';
import {FfmpegLogLines} from '../src/ffmpeg-log-lines.js';
import {HdrDecodedAudit} from '../src/hdr-decoded-audit.js';
import {HDR_AMF_RECIPE,HDR_VULKAN_RECIPE} from '../src/hdr-jit-pipeline.js';
import type {HdrNormalizationPlan} from '../src/hdr-normalization.js';

const plan={input:{width:3840,height:2160,transfer:'arib-std-b67'},fitWidth:1920,fitHeight:1080} as HdrNormalizationPlan;
const prefix='[Parsed_showinfo_1 @ 00000000] ';
const other='[Parsed_showinfo_1 @ 01234567] ';
const audio='[ashowinfo @ 89abcdef] n:0 pts:3 fmt:fltp';
const header=(ordinal:number,format='vulkan',size='3840x2160')=>prefix+'n: '+ordinal+' pts: 44 pts_time:0.04 fmt:'+format+' cl:left sar:1/1 s:'+size+' i:P iskey:0 type:P';
const first='color_range:tv color_space:bt2020nc';
const second='color_primaries:bt2020 color_trc:arib-std-b67';
const normal=prefix+first+' '+second;
const good=(audit:HdrDecodedAudit,n:number)=>{audit.push(header(n));audit.push(normal);};

test('HDR accepts video-bound records across arbitrary stderr chunks and CR/LF boundaries',()=>{
 const text=header(0)+'\r\n'+normal+'\r'+header(1)+'\n'+prefix+first+'\r\n'+prefix+second+'\n'+audio+'\r\n';
 const raw=Buffer.from(text);
 for(let split=0;split<=raw.length;split++){
  const audit=new HdrDecodedAudit(plan,HDR_VULKAN_RECIPE),lines=new FfmpegLogLines((line,complete)=>audit.push(line,complete));
  lines.push(raw.subarray(0,split));lines.push(raw.subarray(split));lines.finish();
  audit.checkOutput(0,true);
  assert.deepEqual(audit.finish(),{normal:2,abnormal:0,indeterminate:0});
 }
 const got:Array<[string,boolean]>=[];
 const lines=new FfmpegLogLines((...line)=>got.push(line),20);
 for(const byte of Buffer.from('断片\r\n'+'.'.repeat(21)+'\n有効\r未完'))lines.push(Buffer.from([byte]));
 lines.finish();
 assert.deepEqual(got,[['断片',true],['',false],['有効',true],['未完',false]]);
});

test('rc.1, rc.4 and arbitrary log contamination remain indeterminate and recover',()=>{
 const variants=[
  prefix+'color_range:tvframe color_space:bt2020nc '+second,
  prefix+'color_range:tvframe=6428 fps=59\r'+prefix+' color_space:bt2020nc '+second,
  normal.replace('bt2020nc','bt2020nc0515'),
  normal.replace('bt2020nc','bt2020nc^junk'),
  normal.replace('bt2020nc','bt2020nc-bogus'),
  normal+' unrelated',
  prefix+first+' ['+audio+'] '+second,
 ];
 for(const line of variants){
  const audit=new HdrDecodedAudit(plan,HDR_VULKAN_RECIPE),framer=new FfmpegLogLines((line,complete)=>audit.push(line,complete));
  good(audit,0);
  framer.push(Buffer.from(header(1)+'\n'+line+'\n'+header(2)+'\n'+normal+'\n'));framer.finish();
  assert.deepEqual(audit.finish(),{normal:2,abnormal:0,indeterminate:1});
 }
});

test('incomplete records cannot borrow fields from another writer, frame or filter',()=>{
 const audit=new HdrDecodedAudit(plan,HDR_VULKAN_RECIPE);
 good(audit,0);
 audit.push(header(1));audit.push(prefix+first);audit.push(audio);audit.push(prefix+second);
 audit.push(header(2));audit.push(prefix+first);audit.push(other+second);
 audit.push(header(3));audit.push(prefix+first);
 audit.push(header(4));audit.push(prefix+second);
 good(audit,5);
 audit.push(header(6));audit.push(normal,false);
 assert.deepEqual(audit.finish(),{normal:2,abnormal:0,indeterminate:5});
});

test('complete but contradictory AVFrame values and explicit unknowns are confirmed separately from corruption',()=>{
 for(const invalid of [
  normal.replace('color_space:bt2020nc','color_space:bt709'),
  normal.replace('color_trc:arib-std-b67','color_trc:unknown'),
  normal.replace('color_range:tv','color_range:pc'),
 ]){
  const audit=new HdrDecodedAudit(plan,HDR_VULKAN_RECIPE);
  good(audit,0);
  audit.push(header(1));audit.push(invalid);
  assert.equal(audit.summary().abnormal,1);
  audit.push(header(2));
  assert.throws(()=>audit.push(invalid),/Confirmed HDR decoded colour/);
 }
 const recovering=new HdrDecodedAudit(plan,HDR_VULKAN_RECIPE);
 recovering.push(header(0));recovering.push(normal.replace('arib-std-b67','smpte2084'));
 good(recovering,1);
 assert.deepEqual(recovering.finish(),{normal:1,abnormal:1,indeterminate:0});
 const geometry=new HdrDecodedAudit(plan,HDR_AMF_RECIPE);
 geometry.push(header(0,'p010le','1920x1080'));geometry.push(normal);
 geometry.push(header(1));geometry.push(normal);geometry.push(header(2));
 assert.throws(()=>geometry.push(normal),/geometry mismatch/);
});

test('absent opening evidence and sustained loss fail closed independently from a colour mismatch',()=>{
 const startup=new HdrDecodedAudit(plan,HDR_VULKAN_RECIPE);
 startup.push(header(0));
 assert.throws(()=>startup.checkOutput(1,true),/unavailable at startup/);
 const runtime=new HdrDecodedAudit(plan,HDR_VULKAN_RECIPE);
 good(runtime,0);runtime.checkOutput(0,true);
 runtime.push(header(1));runtime.push(prefix+'color_range:tv');
 runtime.checkOutput(4);
 good(runtime,2);runtime.checkOutput(8);
 assert.throws(()=>runtime.checkOutput(10),/unavailable for more than 5 seconds/);
 assert.equal(runtime.summary().abnormal,0);
});

test('hex-prefixed showinfo contexts preserve frame ownership and colour checks',()=>{
 const audit=new HdrDecodedAudit(plan);
 const mac='[Parsed_showinfo_2 @ 0x7746c0b6c0] ';
 audit.push(header(0,'yuv420p10le').replace(prefix,mac));
 audit.push(mac+first+' '+second);
 audit.push(header(1,'yuv420p10le').replace(prefix,mac));
 audit.push(mac.replace('c0]','c1]')+first+' '+second);
 assert.deepEqual(audit.finish(),{normal:1,abnormal:0,indeterminate:1});
});

import {HDR_VT_RECIPE} from '../src/hdr-jit-pipeline.js';
test('VideoToolbox colour evidence requires original dimensions and P010',()=>{
 const audit=new HdrDecodedAudit(plan,HDR_VT_RECIPE);
 audit.push(header(0,'p010le'));audit.push(prefix+first+' '+second);
 assert.equal(audit.finish().normal,1);
 const wrong=new HdrDecodedAudit(plan,HDR_VT_RECIPE);
 wrong.push(header(0,'p010le','1920x1080'));
 wrong.push(prefix+first+" "+second);assert.equal(wrong.summary().abnormal,1);
 wrong.push(header(1,"p010le","1920x1080"));
 assert.throws(()=>wrong.push(prefix+first+' '+second));
});
