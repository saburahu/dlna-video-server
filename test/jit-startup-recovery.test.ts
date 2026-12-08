import assert from 'node:assert/strict';
import {test} from 'node:test';
import {JitHardwareInitializationError,runJitVideoAttempts,sdrHardwareInitializationFailure} from '../src/jit-startup-recovery.js';
import type {JitVideoExecution} from '../src/jit-video-arguments.js';

const decode:JitVideoExecution={kind:'sdr',decode:{input:{surface:'d3d11',device:'decode'},surface:'nv12'}};
const device='d3d11va=decode:,vendor_id=0xffff';
const args=['-init_hw_device',device];
const stderr=`[D3D11VA @ 0] Failed to find d3d11va adapter
Device creation failed: -1313558101.
Failed to set value '${device}' for option 'init_hw_device': Unknown error occurred`;

test('startup classification requires the failing device option of the selected SDR stage',()=>{
 assert.equal(sdrHardwareInitializationFailure(decode,args,stderr),'d3d11');
 assert.equal(sdrHardwareInitializationFailure(decode,['-init_hw_device','d3d11va=another:0'],stderr),undefined);
 assert.equal(sdrHardwareInitializationFailure(decode,args,'Invalid data found when processing input'),undefined);
 assert.equal(sdrHardwareInitializationFailure(decode,args,"Failed to set value '"+device+"' for option 'init_hw_device': Invalid argument"),undefined);
 assert.equal(sdrHardwareInitializationFailure({kind:'software'},args,stderr),undefined);
 assert.equal(sdrHardwareInitializationFailure({kind:'sdr',encode:'nvenc-b1'},[],'[h264_nvenc @ 00] No capable devices found'),'nvenc');
 assert.equal(sdrHardwareInitializationFailure({kind:'sdr',encode:'nvenc-b1'},[],'[h264_nvenc @ 00] Invalid Level'),undefined);
});

test('one software retry follows a confirmed failure before HTTP commitment',async()=>{
 const failure=new JitHardwareInitializationError('d3d11',new Error('Device creation failed'));
 const selected:JitVideoExecution[]=[];
 await assert.rejects(runJitVideoAttempts(decode,{headersSent:false,destroyed:false},async route=>{
  selected.push(route);
  throw failure;
 },error=>assert.equal(error,failure)),error=>error===failure);
 assert.deepEqual(selected,[decode,{kind:'software'}]);
});

test('audit, cancelled and committed requests do not restart the encoder',async()=>{
 for(const [error,response] of [
  [new Error('Unfilled AVC B1 presentation slots at EOF'),{headersSent:false,destroyed:false}],
  [new JitHardwareInitializationError('d3d11',new Error('device')),{headersSent:true,destroyed:false}],
  [new JitHardwareInitializationError('d3d11',new Error('device')),{headersSent:false,destroyed:true}]
 ] as const){
  let attempts=0;
  await assert.rejects(runJitVideoAttempts(decode,response,async()=>{attempts++;throw error;},()=>assert.fail('Unexpected fallback')),e=>e===error);
  assert.equal(attempts,1);
 }
});
