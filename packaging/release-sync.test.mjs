import test from'node:test';import assert from'node:assert/strict';import{assertReleasePair}from'./release-sync.mjs';
const fixture=edition=>({packageVersion:'0.4.1',appVersion:'0.4.1',notesVersion:'0.4.1',individualGrants:0,bundledNode:true,bundledRuntime:edition==='private',manifest:{edition,runtimeMode:edition==='public'?'node-only-external-ffmpeg':'bundled-private',productVersion:'0.4.1',release:'0.4.1-'+edition+'-'+(edition==='private'?'a':'b').repeat(7),buildId:'0.4.1-'+edition+'-'+(edition==='private'?'a':'b').repeat(7),sourceCommit:(edition==='private'?'a':'b').repeat(40),publicationReady:false,publicationBlockers:['source provision incomplete']}});
test('synchronized SemVer permits different source SHAs but preserves publication blockers',()=>{const r=assertReleasePair(fixture('private'),fixture('public'));assert.equal(r.version,'0.4.1');assert.equal(r.publicationReady,false);assert.throws(()=>assertReleasePair(fixture('private'),fixture('public'),{requirePublicationReady:true}),/Publication blocked/);});
test('mismatched source, app, notes, manifest, runtime or individual defaults fail closed',()=>{
 for(const change of[{packageVersion:'0.4.2'},{appVersion:'0.4.0'},{notesVersion:'0.3.0'},{individualGrants:1},{bundledNode:false},{manifest:{...fixture('public').manifest,productVersion:'0.4.2'}},{manifest:{...fixture('public').manifest,sourceCommit:'c'.repeat(40)}}])assert.throws(()=>assertReleasePair(fixture('private'),{...fixture('public'),...change}));
});

test('same SemVer cannot hide different MPEG-2 package feature flags',()=>{const a=fixture('private'),b=fixture('public');a.manifest.candidateFeatures={mpeg2BoundExpansion:'automatic-v1'};assert.throws(()=>assertReleasePair(a,b),/feature flags/);b.manifest.candidateFeatures={mpeg2BoundExpansion:'automatic-v1'};assert.equal(assertReleasePair(a,b).versionsMatch,true);});

import {assertPublicPlatforms,macChannel} from './release-sync.mjs';
import {REQUIRED_PLAYBACK_CASES} from './playback-compatibility-gate.mjs';
const sha='b'.repeat(40);
function platformFixture(platform,stable=false){
 const c=fixture('public');
 Object.assign(c.manifest,{platform,releaseChannel:stable?'stable':'rc',publicationReady:stable,
  publicationBlockers:stable?[]:['RC'],ffmpeg:'external-not-bundled'});
 return c;
}
test('Mac packaging defaults to RC and requires one explicit stable switch',()=>{
 assert.equal(macChannel([]),'rc');
 assert.equal(macChannel(['--release-candidate']),'rc');
 assert.equal(macChannel(['--stable']),'stable');
 for(const args of [['--stabel'],['--stable','--release-candidate']])assert.throws(()=>macChannel(args));
});
test('Public platforms require a matching full SHA, version, channel, policy and external runtime',()=>{
 const w=platformFixture('win32-x64'),m=platformFixture('darwin-arm64');
 assert.equal(assertPublicPlatforms(w,m,sha).publicationReady,false);
 for(const patch of [{sourceCommit:sha.slice(0,-1)+'c'},{platform:'win32-x64'},{productVersion:'0.4.2'},
  {publicationReady:true},{releaseChannel:'stable'},{publicationBlockers:[]},{candidateFeatures:{extra:true}}])
  assert.throws(()=>assertPublicPlatforms(w,{...m,manifest:{...m.manifest,...patch}},sha));
 for(const patch of [{individualGrants:1},{bundledRuntime:true},{bundledNode:false},{appVersion:'0.4.2'}])
  assert.throws(()=>assertPublicPlatforms(w,{...m,...patch},sha));
 assert.throws(()=>assertPublicPlatforms(w,m,sha,{requirePublicationReady:true}));
});
test('Public stable packaging does not bypass per-platform playback evidence',()=>{
 const w=platformFixture('win32-x64',true),m=platformFixture('darwin-arm64',true);
 const options={channel:'stable',requirePublicationReady:true};
 assert.equal(assertPublicPlatforms(w,m,sha,{channel:'stable'}).publicationReady,false);
 assert.throws(()=>assertPublicPlatforms(w,m,sha,options));
 const editions=[w,m].map(c=>({edition:'public',platform:c.manifest.platform,sourceCommit:sha,
  normalVfrPreserved:true,audioEndpointToleranceMs:64,individualDefaultsEmpty:true,
  cases:REQUIRED_PLAYBACK_CASES.map(id=>({id,passed:true,verification:'automatic-test'}))}));
 const compatibilityEvidence={version:'playback-compatibility-evidence-v1',passed:true,editions};
 const check=()=>assertPublicPlatforms(w,m,sha,{...options,compatibilityEvidence});
 assert(check().publicationReady);
 editions[1].cases[0].passed=false;assert.throws(check);
 editions[1].cases[0].passed=true;editions.pop();assert.throws(check);
});
test('cross-edition synchronization still rejects different product versions',()=>{
 const p=fixture('public');p.appVersion=p.notesVersion=p.packageVersion=p.manifest.productVersion='0.4.2';
 p.manifest.release=p.manifest.buildId='0.4.2-public-bbbbbbb';
 assert.throws(()=>assertReleasePair(fixture('private'),p),/Private\/Public product versions/);
});
