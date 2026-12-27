import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {execFileSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';

export function checkHost(platform,arch,version) {
  const [major,minor]=version.split('.').map(Number);
  if(platform!=='darwin'||arch!=='arm64') throw Error('Apple Silicon用のNode.jsをネイティブで起動してください。');
  if(!(major>24||major===24&&minor>=22)) throw Error('Node.js 24.22.0以上が必要です。');
}
export function acquire(home) {
  fs.mkdirSync(home,{recursive:true,mode:0o700});
  const db=new DatabaseSync(path.join(home,'instance.sqlite'));
  try {db.exec('BEGIN IMMEDIATE');} catch(e) {db.close();throw e;}
  return db;
}
export async function preflight(port,host) {
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('ポート設定が不正です');
  await new Promise((resolve,reject)=>{
    const server=net.createServer();
    server.once('error',reject);
    server.listen(port,host,()=>server.close(resolve));
  });
}
export function environment(home,bin) {
  return {PT3_DATA_DIR:home,PT3_LOG_DIR:path.join(home,'logs'),PT3_SHADOW_DIR:path.join(home,'playback-shadow'),
    PT3_EXPERIMENTAL_CATALOG_DIR:path.join(home,'experimental-catalog'),
    PT3_FFMPEG_MAJOR:bin.major,PT3_FFMPEG:bin.ffmpeg,PT3_FFPROBE:bin.ffprobe,PT3_HDR_FFMPEG:bin.ffmpeg};
}
import {acceptableVersion,sameBuild} from './media-version.mjs';

export function mediaTools(directory,run=execFileSync) {
  const directories=directory?[directory]:['/opt/homebrew/opt/ffmpeg-full/bin','/opt/homebrew/bin','/usr/local/bin'];
  for(const dir of directories){
    if(!path.isAbsolute(dir))throw Error('FFmpegのフォルダーを絶対パスで指定してください。');
    const ffmpeg=path.join(dir,'ffmpeg'),ffprobe=path.join(dir,'ffprobe');
    if(![ffmpeg,ffprobe].every(f=>fs.statSync(f,{throwIfNoEntry:false})?.isFile()))continue;
    const [v,p]=[ffmpeg,ffprobe].map(f=>run(f,['-version'],{encoding:'utf8',timeout:15000}));
    if(!acceptableVersion(v)||!acceptableVersion(p)||!sameBuild(v,p)||v.includes('--enable-nonfree'))
      throw Error('同じビルドのFFmpeg・ffprobe（7.1.2以上、nonfree以外）が必要です。');
    console.log(v.split('\n')[0]);
    return {ffmpeg,ffprobe,major:v.split(' ')[2].split('.')[0]};
  }
  throw Error('FFmpegとffprobeがありません。README.md の導入手順を確認してください。');
}

export async function hlgDiagnostic(binary,loadFilter=()=>import('./app/src/hdr-normalization.js')){
  try{
    const {hdrSpatialFilter,HDR_VT_RECIPE}=await loadFilter();
    if(!HDR_VT_RECIPE)throw Error('VideoToolbox recipe unavailable');
    const {probeHlg}=await import('./hdr-probe.mjs');
    const ramp=probeHlg(binary,hdrSpatialFilter({fitWidth:1920,fitHeight:1080}));
    return {unified:true,ready:true,gpuChecked:true,hlgOnly:true,acceleration:HDR_VT_RECIPE,ramp,reason:'HLGからSDRへの変換が有効です。PQは対象外です。'};
  }catch{
    return {unified:true,ready:false,reason:'HLGの復号・転送・色変換の確認に失敗しました。',help:'SDR動画と放送録画を利用できます。'};
  }
}

export async function launch({local=false}={}) {
  checkHost(process.platform,process.arch,process.versions.node);
  const home=path.join(os.homedir(),'Library','Application Support','DLNA Video Server Public');
  process.umask(0o077);
  const config=path.join(home,'ffmpeg-dir.txt');
  const bin=mediaTools(fs.existsSync(config)?fs.readFileSync(config,'utf8').trim():undefined);
  const icd='/opt/homebrew/opt/molten-vk/etc/vulkan/icd.d/MoltenVK_icd.json';
  if(!process.env.VK_DRIVER_FILES&&fs.existsSync(icd))process.env.VK_DRIVER_FILES=icd;
  let guard;
  try {
    guard=acquire(home);
  } catch(error) {
    // SQLite BUSY on the instance guard only. Preserve other startup errors.
    if(error.code!=='ERR_SQLITE_ERROR'||error.errcode!==5)throw error;
    console.error([
      'DLNA Video Server はすでに起動しています。',
      '起動中のサーバーはそのまま利用できます。',
      '別のバージョンに切り替える場合は、先に起動したターミナルで Control+C を押し、',
      '終了してから Start.command をもう一度開いてください。'
    ].join('\n'));
    process.exitCode=1;
    return;
  }
  process.once('exit',()=>guard.close());
  const file=path.join(home,'settings.json');
  const port=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')).port:19091;
  await preflight(port,local?'127.0.0.1':'0.0.0.0');
  if(!fs.existsSync(file)) fs.writeFileSync(file,JSON.stringify({port,friendlyName:'DLNA Video Server Public',profile:'regza-zp2-buffered'}),{flag:'wx'});
  for(const key of Object.keys(process.env))if(key.startsWith('PT3_'))delete process.env[key];
  Object.assign(process.env,environment(home,bin));
  if(local) Object.assign(process.env,{PT3_BIND_LOOPBACK:'1',PT3_DISABLE_SSDP:'1'});
  process.env.PT3_BUILD_ID=JSON.parse(fs.readFileSync(new URL('./manifest.json',import.meta.url))).buildId;
  const report=await hlgDiagnostic(bin.ffmpeg);
  process.env.PT3_HDR_RUNTIME_DIAGNOSTIC=JSON.stringify(report);
  console.log(report.reason,report.help??'');
  const {installMacFormats}=await import('./formats.mjs');
  await installMacFormats(process.env.PT3_EXPERIMENTAL_CATALOG_DIR,bin.ffmpeg,new URL('./defaults/',import.meta.url));
  process.chdir(home);
  console.log('管理画面 http://localhost:'+port+'  停止は Control+C');
  await import('./app/src/server.js');
}
