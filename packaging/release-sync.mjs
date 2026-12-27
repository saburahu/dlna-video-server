// Offline candidate gate. No Git tags, network requests or publishing actions.
import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import{pathToFileURL}from'node:url';
import{assertPlaybackCompatibility}from'./playback-compatibility-gate.mjs';
function checkEdition(edition,c,requirePublicationReady){
  assert.equal(c.manifest.edition,edition);assert.match(c.packageVersion,/^\d+\.\d+\.\d+$/);
  for(const v of[c.manifest.productVersion,c.appVersion,c.notesVersion])assert.equal(v,c.packageVersion,'Product SemVer mismatch');
  assert.ok(c.manifest.release.startsWith(c.packageVersion+'-'),'Build ID must retain product SemVer');
  assert.match(c.manifest.sourceCommit,/^[a-f\d]{40}$/);assert.ok(c.manifest.buildId.includes(c.manifest.sourceCommit.slice(0,7)));
  assert.equal(c.bundledNode,true,'Bundled Node required');if(edition==='private')assert.equal(c.bundledRuntime,true,'Private requires bundled FFmpeg');else{assert.equal(c.bundledRuntime,false,'Public must not bundle FFmpeg');assert.equal(c.manifest.runtimeMode,'node-only-external-ffmpeg');}
  assert.equal(c.individualGrants,0,'Distribution defaults must not enroll an individual');
  if(requirePublicationReady)assert.equal(c.manifest.publicationReady,true,'Publication blocked: '+(c.manifest.publicationBlockers??[]).join('; '));
  return c.packageVersion;
}
export function macChannel(args){
 assert(args.length===0||args.length===1&&['--stable','--release-candidate'].includes(args[0]),'Expected --stable or --release-candidate');
 return args[0]==='--stable'?'stable':'rc';
}
export function checkChannel(m,channel){
 assert(['rc','stable'].includes(channel));
 assert.equal(m.releaseChannel,channel,'Release channel mismatch');
 assert.equal(m.publicationReady,channel==='stable','Inconsistent publication flag');
 assert(Array.isArray(m.publicationBlockers));
 if(channel==='stable')assert.deepEqual(m.publicationBlockers,[]);
 else assert(m.publicationBlockers.length>0,'RC must retain a blocker');
}
export function assertPublicPlatforms(windows,mac,sha,{channel='rc',compatibilityEvidence,requirePublicationReady=false}={}){
 assert.match(sha,/^[0-9a-f]{40}$/);
 if(requirePublicationReady)assert.equal(channel,'stable');
 const builds=[];
 for(const [platform,c] of [['win32-x64',windows],['darwin-arm64',mac]]){
  const m=c.manifest;
  checkEdition('public',c,requirePublicationReady);
  checkChannel(m,channel);
  assert.equal(m.platform,platform);
  assert.equal(m.sourceCommit,sha,'Unexpected source SHA');
  assert.equal(m.buildId,c.packageVersion+'-public-'+sha.slice(0,7));
  assert.equal(m.release,m.buildId);
  assert.equal(m.ffmpeg,'external-not-bundled');
  builds.push({edition:'public',platform,sourceCommit:sha,buildId:m.buildId});
 }
 assert.equal(windows.packageVersion,mac.packageVersion);
 assert.deepEqual(windows.manifest.candidateFeatures??{},mac.manifest.candidateFeatures??{});
 if(requirePublicationReady||compatibilityEvidence){
  for(const build of builds){
   const entries=compatibilityEvidence?.editions?.filter(e=>e.edition==='public'&&e.platform===build.platform);
   assert.equal(entries?.length,1,'Expected one playback evidence record per platform');
   assertPlaybackCompatibility({...compatibilityEvidence,editions:entries},[build]);
  }
 }
 return {version:mac.packageVersion,channel,builds,compatibilityVerified:!!compatibilityEvidence,
  publicationReady:channel==='stable'&&!!compatibilityEvidence};
}
export function assertReleasePair(privateCandidate,publicCandidate,{requirePublicationReady=false,compatibilityEvidence}={}){
 const entries=[['private',privateCandidate],['public',publicCandidate]];
 const versions=entries.map(([edition,c])=>{
  return checkEdition(edition,c,requirePublicationReady);
 });assert.equal(versions[0],versions[1],'Private/Public product versions must match');
 assert.deepEqual(privateCandidate.manifest.candidateFeatures??{},publicCandidate.manifest.candidateFeatures??{},'Private/Public runtime feature flags must match');
 const builds=entries.map(([edition,c])=>({edition,sourceCommit:c.manifest.sourceCommit,buildId:c.manifest.buildId}));
 if(requirePublicationReady||compatibilityEvidence)assertPlaybackCompatibility(compatibilityEvidence,builds);
 return {version:versions[0],versionsMatch:true,compatibilityVerified:!!compatibilityEvidence,publicationReady:entries.every(([,c])=>c.manifest.publicationReady===true),builds};
}
export async function commonCodeParity(privateRoot,publicRoot){
 const files=['media-catalog-index.ts','mpeg2-jit-target.ts',"automatic-jit-client.ts","automatic-wmapro-input.ts","catalog-background.ts","client-family-discovery.ts","container-aac-pair.ts","dbr-color-headers.ts","device-description-scope.ts","mpeg2-color-normalization.ts","mpeg2-input-scope.ts","mpeg2-trial-settings.ts","receiver-compatibility-axes.ts","receiver-mpeg2-trial.ts","receiver-playback-profile.ts",'catalog-jit-candidate.ts','experimental-jit.ts','wma-input-permission.ts','wma-input-scope.ts','dual-audio-permission-proposal.ts','prepare-dual-audio-receiver-proposal.ts','jit-server.ts','jit-stream.ts','jit-dual-audio.ts','jit-audio-clock.ts','jit-segment.ts','jit-seek.ts','receiver-cfr-trial.ts','receiver-wmv-cfr-trial.ts','receiver-h264-avi-cfr-trial.ts','ts-stability-audit.ts','core.ts','time-seek.ts'];
 const normalize=s=>s.replaceAll('\r\n','\n').replaceAll('bind-c0004-artifact.js','file-fingerprint.js').replaceAll('verified-angel-normalized-artifact-v1','verified-sampleA-normalized-artifact-v1');
 for(const name of files){const [a,b]=await Promise.all([privateRoot,publicRoot].map(root=>fs.readFile(path.join(root,'src',name),'utf8')));assert.equal(normalize(a),normalize(b),'Unexpected common playback divergence: '+name);}
 return {compared:files.length,matched:true,normalizations:['line endings','historical fingerprint module name','historical policy schema alias'],intentionalDifferences:['Public localhost management and source containment','Public explicit external runtime override','Private development tools and non-runtime research tests']};
}
async function candidate(source,distribution,platform){
 const read=async f=>JSON.parse(await fs.readFile(f,'utf8'));
 const pkg=await read(path.join(source,'package.json')),manifest=await read(path.join(distribution,'manifest.json'));
 const text=await fs.readFile(path.join(distribution,'app/src/product-version.js'),'utf8'),appVersion=/PRODUCT_VERSION\s*=\s*['"]([^'"]+)/.exec(text)?.[1];
 const notes=await fs.readFile(path.join(distribution,'RELEASE-NOTES-ja.md'),'utf8'),notesVersion=/v(\d+\.\d+\.\d+)/.exec(notes)?.[1];
 const policy=await read(path.join(distribution,'defaults/jit.json'));
 let individualGrants=0;for(const name of['capabilities','clientAdmissions','clientTrials','dualAudioPermissions','wmaInputPermissions','receiverCfrTrials','receiverWmvCfrTrials','receiverH264AviCfrTrials'])individualGrants+=(policy[name]??[]).length;
 if(platform){
  const node=platform==='darwin-arm64'?'node':'runtime/node.exe';
  const bundledNode=(await fs.lstat(path.join(distribution,node))).isFile();
  const files=await fs.readdir(distribution,{recursive:true});
  const bundledRuntime=files.some(f=>/^(?:ffmpeg|ffprobe)(?:\.exe)?$|^(?:lib)?(?:avcodec|avformat|avutil|x264)[.\d-].*\.(?:dll|dylib)$/i.test(path.basename(f)));
  return {packageVersion:pkg.version,manifest,appVersion,notesVersion,individualGrants,bundledRuntime,bundledNode};
 }
 const bundledRuntime=(await Promise.all(['node','ffmpeg','ffprobe'].map(n=>fs.stat(path.join(distribution,'runtime',n+'.exe')).then(s=>s.isFile()).catch(()=>false)))).every(Boolean);
 return {packageVersion:pkg.version,manifest,appVersion,notesVersion,individualGrants,bundledRuntime,bundledNode:await fs.stat(path.join(distribution,'runtime/node.exe')).then(s=>s.isFile()).catch(()=>false)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2).filter(v=>v!=='--for-publication'),at=args.indexOf('--compatibility-evidence');let compatibilityEvidence;
 if(at>=0){assert.ok(args[at+1],'Compatibility evidence path required');compatibilityEvidence=JSON.parse(await fs.readFile(args[at+1],'utf8'));args.splice(at,2);}
 if(args[0]==='--public-platforms'){
  const [,source,windows,mac,sha,...flags]=args;
  assert(mac&&sha,'Expected Public source, Windows package, Mac package, full SHA and optional --stable');
  const result=assertPublicPlatforms(await candidate(source,windows,'win32-x64'),await candidate(source,mac,'darwin-arm64'),sha,
   {channel:macChannel(flags),requirePublicationReady:process.argv.includes('--for-publication'),compatibilityEvidence});
  console.log(JSON.stringify(result,null,2));
 }else{
 assert.equal(args.length,4,'Private source, Public source, Private package, Public package required');
 console.log(JSON.stringify({...assertReleasePair(await candidate(args[0],args[2]),await candidate(args[1],args[3]),{requirePublicationReady:process.argv.includes('--for-publication'),compatibilityEvidence}),common:await commonCodeParity(args[0],args[1])},null,2));
}
}
