import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {cachedPcrSummary,buildPcrIndex,clearPcrIndexCache,pcrIndexCacheStatus} from '../src/pcr-index.js';
import {syntheticTs} from './ts-fixture.js';

test('Browse summary: in-memory summary expires on clear and never creates disk files',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'pt3-pcr-summary-')),media=path.join(root,'media'),data=path.join(root,'state');await fs.mkdir(media);
 const old=process.env.PT3_DATA_DIR;process.env.PT3_DATA_DIR=data;clearPcrIndexCache();
 t.after(async()=>{if(old===undefined)delete process.env.PT3_DATA_DIR;else process.env.PT3_DATA_DIR=old;clearPcrIndexCache();await fs.rm(root,{recursive:true,force:true});});
 const file=path.join(media,'fixture.ts');await fs.writeFile(file,syntheticTs(3000,5000));const before=pcrIndexCacheStatus().builds;
 assert.equal(await cachedPcrSummary(file),undefined);assert.equal(pcrIndexCacheStatus().builds,before);
 const index=await buildPcrIndex(file);assert.ok(index);const memory=await cachedPcrSummary(file);assert.equal(memory?.packetCount,3000);
 clearPcrIndexCache();assert.equal(await cachedPcrSummary(file),undefined);
 await assert.rejects(fs.stat(path.join(data,'pcr-cache')),{code:'ENOENT'});
 assert.equal(pcrIndexCacheStatus().builds,before+1);
});
