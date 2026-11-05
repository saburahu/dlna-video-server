import {test} from 'node:test';
import assert from 'node:assert/strict';
import {avcAccessUnits,presentationIntervals,unwrapContentPackets} from './verify-jit-output.mjs';

const nal = type => Buffer.from([0,0,0,1,type,255]);
const stream = types => Buffer.concat(types.map(nal));
test('initial AVC access unit must contain SPS, PPS and an IDR before inter pictures',()=>{
 assert.deepEqual(avcAccessUnits(stream([9,7,8,6,5,9,1,9,7,8,5])),{units:3,idrs:2});
 assert.throws(()=>avcAccessUnits(stream([9,7,8,1])),/First VCL is not IDR/);
 assert.throws(()=>avcAccessUnits(stream([9,7,5])),/SPS\/PPS/);
 assert.throws(()=>avcAccessUnits(stream([9,7,8,5,9,5])),/SPS\/PPS/);
});

test('stable 24fps is valid retained output but fails the 29.97 CFR contract',()=>{
 assert.deepEqual(presentationIntervals([0,3750,7500,11250],false).distinctTicks,[3750]);
 assert.throws(()=>presentationIntervals([0,3750,7500,11250],true),/3003-tick/);
 assert.throws(()=>presentationIntervals([0,2500,5000],false),/removal spacing/);
 assert.deepEqual(presentationIntervals([3003,6006,9009],true).distinctTicks,[3003]);
});

function block(ticks){
 const b=Buffer.alloc(14+ticks.length*192);
 b.writeUInt32BE(ticks.length*192,10);
 ticks.forEach((raw,i)=>{b.writeUInt32BE(raw,14+i*192);b[18+i*192]=71;});
 return b;
}
test('JP framing allows only a partial final block and unwraps the full 32-bit TTS clock',()=>{
 const complete=Buffer.concat([block([0xfffffff0,0x10]),block([0x20])]);
 const decoded=unwrapContentPackets(complete,2);
 assert.deepEqual(decoded.clocks,[0,32,48]);
 assert.equal(decoded.ts.length,3);
 assert.throws(()=>unwrapContentPackets(complete.subarray(0,-1),2),/Content Packet size/);
 assert.throws(()=>unwrapContentPackets(Buffer.concat([block([1]),block([2])]),2),/non-final/);
 assert.throws(()=>unwrapContentPackets(block([3,2]),2),/TTS progression/);
});
