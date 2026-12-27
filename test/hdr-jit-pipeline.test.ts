import {hardwareVideoInputArguments,sdrHardwareArguments,sdrResizeTrialSurface} from '../src/video-processing-stage.js';
import test from 'node:test';import assert from 'node:assert/strict';
import {hdrExecutionRoute,hdrHostCapability,hdrNormalizationPlan,hdrSpatialFilter,selectHdrAmf,selectHdrAcceleration} from '../src/hdr-normalization.js';
import {HDR_AMF_RECIPE,HDR_VULKAN_RECIPE,hdrAmfArguments,hdrVulkanArguments,hdrPipelineArguments} from '../src/hdr-jit-pipeline.js';
import {jitArguments} from '../src/jit-stream.js';import {COMMON_AVC_CFR} from '../src/compatible-container-cfr.js';
const probe={streams:[{codec_type:'video',codec_name:'hevc',profile:'Main 10',pix_fmt:'yuv420p10le',width:3840,height:2160,sample_aspect_ratio:'1:1',field_order:'progressive',r_frame_rate:'24000/1001',avg_frame_rate:'24000/1001',color_range:'tv',color_space:'bt2020nc',color_primaries:'bt2020',color_transfer:'arib-std-b67'},{codec_type:'audio',codec_name:'aac',profile:'LC',channels:2,channel_layout:'stereo',sample_rate:'48000'}]};
test('v2 colour policy is fixed, static and separate from SDR recipes',()=>{const p=hdrNormalizationPlan(probe)!;assert.equal(p.version,'hlg1000-sdr203-bt2446a-v2a');assert.equal(p.targetNits,203);const f=hdrSpatialFilter(p);for(const term of['tonemapping=bt.2446a','gamut_mode=perceptual','peak_detect=0','apply_dolbyvision=0','contrast_recovery=0','range=tv'])assert(f.includes(term));const normal=jitArguments('source.mov',2989,10,undefined,undefined,undefined,{receiverCfr:COMMON_AVC_CFR});assert(!normal.join(' ').includes('libplacebo'));});
test('raw SDR NUT preserves selected PTS and native original-audio clock without a frame-number reset',()=>{const p=hdrNormalizationPlan(probe)!,args=jitArguments('source.mov',2989,10,undefined,undefined,undefined,{receiverCfr:COMMON_AVC_CFR,hdrNormalization:p}),job=hdrPipelineArguments(args),vf=job.colour[job.colour.indexOf('-vf')+1];assert(vf.indexOf('showinfo')<vf.indexOf('fps='));assert(vf.indexOf('fps=')<vf.indexOf('libplacebo'));assert(!vf.includes('setpts='));assert.equal(job.colour[job.colour.indexOf('-f')+1],'nut');assert.equal(job.colour[job.colour.indexOf('-enc_time_base:v')+1],'1/90000');assert(job.colour.includes('-an'));assert(job.native.includes('pipe:0')&&job.native.includes('source.mov')&&job.native.includes('1:a:0'));assert(job.native[job.native.indexOf('-vf')+1].startsWith('setparams='));for(const k of['-af','-c:a','-ar','-b:a','-x264-params','-muxrate','-output_ts_offset'])assert.equal(job.native[job.native.indexOf(k)+1],args[args.indexOf(k)+1]);assert.throws(()=>hdrPipelineArguments(jitArguments('source.mov',2989,10)),/assert|false|libplacebo/i);});
test('seek uses the same demux anchor for both workers and retains explicit source/audio trim gates',()=>{const p=hdrNormalizationPlan(probe)!,seek:any={decodeFromStart:false,anchor:{pts:900000,lastRetainedTimestamp:897000},firstVideoTicks:903903,audioTrimTicks:903900},args=jitArguments('source.mov',2989,20,seek,undefined,undefined,{receiverCfr:COMMON_AVC_CFR,hdrNormalization:p}),j=hdrPipelineArguments(args);assert.equal(j.colour[j.colour.indexOf('-ss')+1],j.native[j.native.indexOf('-ss')+1]);assert(j.colour[j.colour.indexOf('-vf')+1].includes('903903'));assert(j.native[j.native.indexOf('-af')+1].includes('atrim=start='));assert(j.colour.includes('-copyts')&&j.native.includes('-copyts'));});

test('unified colour worker uses automatic hardware decode with lossless planar 10-bit normalization before audit',()=>{const p=hdrNormalizationPlan(probe)!,args=jitArguments('source.mov',2989,10,undefined,undefined,undefined,{receiverCfr:COMMON_AVC_CFR,hdrNormalization:p}),job=hdrPipelineArguments(args);assert.equal(job.colour[job.colour.indexOf('-hwaccel')+1],'auto');assert(job.colour.indexOf('-hwaccel')<job.colour.indexOf('-i'));assert.equal(job.colour[job.colour.indexOf('-vf')+1],'format=yuv420p10le,'+args[args.indexOf('-vf')+1]);assert(!job.native.includes('-hwaccel'));assert(job.colour.includes('-nostats')&&job.native.includes('-nostats'));for(const k of ['-af','-x264-params','-b:v','-maxrate','-bufsize','-muxrate','-enc_time_base:v'])assert.equal(job.native[job.native.indexOf(k)+1],args[args.indexOf(k)+1]);});

test('AMF is limited to host-verified unrotated 4K high-rate HDR on the existing 59.94p grid',()=>{
 const high=structuredClone(probe);
 Object.assign(high.streams[0],{r_frame_rate:'60000/1001',avg_frame_rate:'60000/1001'});
 const p=hdrNormalizationPlan(high)!;
 const ready=hdrHostCapability(JSON.stringify({unified:true,ready:true,acceleration:HDR_AMF_RECIPE}));
 assert(selectHdrAmf(ready,p,'60000/1001'));
 for(const host of [undefined,{ready:true},{ready:false},hdrHostCapability('{"unified":true,"ready":true,"acceleration":"unknown"}')])
  assert(!selectHdrAmf(host,p,'60000/1001'));
 const rotated=structuredClone(high);
 Object.assign(rotated.streams[0],{side_data_list:[{side_data_type:'Display Matrix',rotation:-180,
  displaymatrix:'00000000: -65536 0 0\n00000001: 0 -65536 0\n00000002: 0 0 1073741824'}]});
 const oriented=hdrNormalizationPlan(rotated)!;
 assert.equal(oriented.fitWidth,1920);
 assert(!selectHdrAmf(ready,oriented,'60000/1001'));
 assert(!selectHdrAmf(ready,p,undefined));
 assert(!selectHdrAmf(ready,hdrNormalizationPlan(probe),'60000/1001'));
});

test('AMF keeps the existing seek, AVC, AAC and TS clocks with a single video/audio input',()=>{
 const high=structuredClone(probe);
 Object.assign(high.streams[0],{r_frame_rate:'60/1',avg_frame_rate:'60/1',color_transfer:'smpte2084'});
 const p=hdrNormalizationPlan(high)!;
 assert.equal(p.input.transfer,'smpte2084');
 const seek:any={decodeFromStart:false,anchor:{pts:900000},firstVideoTicks:903903,audioTrimTicks:903900};
 const base=jitArguments('source.mov',1407,20,seek,undefined,undefined,
  {receiverCfr:COMMON_AVC_CFR,avcFrameRate:'60000/1001',hdrNormalization:p,normalizeAudioClock:2/48000});
 const result=hdrAmfArguments(base),i=result.indexOf('-vf')+1,filter=result[i];
 assert.match(filter,/^vpp_amf=.*?,hwdownload,format=p010le,/);
 assert(filter.indexOf('showinfo')<filter.indexOf('fps=60000/1001'));
 assert(filter.includes('upscaler=bilinear:downscaler=bilinear'));
 assert(filter.includes('903903'));
 assert.equal(result.filter(x=>x==='-i').length,1);
 assert(!result.includes('pipe:0'));
 assert(!result.includes('-filter_hw_device'));
 const originalFilter=base[base.indexOf('-vf')+1];
 assert.equal(result.filter(x=>x==='-nostats').length,1);
 assert.equal(hdrAmfArguments(['-nostats',...base]).filter(x=>x==='-nostats').length,1);
 const conventional=result.flatMap((arg,j)=>arg==='-nostats'||j===result.indexOf('-hwaccel')||
  j===result.indexOf('-hwaccel')+1||j===result.indexOf('-hwaccel_output_format')||
  j===result.indexOf('-hwaccel_output_format')+1?[]:[j===i?originalFilter:arg]);
 assert.deepEqual(conventional,base);

});

test('Vulkan direct retains the common seek, audio and TS arguments and selects only on verified capability',()=>{
 const p=hdrNormalizationPlan(probe)!;
 const ready=hdrHostCapability(JSON.stringify({unified:true,ready:true,acceleration:HDR_VULKAN_RECIPE}));
 assert.equal(selectHdrAcceleration(ready,p,undefined),HDR_VULKAN_RECIPE);
 assert.equal(selectHdrAcceleration(ready,p,'60000/1001'),HDR_VULKAN_RECIPE);
 assert.equal(selectHdrAcceleration(ready,{...p,input:{...p.input,width:4096}},undefined),undefined);
 assert.equal(selectHdrAcceleration(ready,undefined,'60000/1001'),undefined);
 assert.equal(selectHdrAcceleration({ready:false,acceleration:HDR_VULKAN_RECIPE},p,undefined),undefined);
 const seek:any={decodeFromStart:false,anchor:{pts:900000},firstVideoTicks:903903,audioTrimTicks:903900};
 const base=jitArguments('source.mov',1407,20,seek,undefined,undefined,{receiverCfr:COMMON_AVC_CFR,avcFrameRate:'60000/1001',hdrNormalization:p,normalizeAudioClock:2/48000});
 const vf=base.indexOf('-vf')+1;
 for(const [original,gpu] of [['transpose=clock','transpose_vulkan=clock'],['transpose=cclock','transpose_vulkan=cclock'],['hflip,vflip','flip_vulkan']]){
  const variant=base.slice();variant[vf]=variant[vf].replace(',fps=',','+original+',fps=');const result=hdrVulkanArguments(variant),graph=result[result.indexOf('-vf')+1];
  assert.match(graph,new RegExp(gpu));assert(graph.indexOf('showinfo')<graph.indexOf(gpu));
  assert.match(graph,/downscaler=lanczos.*hwdownload,format=yuv420p,pad=/);
  assert.equal(result.filter(a=>a==='-i').length,1);assert.equal(result.filter(a=>a==='-nostats').length,1);
  const comparable=result.slice();comparable[comparable.indexOf('-vf')+1]=variant[vf];comparable.splice(comparable.indexOf('-init_hw_device'),10);comparable.splice(comparable.indexOf('-nostats'),1);assert.deepEqual(comparable,variant);
 }

});

test('HDR diagnostics distinguish host capability, validated envelope and input geometry',()=>{
 const p=hdrNormalizationPlan(probe)!;
 assert(p);
 assert.equal(hdrExecutionRoute(undefined,undefined,undefined),undefined);
 for(const [host,plan,rate,recipe,reason] of [
  [undefined,p,undefined,'vulkan-two-process-compatibility','host-capability-unavailable'],
  [{ready:false},p,undefined,'vulkan-two-process-compatibility','host-not-ready'],
  [{ready:true},p,undefined,'vulkan-two-process-compatibility','no-probed-acceleration'],
  [{ready:true,acceleration:HDR_VULKAN_RECIPE},p,undefined,HDR_VULKAN_RECIPE,'input-within-probed-route-scope'],
  [{ready:true,acceleration:HDR_VULKAN_RECIPE},{...p,input:{...p.input,width:4096}},undefined,'vulkan-two-process-compatibility','vulkan-width-outside-verified-range'],
  [{ready:true,acceleration:HDR_AMF_RECIPE},p,undefined,'vulkan-two-process-compatibility','amf-cadence-outside-verified-range'],
  [{ready:true,acceleration:HDR_AMF_RECIPE},{...p,highRateInput:true,amfGeometry:undefined},'60000/1001','vulkan-two-process-compatibility','amf-geometry-outside-verified-range'],
  [{ready:true,acceleration:HDR_AMF_RECIPE},{...p,highRateInput:true,amfGeometry:true},'60000/1001',HDR_AMF_RECIPE,'input-within-probed-route-scope'],
 ] as const){
  const route=hdrExecutionRoute(host,plan,rate);
  assert.equal(route?.recipe,recipe);
  assert.equal(route?.reason,reason);
 }
});

test('SDR hardware trials replace only the spatial stage and preserve the existing output contract',()=>{
 const base=jitArguments('test.mp4',1407,8,undefined,undefined,undefined,{receiverCfr:COMMON_AVC_CFR,avcFrameRate:'60000/1001'});
 const filter=base[base.indexOf('-vf')+1];
 for(const [input,pattern] of [
  [{surface:'amf'}, /vpp_amf=.*format=p010le,hwdownload,format=p010le/],
  [{surface:'vulkan',device:'sdr'}, /libplacebo=.*hwdownload,format=yuv420p/],
  [{surface:'cuda',device:'sdr'}, /scale_cuda=.*hwdownload,format=nv12/],
  [{surface:'qsv',device:'sdr'}, /vpp_qsv=.*hwdownload,format=nv12/],
 ] as const){
  const next=sdrHardwareArguments(base,input,'p010le');
  const i=next.indexOf('-vf')+1;
  assert.match(next[i],pattern);
  assert.ok(next[i].startsWith(filter.slice(0,filter.indexOf('scale='))));
  next[i]=filter;
  next.splice(next.indexOf('-copyts')-hardwareVideoInputArguments(input).length,hardwareVideoInputArguments(input).length);
  assert.deepEqual(next.slice(1),base);
 }
 const complex=base.slice();
 complex[base.indexOf('-vf')+1]='transpose=clock,'+filter;
 assert.throws(()=>sdrHardwareArguments(complex,{surface:'amf'},'p010le'));
});

test('SDR trial matches verified geometry and pixel facts independently of API',()=>{
 const facts={codec:'hevc',profile:'Main 10',pixelFormat:'yuv420p10le',width:3840,height:2160,progressive:true,limitedBt709:true,squarePixels:true,rotated:false};
 assert.equal(sdrResizeTrialSurface(facts),'p010le');
 assert.equal(sdrResizeTrialSurface({...facts,profile:'Main',pixelFormat:'yuv420p'}),'nv12');
 for(const x of [{pixelFormat:'yuv422p10le'},{rotated:true},{limitedBt709:false},{progressive:false},{width:1920},{squarePixels:false}]){
  assert.equal(sdrResizeTrialSurface({...facts,...x}),undefined);
 }
});

import {HDR_VT_RECIPE} from '../src/hdr-jit-pipeline.js';
import {jitEncoderArguments} from '../src/jit-video-arguments.js';
test('VideoToolbox transfers full-size P010 before the shared HLG audit and leaves audio and output intact',()=>{
 const plan=hdrNormalizationPlan(probe)!;
 const host={ready:true,acceleration:HDR_VT_RECIPE} as const;
 assert.equal(selectHdrAcceleration(host,plan,'60000/1001'),HDR_VT_RECIPE);
 assert.equal(selectHdrAcceleration(host,{...plan,input:{...plan.input,transfer:'smpte2084'}},undefined),undefined);
 assert.equal(hdrHostCapability(JSON.stringify({...host,unified:true}))?.acceleration,undefined);
 const base=jitArguments('source.mov',2989,10,undefined,undefined,undefined,{receiverCfr:COMMON_AVC_CFR,hdrNormalization:plan});
 const args=jitEncoderArguments(base,{kind:'hdr',acceleration:HDR_VT_RECIPE});
 assert.deepEqual(args.slice(args.indexOf('-i')-4,args.indexOf('-i')),['-hwaccel','videotoolbox','-hwaccel_output_format','videotoolbox_vld']);
 assert.equal(args[args.indexOf('-vf')+1],'hwdownload,format=p010le,'+base[base.indexOf('-vf')+1]);
 assert.deepEqual(args.slice(args.indexOf('-vf')+2),base.slice(base.indexOf('-vf')+2));
});
