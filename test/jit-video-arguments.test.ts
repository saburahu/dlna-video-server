import {hdrHostCapability} from '../src/hdr-normalization.js';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {jitEncoderArguments,sdrEncoderSelection,selectJitVideoExecution} from '../src/jit-video-arguments.js';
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
    assert.equal(result[result.indexOf('-g')+1],'120');
    assert(!result.includes('-force_key_frames'));
    assert.equal(result.filter(a=>a==='-forced-idr').length,1);
    assert(!result.some(a=>a.includes('intra-refresh')));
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

test('production selects the HDR worker plan and keeps encoder preference independent',()=>{
    const hdr={version:'hlg1000-sdr203-bt2446a-v2a',input:{width:3840},amfGeometry:true,highRateInput:true} as
        NonNullable<Parameters<typeof selectJitVideoExecution>[0]['hdr']>;
    const base={mpeg2:false,nvencAvailable:true,avcFrameRate:'60000/1001',encoderPreference:'nvenc'};
    assert.deepEqual(selectJitVideoExecution(base).execution,{kind:'sdr',encode:'nvenc-b1'});
    assert.deepEqual(selectJitVideoExecution({...base,encoderPreference:undefined}).execution,{kind:'software'});
    const options={...base,hdr};
    assert.deepEqual(selectJitVideoExecution(options).execution,{kind:'hdr-pipe'});
    const singleHost={ready:true,singleProcessCompatibility:true as const};
    assert.deepEqual(selectJitVideoExecution({...options,hdrHost:singleHost}).execution,{kind:'hdr-single'});
    assert.deepEqual(selectJitVideoExecution({...options,hdrHost:{...singleHost,acceleration:'amf-hlg-pq-p010-bilinear-v1'}}).execution,
        {kind:'hdr',acceleration:'amf-hlg-pq-p010-bilinear-v1'});
    assert.deepEqual(selectJitVideoExecution({...options,hdrHost:{ready:true,acceleration:'vulkan-video-lanczos-v1'}}).execution,
        {kind:'hdr',acceleration:'vulkan-video-lanczos-v1'});
    assert.deepEqual(selectJitVideoExecution({...options,hdrHost:{ready:true,acceleration:'amf-hlg-pq-p010-bilinear-v1'}}).execution,
        {kind:'hdr',acceleration:'amf-hlg-pq-p010-bilinear-v1'});
    assert.deepEqual(selectJitVideoExecution({...options,avcFrameRate:undefined,
        hdrHost:{ready:true,acceleration:'amf-hlg-pq-p010-bilinear-v1'}}).execution,{kind:'hdr-pipe'});
});

test('probed unified FFmpeg defaults to one HDR compatibility process',t=>{
    const previous=process.env.PT3_HDR_FFMPEG;
    t.after(()=>{if(previous===undefined)delete process.env.PT3_HDR_FFMPEG;else process.env.PT3_HDR_FFMPEG=previous;});
    delete process.env.PT3_HDR_FFMPEG;
    const ready=JSON.stringify({unified:true,ready:true,gpuChecked:true});
    assert.equal(hdrHostCapability(ready,'')?.singleProcessCompatibility,true);
    assert.equal(hdrHostCapability(ready,'two-process')?.singleProcessCompatibility,undefined);
    assert.equal(hdrHostCapability('{"unified":true,"ready":true}','')?.singleProcessCompatibility,undefined);
    process.env.PT3_HDR_FFMPEG='separate-colour-worker.exe';
    assert.equal(hdrHostCapability(ready,'')?.singleProcessCompatibility,undefined);
});
