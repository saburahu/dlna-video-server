import {execFileSync} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';

// Both build targets ship packaging/defaults. The Mac launcher must not
// silently replace user settings on upgrade or maintain a second policy.
export async function installMacFormats(directory,binary,defaults=new URL('../defaults/',import.meta.url)){
 const names=['jit.json','automatic.json','library.json'];
 const files=await Promise.all(names.map(async name=>{
  const body=await readFile(new URL(name,defaults),'utf8');
  JSON.parse(body);
  return {name,body};
 }));
 const listing=option=>execFileSync(binary,['-hide_banner',option],{encoding:'utf8',timeout:10000});
 for(const [option,required] of [
  ['-filters',['colorspace','bwdif','scale','aresample','fps','showinfo']],
  ['-encoders',['libx264','mpeg2video','aac']],
  ['-decoders',['h264','hevc','aac','pcm_s16be','pcm_s16le']]
 ]){
  const available=new Set(listing(option).split('\n').map(line=>line.trim().split(/\s+/)[1]));
  for(const name of required)if(!available.has(name))throw Error('FFmpeg '+option+' missing: '+name);
 }
 await mkdir(directory,{recursive:true,mode:0o700});
 const created=[];
 for(const {name,body} of files){
  try{
   await writeFile(path.join(directory,name),body,{flag:'wx',mode:0o600});
   created.push(name);
  }catch(error){if(error.code!=='EEXIST')throw error;}
 }
 return created;
}
