// Verify the extracted tree against the source checkout and embedded manifest.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {macChannel,checkChannel} from '../release-sync.mjs';
const root=fs.realpathSync(process.argv[2]);
const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json')));
assert.equal(manifest.sourceCommit,execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim());
assert.equal(manifest.productVersion,JSON.parse(fs.readFileSync('package.json')).version);
assert.equal(manifest.platform,'darwin-arm64');
assert.equal(manifest.edition,'public');
checkChannel(manifest,macChannel(process.argv.slice(3)));
assert.equal(manifest.runtimeMode,'node-only-external-ffmpeg');
assert.equal(manifest.ffmpeg,'external-not-bundled');
assert.equal(manifest.release,manifest.buildId);
assert.equal(manifest.buildId,manifest.productVersion+'-public-'+manifest.sourceCommit.slice(0,7));
const files=new Map(manifest.files.map(f=>[f.path,f]));
assert.equal(files.size,manifest.files.length);
function walk(dir){
 for(const n of fs.readdirSync(dir)){
  const file=path.join(dir,n),s=fs.lstatSync(file),rel=path.relative(root,file);
  if(s.isDirectory()){walk(file);continue}
  assert(s.isFile(),rel);
  if(rel==='manifest.json')continue;
  const entry=files.get(rel);
  assert(entry,rel);assert.equal(s.size,entry.bytes);
  assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),entry.sha256,rel);
  files.delete(rel);
 }
}
walk(root);
assert.equal(files.size,0);
for(const f of ['Start.command','node'])fs.accessSync(path.join(root,f),fs.constants.X_OK);
console.log(manifest.sourceCommit,manifest.files.length,'files OK');
