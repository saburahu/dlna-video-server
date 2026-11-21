import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {receiverAvcFrameRate,createAvcFrameRateSettings,type ReceiverAvcFrameRate} from '../src/receiver-avc-frame-rate.js';
import {snapshotHash} from '../src/playback-shadow.js';
const peer=():any=>{const capability={deviceId:'uuid:synthetic-avc',remoteIp:'192.0.2.20',controlUrl:'http://192.0.2.20/cm',sink:'',sinkHash:snapshotHash(''),origin:'current-read',implementation:{version:'upnp-implementation-shadow-v1',family:'intel-upnp-layout',fingerprint:'synthetic-implementation'}};return {eligible:true,reason:'current binding',endpoint:{capability,device:{...capability,descriptionUrl:'http://192.0.2.20/description'},description:{friendlyName:'Synthetic receiver'}}};};
const grant=(c:any):ReceiverAvcFrameRate=>({version:'receiver-avc-frame-rate-v1',deviceId:c.deviceId,controlUrl:c.controlUrl,sinkHash:c.sinkHash,implementationFingerprint:c.implementation.fingerprint,targetProfile:'legacy-jp-observed',mode:'prefer-5994',configuredAt:new Date().toISOString(),reference:'synthetic operator output setting; no inferred TV success'});
test('receiver output preference has no model allowlist and never grants another endpoint or target',()=>{
 const c=peer().endpoint.capability,r=grant(c);assert.equal(receiverAvcFrameRate([r],c,'legacy-jp-observed',true).enabled,true);
 for(const changed of [{...c,controlUrl:'http://192.0.2.21/cm'},{...c,sinkHash:'changed'},{...c,implementation:{...c.implementation,fingerprint:'changed'}},{...c,origin:'cached-read'}])assert.equal(receiverAvcFrameRate([r],changed,'legacy-jp-observed',true).enabled,false);
 const other=receiverAvcFrameRate([r],{...c,deviceId:'uuid:other'},'legacy-jp-observed',true);
 assert(other.enabled);assert.equal(other.record,undefined);assert.equal(other.configured,false);
 assert.equal(receiverAvcFrameRate([r],c,'mpeg2-jp-pcr-split-v1',true).enabled,false);assert.equal(receiverAvcFrameRate([r],c,'legacy-jp-observed',false).enabled,false);
 for(const family of ['intel-upnp-layout','other-existing-avc-implementation']){const cap={...c,implementation:{...c.implementation,family}};assert(receiverAvcFrameRate([grant(cap)],cap,'legacy-jp-observed',true).enabled);}
});
test('default requires a current bound AVC endpoint; disabled, invalid and duplicate preferences fail closed',()=>{
 const c=peer().endpoint.capability,r=grant(c);
 for(const records of [undefined,[]]){
  assert(receiverAvcFrameRate(records,c,'legacy-jp-observed',true).enabled);
  assert(!receiverAvcFrameRate(records,c,'legacy-jp-observed',false).enabled);
  assert(!receiverAvcFrameRate(records,{...c,origin:'cached-read'},'legacy-jp-observed',true).enabled);
  assert(!receiverAvcFrameRate(records,c,'mpeg2-jp-pcr-split-v1',true).enabled);
 }
 for(const records of [[r,r],[{...r,mode:'auto'}],[{...r,version:'old'}],[{...r,reference:5}],[{...r,configuredAt:'unknown'}],[{...r,mode:'established'}],{}])assert.equal(receiverAvcFrameRate(records as any,c,'legacy-jp-observed',true).enabled,false);
});
async function fixture(t:any){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'avc-output-settings-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));const file=path.join(dir,'jit.json');await fs.writeFile(file,JSON.stringify({version:'experimental-jit-v1',enabled:true,items:[{preserved:true}],mpeg2TemporalFields:'observed-5994-v1',other:{preserved:true}}));return file;}
test('browser override persists and rehydrates; restoring automatic output clears only the override',async t=>{
 const file=await fixture(t),p=peer();const manager=()=>createAvcFrameRateSettings(file,()=>[p],async()=>p.endpoint.capability,()=>false);
 let s=await manager().inspect();const before=s.clients[0];assert.equal(before.effectiveMode,'prefer-5994');await manager().configure({id:before.id,revision:before.revision,mode:'established'});
 s=await manager().inspect();assert.equal(s.clients[0].effectiveMode,'established');const saved=JSON.parse(await fs.readFile(file,'utf8'));assert(saved.items[0].preserved&&saved.other.preserved);assert.equal(saved.mpeg2TemporalFields,'observed-5994-v1');assert.equal(saved.avcFrameRates[0].mode,'established');
 await assert.rejects(manager().configure({id:before.id,revision:before.revision,mode:'established'}),/changed/);
 await manager().configure({id:s.clients[0].id,revision:s.clients[0].revision,mode:'prefer-5994'});assert.equal((await manager().inspect()).clients[0].configuredMode,'prefer-5994');assert.equal(JSON.parse(await fs.readFile(file,'utf8')).avcFrameRates.length,0);
});
test('busy, stale and ambiguous peer evidence cannot configure high output',async t=>{
 const file=await fixture(t),p=peer();for(const peers of [[p,p],[{...p,eligible:false}],[{...p,endpoint:{...p.endpoint,capability:{...p.endpoint.capability,origin:'cached-read'}}}]]){const m=createAvcFrameRateSettings(file,()=>peers,async()=>p.endpoint.capability,()=>false),s=await m.inspect();assert(!s.clients[0].eligible);await assert.rejects(m.configure({...s.clients[0],mode:'established'}));}
 const m=createAvcFrameRateSettings(file,()=>[p],async()=>p.endpoint.capability,()=>true),s=await m.inspect();await assert.rejects(m.configure({...s.clients[0],mode:'prefer-5994'}),/Stop playback/);
});
test('capability change while saving is rejected and offline settings remain removable',async t=>{
 const file=await fixture(t),p=peer(),m=createAvcFrameRateSettings(file,()=>[p],async()=>({...p.endpoint.capability,controlUrl:'http://192.0.2.99/cm'}),()=>false),s=await m.inspect();await assert.rejects(m.configure({...s.clients[0],mode:'established'}),/identity changed/);
 const data=JSON.parse(await fs.readFile(file,'utf8'));data.avcFrameRates=[grant(p.endpoint.capability)];await fs.writeFile(file,JSON.stringify(data));const offline=createAvcFrameRateSettings(file,()=>[],async()=>p.endpoint.capability,()=>false),state=await offline.inspect();assert(!state.clients[0].eligible);const overridden=await offline.configure({...state.clients[0],mode:'established'});assert.equal(overridden.clients[0].configuredMode,'established');await offline.configure({...overridden.clients[0],mode:'prefer-5994'});assert.equal((await offline.inspect()).clients.length,0);
});
