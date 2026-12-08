import assert from 'node:assert/strict';
import {test} from 'node:test';
import {COMMON_AVC_CFR} from '../src/compatible-container-cfr.js';
import {jitArguments,type JitSourceTransforms} from '../src/jit-stream.js';

for (const receiverCfr of [undefined,COMMON_AVC_CFR]) {
    test(`explicit Main L4 muxrate changes only the TS rate (${receiverCfr??'retained PTS'})`,()=>{
        const options:JitSourceTransforms={receiverCfr};
        const former=jitArguments('input.mp4',2989,12,undefined,undefined,undefined,options);
        const candidate=jitArguments('input.mp4',2989,12,undefined,undefined,undefined,{...options,mainMux12:true});
        const rate=former.indexOf('-muxrate')+1;
        assert.equal(former[rate],'12500000');
        assert.equal(candidate[rate],'12000000');
        former[rate]='12000000';
        assert.deepEqual(candidate,former);
    });
}

test('the existing AVC High L4.2 recipe keeps its own muxrate',()=>{
    const options:JitSourceTransforms={receiverCfr:COMMON_AVC_CFR,avcFrameRate:'60000/1001'};
    assert.deepEqual(jitArguments('input.mp4',1407,12,undefined,undefined,undefined,{...options,mainMux12:true}),
        jitArguments('input.mp4',1407,12,undefined,undefined,undefined,options));
});
