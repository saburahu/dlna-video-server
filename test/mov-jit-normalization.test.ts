import test from 'node:test';
import assert from 'node:assert/strict';
import { jitArguments, newJitStats } from '../src/jit-stream.js';
import { COMMON_AVC_CFR } from '../src/compatible-container-cfr.js';
import { jitPresentationStart, type JitSeekPlan } from '../src/jit-seek.js';
import { validateJitSegmentEnd } from '../src/jit-segment.js';
import { ENCODE_RECIPE } from '../src/prepare-executor.js';
import { classifyDisplayCadence, observedAvcSampling } from '../src/display-cadence.js';

test('video-only common AVC preserves video NPT, applies the limited-range conversion and emits no audio map', () => {
 const seek:JitSeekPlan={requested:2,anchor:{pts:0,index:0},firstVideoTicks:180180,audioTrimTicks:180480,minimumTicks:2989,policyFingerprint:'test',preRollSeconds:2.002};
 const args=jitArguments('input.mov',2989,4,seek,undefined,undefined,{videoOnly:true,receiverCfr:COMMON_AVC_CFR,fullRange:true});
 assert.equal(jitPresentationStart(seek,true),2.002);
 assert.equal(jitPresentationStart(seek,false),178560/90000);
 assert.match(args[args.indexOf('-vf')+1],/in_range=pc:out_range=tv/);
 assert.equal(args[args.indexOf('-color_range')+1],'tv');
 for(const absent of ['0:a:0','-af','-c:a','1:257'])assert.ok(!args.includes(absent));
 const stats={...newJitStats(),videoPictures:60,pcrIntervals:40,firstVideoPts:ENCODE_RECIPE.commonShiftTicks+180180,lastVideoPts:ENCODE_RECIPE.commonShiftTicks+357357};
 assert.equal(validateJitSegmentEnd(stats,2,4,undefined,undefined,undefined,true).audioCoverage,'source-has-no-audio');
 assert.throws(()=>validateJitSegmentEnd({...stats,lastVideoPts:stats.lastVideoPts-9000},2,4,undefined,undefined,undefined,true),/endpoint/);
 assert.throws(()=>validateJitSegmentEnd(stats,2,4),/video, audio and PCR/);
});

test('bounded decoded cadence evidence separates short or mixed presentation from unsafe timestamps', () => {
 const classify=(values:number[])=>classifyDisplayCadence(values.map(pts=>({pts,progressive:true})));
 assert.ok(observedAvcSampling(classify([0,1/30,2/30,3/30])));
 assert.ok(observedAvcSampling(classify(Array.from({length:96},(_,i)=>i/240))));
 assert.ok(!observedAvcSampling(classify([0,.03,.07,.07,.1])));
 assert.ok(!observedAvcSampling(classify([0,.03,.07,.22,.25])));
});
