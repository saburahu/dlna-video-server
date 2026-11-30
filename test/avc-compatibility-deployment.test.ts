import test from 'node:test';import assert from 'node:assert/strict';
import {avc5994CompatibilityInput} from '../src/experimental-jit.js';
import {COMMON_AVC_CFR} from '../src/compatible-container-cfr.js';
const fixture=():any=>({config:{receiverCfr:COMMON_AVC_CFR},runtime:{clientTrial:{containers:['mp4','matroska'],recipeFingerprint:'original',reference:'trial',automaticEvidence:{version:'family-candidate-v1'}},reference:{targetProfile:'legacy-jp-observed',policy:{profiles:[{id:'legacy-jp-observed',audio:{value:{codec:'aac'}},video:{value:{level:40,timing:{id:'original',constraint:{maxMBPS:245760}}}},transport:{value:{profileName:'AVC_TS_JP_AAC_T'}}}]}},probe:{inputPictureStructure:'frame-sequence',format:{format_name:'mov,mp4'},streams:[{codec_type:'video',codec_name:'hevc',profile:'Main 10',pix_fmt:'yuv420p10le',width:1920,height:1080,sample_aspect_ratio:'1:1',color_range:'tv',color_space:'bt2020nc',color_primaries:'bt2020',color_transfer:'arib-std-b67',r_frame_rate:'60/1',avg_frame_rate:'60/1'},{codec_type:'audio',codec_name:'aac',profile:'LC',sample_rate:'48000',channels:2,channel_layout:'stereo'}],displayCadence:{version:1,cadence:'high',timing:'dense',frames:96,spanSeconds:95/60,intervals:{approximate:{'60':95},dense:95,longestDenseRun:95}}}}});
test('5994 compatibility is explicit deployment opt-in, immutable and independent of model or source identity',()=>{
 const f=fixture(),before=JSON.stringify(f);assert.equal(avc5994CompatibilityInput(f.config,f.runtime).config,f.config);
 const selected=avc5994CompatibilityInput(f.config,f.runtime,true);
 assert.equal(selected.config.avcFrameRate,'60000/1001');assert.equal(selected.runtime!.avcOutputExperiment,'legacy-jp-lan');
 assert.equal(selected.runtime!.reference.policy.profiles[0].video.value.profile,'High');
 assert.equal(selected.runtime!.reference.policy.profiles[0].video.value.level,42);assert.equal(selected.runtime!.reference.policy.profiles[0].video.value.timing.constraint.maxMBPS,522240);
 assert.equal(selected.runtime!.clientTrial!.automaticEvidence,undefined);assert.notEqual(selected.runtime!.clientTrial!.recipeFingerprint,'original');assert.equal(JSON.stringify(f),before);
 f.runtime.probe.streams[0].r_frame_rate='60000/1001';f.runtime.probe.streams[0].avg_frame_rate='60000/1001';assert.equal(avc5994CompatibilityInput(f.config,f.runtime,true).config.avcFrameRate,'60000/1001');
});
test('5994 opt-in keeps unsupported, unobserved, low-rate and independent output routes unchanged',()=>{
 for(const change of [(f:any)=>delete f.runtime.clientTrial,(f:any)=>delete f.runtime.probe.displayCadence,(f:any)=>f.runtime.probe.displayCadence.frames=89,(f:any)=>f.runtime.probe.displayCadence.failure='timeout',(f:any)=>f.runtime.probe.streams[0].r_frame_rate='30/1',(f:any)=>f.runtime.probe.streams[0].r_frame_rate='120/1',(f:any)=>f.runtime.probe.streams[0].field_order='tt',(f:any)=>f.runtime.probe.streams[0].color_transfer='smpte2084',(f:any)=>f.config.dualAudio={},(f:any)=>f.config.experimentalClock={},(f:any)=>delete f.config.receiverCfr,(f:any)=>f.runtime.reference.targetProfile='mpeg2-jp-pcr-split-v1']){
 const f=fixture();change(f);assert.equal(avc5994CompatibilityInput(f.config,f.runtime,true).config,f.config);
 }
});
