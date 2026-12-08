import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assessCameraFields} from '../src/camera-temporal-fields.js';
import {cameraTsSeek} from '../src/camera-ts-input.js';
import {COMMON_AVC_CFR} from '../src/compatible-container-cfr.js';
import {jitArguments} from '../src/jit-stream.js';

const sample=(value:(i:number)=>number,step=1001/60000,topRepeats=0)=>{
    const gray=Buffer.alloc(160*90*120);
    const timing=Array.from({length:120},(_,i)=>{
        gray.fill(value(i),i*160*90,(i+1)*160*90);
        return `n: ${i} pts: ${i} pts_time: ${(i*step).toFixed(6)} i:P`;
    });
    return {gray,log:[...timing,'Multi frame detection: TFF: 60 BFF: 0 Progressive: 0 Undetermined: 0',
        `Repeated Fields: Neither: ${60-topRepeats} Top: ${topRepeats} Bottom: 0`].join('\n')};
};

test('field output needs both regular timestamps and motion across each pair',()=>{
    const actual=sample(i=>i);
    assert.deepEqual(assessCameraFields(actual.log,actual.gray),{state:'observed',order:'tff',pictures:120});
    for(const fixture of [sample(i=>i,1001/30000),sample(i=>Math.floor(i/2)*2),sample(i=>i,undefined,12)]){
        assert.equal(assessCameraFields(fixture.log,fixture.gray).state,'unconfirmed');
    }
});

test('field-rate camera plan shares AVC media origin, audio trim and the selected seek grid',()=>{
    const seek=cameraTsSeek(5.02,1407,'60000/1001');
    const legacy=cameraTsSeek(5.02,2989);
    assert.equal(seek.audioTrimTicks,legacy.audioTrimTicks);
    assert.ok(seek.firstVideoTicks<=legacy.firstVideoTicks);
    const args=jitArguments('input.mts',1407,14,seek,undefined,undefined,
        {cameraTsTimeline:true,cameraFieldRate:true,deinterlace:true,receiverCfr:COMMON_AVC_CFR,avcFrameRate:'60000/1001'});
    assert.ok(args.includes('-start_at_zero'));
    const graph=args[args.indexOf('-vf')+1];
    assert.ok(graph.startsWith('bwdif=mode=send_field:parity=auto:deint=all,showinfo=checksum=0,'));
    assert.match(graph,/settb=1001\/60000/);
    assert.doesNotMatch(graph,/\bfps=/);
});
