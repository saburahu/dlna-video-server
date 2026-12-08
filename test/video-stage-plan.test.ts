import assert from 'node:assert/strict';
import test from 'node:test';
import {evaluateVideoPlans, type FrameLayout, type StageEvidence, type VideoOperation, type VideoPlan} from '../src/video-stage-plan.js';

const gpu: FrameLayout = {memory: 'amf', format: 'p010le', width: 3840, height: 2160};
const cpu: FrameLayout = {...gpu, memory: 'cpu'};
const small = {...cpu, width: 1920, height: 1080};
const final: FrameLayout = {...small, format: 'yuv420p'};
const decode: VideoOperation = {kind: 'decode', codec: 'hevc', profile: 'Main 10', output: gpu};
const download: VideoOperation = {kind: 'transfer', method:'download', input: gpu, output: cpu};
const resize: VideoOperation = {kind: 'resize', method:'lanczos', input: cpu, output: small};
const convert: VideoOperation = {kind: 'convert', method:'swscale', input: small, output: final};
const encode: VideoOperation = {kind: 'encode', input: final, recipe: 'avc-b1-59'};
const gpuResize: VideoOperation = {kind: 'resize', method:'bilinear', input: gpu, output: {...small, memory: 'amf'}};
const directDownload: VideoOperation = {kind: 'transfer', method:'download', input: gpuResize.output, output: small};
const evidence: StageEvidence[] = [decode, download, resize, convert, encode, directDownload].map(operation => (
  {operation, functional: 'passed', quality: 'passed'}
));
const mixed: VideoPlan = {id: 'mixed', stages: [decode, download, resize, convert, encode], delivery: 'passed'};

test('hardware decode remains eligible with a separately verified CPU resize', () => {
  const direct: VideoPlan = {id: 'direct', stages: [decode, gpuResize, directDownload, convert, encode], delivery: 'passed'};
  assert.deepEqual(evaluateVideoPlans([direct, mixed], [
    ...evidence, {operation: gpuResize, functional: 'passed', quality: 'failed'},
  ], encode.recipe), [
    {id: 'direct', eligible: false, reasons: ['stage-1:quality-failed']},
    {id: 'mixed', eligible: true, reasons: []},
  ]);
});

test('pixel layout, output contract and whole-route delivery require distinct evidence', () => {
  assert.deepEqual(evaluateVideoPlans([
    {...mixed, id:'missing-transfer', stages: [decode, resize, convert, encode]},
    {...mixed, id:'wrong-contract', stages: [decode, download, resize, convert, {...encode, recipe: 'avc-b0-29'}]},
    {...mixed, id:'no-delivery', delivery: 'unverified'},
  ], evidence.filter(row => row.operation !== convert), encode.recipe), [
    {id:'missing-transfer', eligible:false, reasons:['stage-1:layout','stage-2:functional-unverified']},
    {id:'wrong-contract', eligible:false, reasons:['output-recipe-or-endpoints']},
    {id:'no-delivery', eligible:false, reasons:['stage-3:functional-unverified','delivery-unverified']},
  ]);
});
