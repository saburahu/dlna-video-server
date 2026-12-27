// Run from the repository root after npm ci --ignore-scripts.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync as exec} from 'node:child_process';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {runtimeFiles} from '../runtime-files.mjs';
import {macChannel} from '../release-sync.mjs';
import {checkHost} from './start.mjs';

checkHost(process.platform,process.arch,process.versions.node);
const read=f=>fs.readFileSync(f,'utf8');
const sha=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const git=(...args)=>exec('git',args,{encoding:'utf8'}).trim();
assert.equal(git('status','--porcelain'),'','Build a clean checkout');
exec(process.execPath,['tools/audit-public.mjs'],{stdio:'inherit'});
const sourceCommit=git('rev-parse','HEAD');
const version=JSON.parse(read('package.json')).version;
const id=version+'-'+sourceCommit.slice(0,7);
const releaseChannel=macChannel(process.argv.slice(2));
const publicationReady=releaseChannel==='stable';
const name='DLNA-Video-Server-Public-'+id+(publicationReady?'':'-rc')+'-macos-arm64';
const node=process.execPath,license=path.resolve(node,'../../LICENSE');
assert.equal(sha(node),'83f766c7d54f39f0f8f99bf6ae4364c1db505399c2fb270155d3d975d2789c37');
assert.equal(sha(license),'0d3371e921ea91519c5fb046f169eb2fb3ac3a9cee53d06a7e87604425dc491b');
const out=path.resolve('dist',name);
fs.mkdirSync('dist',{recursive:true});
assert(!fs.existsSync(out+'.zip'));
fs.mkdirSync(out);
const copy=(src,dst=src)=>fs.cpSync(src,path.join(out,dst),{recursive:true,errorOnExist:true,force:false});
const write=(dst,value)=>fs.writeFileSync(path.join(out,dst),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const js=path.join(out,'app/src');
exec(node,['node_modules/typescript/bin/tsc','-p','tsconfig.build.json','--outDir',js],{stdio:'inherit'});
const modules=new Map(fs.readdirSync(js).map(n=>[n,read(path.join(js,n))]));
const used=runtimeFiles(modules);
for(const n of modules.keys())if(!used.has(n))fs.unlinkSync(path.join(js,n));
assert(modules.get('product-version.js').includes("'"+version+"'"));
assert(read('public/index.html').includes('v'+version+'<'));
copy('public','app/public');
write('app/package.json',{type:'module',version});
const components=JSON.parse(read('third-party/components.json')).filter(c=>c.production);
for(const c of components){
 const folder='node_modules/'+c.name;
 const pkg=JSON.parse(read(folder+'/package.json'));
 assert.equal(pkg.version,c.version);
 for(const dep of Object.keys(pkg.dependencies??{}))assert(components.some(d=>d.name===dep));
 for(const file of c.licenseFiles)assert(fs.statSync('third-party/'+file).size>0);
 copy(folder,'app/'+folder);
}
copy(node,'node');copy(license,'licenses/NODE-LICENSE');
copy('third-party','third-party');
for(const file of ['LICENSE','NOTICE','docs/LICENSE_POLICY.md'])copy(file);
for(const file of ['Start.command','start.mjs','hdr-probe.mjs','formats.mjs','media-version.mjs','README.md'])copy('packaging/mac/'+file,file);
for(const file of ['jit.json','automatic.json','library.json'])copy('packaging/defaults/'+file,'defaults/'+file);
copy('packaging/release-notes/'+version+'.md','RELEASE-NOTES-ja.md');
const files=[];
function inventory(dir){
 for(const n of fs.readdirSync(dir).sort()){
  const f=path.join(dir,n),st=fs.lstatSync(f);
  if(st.isDirectory()){inventory(f);continue}
  assert(st.isFile()&&!/\.(exe|dll|dylib|node|sqlite|log|cmd|ps1)$/i.test(n),n);
  if(f!==path.join(out,'node')){
   const body=read(f);
   assert(!body.includes('\0')&&!/\/Users\/[^/]+\/|github_pat_|ghp_[a-zA-Z0-9]{30}/.test(body),f);
  }
  files.push({path:path.relative(out,f),bytes:st.size,sha256:sha(f)});
 }
}
inventory(out);
write('manifest.json',{version:1,productVersion:version,buildId:version+'-public-'+sourceCommit.slice(0,7),
 sourceCommit,platform:'darwin-arm64',edition:'public',releaseChannel,publicationReady,
 release:version+'-public-'+sourceCommit.slice(0,7),runtimeMode:'node-only-external-ffmpeg',
 publicationBlockers:publicationReady?[]:['Release candidate only'],
 runtime:process.version,ffmpeg:'external-not-bundled',dependencies:components,files});
exec('/usr/bin/zip',['-Xqr',name+'.zip',name],{cwd:'dist'});
fs.writeFileSync(out+'.zip.sha256',sha(out+'.zip')+'  '+name+'.zip\n',{flag:'wx'});
console.log(out+'.zip',files.length);
