import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {retirePcrFiles} from './retire-pcr.mjs';

test('offline upgrade removes only recognized full PCR files, once',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'retire-pcr-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const media=path.join(root,'media'),data=path.join(root,'data'),dir=path.join(data,'pcr-cache');
 await fs.mkdir(media);await fs.mkdir(dir,{recursive:true});
 const source=path.join(media,'Sample.ts');
 const db=path.join(data,'pcr-cache.sqlite');
 await fs.writeFile(db,'clock');await fs.writeFile(source,'recording');
 const record=JSON.stringify({version:1,key:'9:100.5',source,data:'null',sha256:createHash('sha256').update('null').digest('hex')});
 const names=new Set([source,source.toLowerCase()].map(s=>createHash('sha256').update(s).digest('hex')+'.json'));
 for(const name of names)await fs.writeFile(path.join(dir,name),record);
 await fs.writeFile(path.join(dir,'b'.repeat(64)+'.json'),record);
 await fs.writeFile(path.join(dir,'x.ts'),'other');
 assert.equal(await retirePcrFiles(data,[dir]),0);
 assert.equal(await retirePcrFiles(data,[media]),names.size);
 assert.equal(await retirePcrFiles(data,[media]),0);
 assert.equal((await fs.readdir(dir)).length,2);
 assert.equal(await fs.readFile(db,'utf8'),'clock');
 assert.equal(await fs.readFile(source,'utf8'),'recording');
});

test('never traverse a linked legacy cache directory',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'retire-link-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const other=path.join(root,'other');await fs.mkdir(other);
 await fs.symlink(other,path.join(root,'pcr-cache'),'junction');
 assert.equal(await retirePcrFiles(root,[]),0);
 assert.ok((await fs.stat(other)).isDirectory());
});
