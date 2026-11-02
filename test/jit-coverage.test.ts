import test from 'node:test';
import assert from 'node:assert/strict';
import {streamCoverage} from '../src/jit-coverage.js';
test('coverage distinguishes unknown content and contradictory output, without rejecting legitimate short video',()=>{
 const short=streamCoverage({kind:'video',first:0,last:0,count:1},0,30);
 assert.equal(short.status,'unverified');assert.equal(short.observedEnd,undefined);
 assert.equal(streamCoverage({kind:'video',first:2,last:1,count:2},0,30).status,'invalid');
 assert.equal(streamCoverage({kind:'audio',first:2,last:4,count:94,unitDuration:1024/48000},0,30).status,'unverified');
 assert.equal(streamCoverage({kind:'audio',first:0,last:29.98,count:1407,unitDuration:1024/48000},0,30).contentPreservation,'not-proven');
});
