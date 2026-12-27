import test from 'node:test';
import assert from 'node:assert/strict';
import {topFieldOptions} from '../src/field-order.js';
import {mpeg2JitArguments} from '../src/mpeg2-jit-target.js';

test('legacy encoder retains top option, FFmpeg 9 relies on the TFF frame filter',()=>{
 assert.deepEqual(topFieldOptions(8),['-top','1']);
 assert.deepEqual(topFieldOptions(9),[]);
 const args=mpeg2JitArguments('source',1);
 assert.match(args[args.indexOf('-vf')+1],/setfield=tff/);
});
