import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {sectionCrc} from '../src/arib-metadata.js';
import {classifyTsSource,needsBroadcastEvidence} from '../src/ts-source-classification.js';
import {sdt} from './broadcast-fixture.js';
import {syntheticTs} from './ts-fixture.js';

const MiB=1024*1024;
function stream(){
 const data=syntheticTs();
 function put(section:Buffer,index:number){
  const pkt=data.subarray(index*188,(index+1)*188);
  pkt.fill(255);pkt.set([71,64,17,16|(index&15),0]);section.copy(pkt,5);
 }
 const seal=(s:Buffer)=>s.writeUInt32BE(sectionCrc(s.subarray(0,-4)),s.length-4);
 for(const offset of [5,193]){
  if(offset===193){data[offset+2]=23;data.set([15,225,18,240,0],offset+17);}
  seal(data.subarray(offset,offset+3+data[offset+2]));
 }
 return {data,put,seal};
}

test('SDT-other and repeats cannot crowd out matching actual SDT',()=>{
 const {data,put,seal}=stream();
 for(let i=0;i<20;i++){
  const other=sdt('OTHER',1,i+2);other[0]=0x46;seal(other);put(other,i+2);
  put(sdt('OTHER SERVICE',2),i+22);
 }
 const classify=()=>classifyTsSource(data.subarray(0,256*1024),'test.ts').kind;
 assert.equal(classify(),'unknown-ts');
 const bad=sdt();bad[bad.length-1]^=1;put(bad,42);
 assert.equal(classify(),'unknown-ts');
 put(sdt(),43);
 assert.equal(classify(),'broadcast-ts');
});

test('old unpublished prefix decisions migrate once, preserving IDs and the 8 MiB cap',async t=>{
 const home=await fs.mkdtemp(path.join(os.tmpdir(),'ts-prefix-'));
 t.after(()=>fs.rm(home,{recursive:true,force:true}));
 const media=path.join(home,'media');await fs.mkdir(media);
 const {data,put}=stream();
 const rows=[];
 for(const [name,index] of [['late',42000],['beyond',45000]] as const){
  const filePath=path.join(media,name+'.ts');
  put(sdt(),index);await fs.writeFile(filePath,data);put(sdt('wrong',2),index);
  const stat=await fs.stat(filePath);
  const prior=classifyTsSource(data.subarray(0,4*MiB),filePath);
  assert.equal(prior.kind,'unknown-ts');
  rows.push({id:name,title:name,filePath,size:stat.size,modified:stat.mtime.toISOString(),published:false,analysis:'pending',sourceClassification:{...prior,extendedChecked:true}});
 }
 process.env.PT3_DATA_DIR=home;
 await fs.writeFile(path.join(home,'programs.json'),JSON.stringify(rows));
 const store=await import('../src/store.js');
 await store.loadStore();await store.updateSettings({folders:[media]});
 const scanned=await store.scanFolders(()=>{});
 assert.equal(scanned.find(p=>p.id==='late')?.published,true);
 const pending=scanned.find(p=>p.id==='beyond')!;
 assert.equal(pending.published,false);
 assert.equal(needsBroadcastEvidence(pending.sourceClassification),false);
 assert.equal((await store.scanFolders(()=>{})).find(p=>p.id==='beyond'),pending);
 put(sdt(),4);await fs.writeFile(rows[1].filePath,data.subarray(0,256*1024));
 assert.equal((await store.scanFolders(()=>{})).find(p=>p.id==='beyond')?.published,true);
});
