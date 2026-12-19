import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {broadcastSyntheticTs} from './recording-ts-fixture.js';
import {classifyTsSource,TS_CLASSIFICATION_BYTES} from '../src/ts-source-classification.js';

test('unchanged recording with delayed actual SDT enters inventory without losing its ID',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'late-si-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 process.env.PT3_DATA_DIR=root;
 const dir=path.join(root,'media');
 await fs.mkdir(dir);
 const file=path.join(dir,'sample.ts'), data=broadcastSyntheticTs(20000);
 data.copy(data,18000*188,3*188,4*188);
 data.copy(data,3*188,4*188,5*188);
 const old=classifyTsSource(data.subarray(0,TS_CLASSIFICATION_BYTES),file);
 assert.equal(old.reason,'no-positive-broadcast-or-camera-evidence');
 await fs.writeFile(file,data);
 const stat=await fs.stat(file);
 await fs.writeFile(path.join(root,'programs.json'),JSON.stringify([{id:'stable',title:'sample',filePath:file,size:stat.size,modified:stat.mtime.toISOString(),sourceClassification:old,published:false,analysis:'pending'}]));
 const store=await import('../src/store.js');
 await store.loadStore();await store.updateSettings({folders:[dir]});
 let count=0;
 store.observeRecordingInventory(snapshot=>count=snapshot.entries.length);
 for(let n=0;n<2;n++){
  const [record]=await store.scanFolders(()=>{});
  assert.equal(record.id,'stable');assert.equal(record.published,true);assert.equal(count,1);
 }
});
