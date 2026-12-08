import assert from 'node:assert/strict';
import {test} from 'node:test';
import {jitEncoderArguments,sdrEncoderSelection} from '../src/jit-video-arguments.js';
import {jitArguments} from '../src/jit-stream.js';
import {COMMON_AVC_CFR} from '../src/compatible-container-cfr.js';

test('the CPU default preserves the generated encoder command',()=>{
    const base=jitArguments('source.mp4',1407,8,undefined,undefined,undefined,
        {receiverCfr:COMMON_AVC_CFR,avcFrameRate:'60000/1001'});
    assert.deepEqual(jitEncoderArguments(base,{kind:'software'}),['-nostats',...base]);
    const sdr=jitEncoderArguments(base,{kind:'sdr',decode:{input:{surface:'d3d11',device:'decode'},surface:'p010le'}});
    assert.equal(sdr[sdr.indexOf('-hwaccel')+1],'d3d11va');
    assert.equal(sdr[sdr.indexOf('-c:v')+1],'libx264');
});

test('NVENC B1 changes encoder options and preserves stream clocks, mux and audio',()=>{
    const plan={receiverCfr:COMMON_AVC_CFR,avcFrameRate:'60000/1001' as const};
    const base=jitArguments('source.mp4',1407,8,undefined,undefined,undefined,plan);
    const result=jitEncoderArguments(base,{kind:'sdr',encode:'nvenc-b1'});
    assert.equal(result[result.indexOf('-c:v')+1],'h264_nvenc');
    assert.equal(result[result.indexOf('-dpb_size')+1],'2');
    assert.deepEqual(result.slice(result.indexOf('-mpegts_copyts')),base.slice(base.indexOf('-mpegts_copyts')));
    assert.throws(()=>jitEncoderArguments(jitArguments('source.mp4',2989,8,undefined,undefined,undefined,
        {receiverCfr:COMMON_AVC_CFR}),{kind:'sdr',encode:'nvenc-b1'}));
});

test('requested NVENC uses host capability without making the decoder part of admission',()=>{
    const options={avc5994:true,sdr:true,nvencAvailable:true};
    assert.equal(sdrEncoderSelection(undefined,options).encoder,'libx264');
    assert.equal(sdrEncoderSelection('nvenc',options).encoder,'h264_nvenc');
    assert.equal(sdrEncoderSelection('nvenc',{...options,nvencAvailable:false}).encoder,'libx264');
    assert.equal(sdrEncoderSelection('nvenc',{...options,avc5994:false}).encoder,'libx264');
    assert.equal(sdrEncoderSelection('nvenc',{...options,sdr:false}).encoder,'libx264');
});

test('CUDA rendering and NVENC encoding can be combined without replacing the audio and mux settings',()=>{
    const base=jitArguments('source.mp4',1407,8,undefined,undefined,undefined,
        {receiverCfr:COMMON_AVC_CFR,avcFrameRate:'60000/1001'});
    const result=jitEncoderArguments(base,{kind:'sdr',decode:{input:{surface:'cuda',device:'decode'},surface:'p010le'},encode:'nvenc-b1'});
    assert.equal(result[result.indexOf('-hwaccel')+1],'cuda');
    assert.match(result[result.indexOf('-vf')+1],/scale_cuda=.*hwdownload,format=nv12/);
    assert.equal(result[result.indexOf('-c:v')+1],'h264_nvenc');
    assert.deepEqual(result.slice(result.indexOf('-mpegts_copyts')),base.slice(base.indexOf('-mpegts_copyts')));
});
