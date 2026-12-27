import {parseMovAudioFacts,type MovAudioFacts} from './mov-audio-selection.js';
import {promises as fs} from 'node:fs';
import {readMovieTiming,type MovieTiming} from './mov-presentation-timing.js';
export const MOV_DISPLAY_HEADER_VERSION=1;
/** Track presentation dimensions are observed metadata, not a default SAR. */
export interface MovDisplayHeader {version:1;uniformTrackScale?:true;centerCrop?:{width:number;height:number};apertureChecked?:true;movieTiming?:MovieTiming;audioFacts?:MovAudioFacts;trackId?:number;trackWidth?:number;trackHeight?:number;width?:number;height?:number;matrix?:number[];sar?:[number,number];sarSource?:'pasp'|'tkhd-and-sample-entry';cleanAperture?:'full-sample-zero-offset';issue?:string;scope:'bounded-moov; no sample/timestamp scan'}
const identity=[65536,0,0,0,65536,0,0,0,1073741824];
export function parseMovDisplayHeader(b:Buffer):MovDisplayHeader{
 let movieTiming:MovieTiming|undefined;
 const result=(v:Partial<MovDisplayHeader>):MovDisplayHeader=>({version:1,apertureChecked:true,scope:'bounded-moov; no sample/timestamp scan',...(movieTiming?{movieTiming}:{}),...v});
 try{
  const boxes=(start:number,end:number,padding=false)=>{const out:{type:string;p:number;data:number;end:number}[]=[];for(let p=start;p<end;){if(p+8>end){if(padding&&b.subarray(p,end).every(n=>n===0))break;throw Error('box-header-truncated');}let n=b.readUInt32BE(p),h=8;if(n===1){if(p+16>end)throw Error('large-box-header-truncated');n=Number(b.readBigUInt64BE(p+8));h=16;}if(n===0)n=end-p;if(!Number.isSafeInteger(n)||n<h||p+n>end)throw Error('box-bounds-invalid');out.push({type:b.toString('ascii',p+4,p+8),p,data:p+h,end:p+n});p+=n;}return out;};
  const child=(x:{data:number;end:number})=>boxes(x.data,x.end),one=(a:ReturnType<typeof boxes>,type:string)=>{const v=a.filter(x=>x.type===type);if(v.length!==1)throw Error('missing-or-ambiguous-'+type);return v[0];};
  const root=boxes(0,b.length),moov=one(root,'moov'),mc=child(moov);movieTiming=readMovieTiming(b,boxes,mc);
  const mvhd=one(mc,'mvhd'),mv= b[mvhd.data];if(mv>1)throw Error('mvhd-version-unverified');const mi=mvhd.data+(mv?48:36);if(mi+36>mvhd.end||identity.some((n,i)=>b.readInt32BE(mi+i*4)!==n))throw Error('movie-matrix-unverified');
  if(mc.some(x=>x.type==='clip'))throw Error('movie-crop-unverified');
  const video=mc.filter(x=>x.type==='trak').filter(t=>{const mdia=one(child(t),'mdia'),hdlr=one(child(mdia),'hdlr');return b.toString('ascii',hdlr.data+8,hdlr.data+12)==='vide';});if(video.length!==1)throw Error('primary-video-track-unverified');
  const track=video[0],tc=child(track);if(tc.some(x=>['clip','matt'].includes(x.type)))throw Error('aperture-or-track-crop-unverified');
  const tkhd=one(tc,'tkhd'),ver=b[tkhd.data];if(ver>1)throw Error('tkhd-version-unverified');const matrixAt=tkhd.data+(ver?52:40),dimAt=matrixAt+36;if(dimAt+8!==tkhd.end)throw Error('tkhd-layout-unverified');
  const matrix=Array.from({length:9},(_,i)=>b.readInt32BE(matrixAt+i*4)),trackWidth=b.readUInt32BE(dimAt)/65536,trackHeight=b.readUInt32BE(dimAt+4)/65536,trackId=b.readUInt32BE(tkhd.data+(ver?20:12));
  const stbl=child(one(child(one(child(one(tc,'mdia')),'minf')),'stbl')),stsd=one(stbl,'stsd');if(b.readUInt32BE(stsd.data+4)!==1)throw Error('sample-description-count-unverified');const sample=one(boxes(stsd.data+8,stsd.end),b.toString('ascii',stsd.data+12,stsd.data+16));if(!['avc1','avc3','hvc1','hev1'].includes(sample.type)||sample.p+86>sample.end)throw Error('visual-sample-entry-unverified');
  const width=b.readUInt16BE(sample.p+32),height=b.readUInt16BE(sample.p+34),extra=boxes(sample.p+86,sample.end,true);
  // A track may enlarge the entire sample without cropping it. Require
  // all three apertures to agree and preserve the exact aspect ratio.
  const tapt=tc.filter(x=>x.type==='tapt');
  if(tapt.length>1)throw Error('aperture-ambiguous');
  let uniformTrackScale=false,centerCrop:MovDisplayHeader["centerCrop"];
  if(tapt.length){
   const apertures=child(tapt[0]);
   if(apertures.length!==3||!['clef','prof','enof'].every(t=>apertures.some(x=>x.type===t)))throw Error('aperture-layout-unverified');
   const same=(a:typeof apertures[number],w:number,h:number)=>a.end-a.data===12&&b.readUInt32BE(a.data)===0&&
    b.readUInt32BE(a.data+4)===w*65536&&b.readUInt32BE(a.data+8)===h*65536;
   if(!apertures.every(a=>same(a,trackWidth,trackHeight))){
    if(apertures.every(a=>same(a,width,height))&&trackWidth*height===trackHeight*width)uniformTrackScale=true;
    else{
     const clean=one(apertures,'clef');
     if(trackWidth!==width||trackHeight!==height||!same(one(apertures,'prof'),width,height)||
        !same(one(apertures,'enof'),width,height)||clean.end-clean.data!==12||b.readUInt32BE(clean.data)!==0)
      throw Error('aperture-dimensions-unverified');
     const w=b.readUInt32BE(clean.data+4)/65536,h=b.readUInt32BE(clean.data+8)/65536;
     if(![width,height,w,h].every(n=>Number.isInteger(n)&&n>=2&&n%2===0)||w>width||h>height||
       (width-w)%4||(height-h)%4)throw Error('aperture-dimensions-unverified');
     centerCrop={width:w,height:h};
    }
   }
  }
  const claps=extra.filter(x=>x.type==='clap');if(claps.length>1)throw Error('clean-aperture-ambiguous');if(claps.length){const c=claps[0];if(c.end-c.data!==32)throw Error('clean-aperture-layout-invalid');const v=Array.from({length:8},(_,i)=>b.readUInt32BE(c.data+i*4));if(!v[1]||!v[3]||!v[5]||!v[7])throw Error('clean-aperture-denominator-invalid');if(v[0]!==(centerCrop?.width??width)*v[1]||v[2]!==(centerCrop?.height??height)*v[3]||b.readInt32BE(c.data+16)!==0||b.readInt32BE(c.data+24)!==0)throw Error('clean-aperture-nonidentity');}
  if((uniformTrackScale||centerCrop)&&!claps.length)throw Error('aperture-dimensions-unverified');
  if(!Number.isInteger(trackWidth)||!Number.isInteger(trackHeight)||trackWidth<=0||trackHeight<=0||width<=0||height<=0)throw Error('track-dimensions-unverified');
  const pasps=extra.filter(x=>x.type==='pasp');if(pasps.length>1)throw Error('pasp-ambiguous');let sar:[number,number]=[trackWidth*height,trackHeight*width],sarSource:MovDisplayHeader['sarSource']='tkhd-and-sample-entry';
  if(pasps.length){const p=pasps[0];if(p.end-p.data!==8)throw Error('pasp-layout-unverified');const h=b.readUInt32BE(p.data),v=b.readUInt32BE(p.data+4);if(!h||!v||Math.abs(h/v-sar[0]/sar[1])>1e-4)throw Error('pasp-track-dimensions-conflict');sar=[h,v];sarSource='pasp';}
  const gcd=(a:number,c:number):number=>c?gcd(c,a%c):a,g=gcd(...sar);sar=[sar[0]/g,sar[1]/g];const audioFacts=parseMovAudioFacts(b);return result({...(uniformTrackScale?{uniformTrackScale:true as const}:{}),...(audioFacts.tracks.length>1||audioFacts.issue?{audioFacts}:{}),trackId,trackWidth,trackHeight,width,height,matrix,sar,sarSource,...(centerCrop?{centerCrop}:claps.length?{cleanAperture:'full-sample-zero-offset' as const}:{})});
 }catch(e){return result({issue:e instanceof Error?e.message:String(e)});}
}
export async function inspectMovDisplayHeader(f:{path:string;size:number;mtimeMs:number},signal?:AbortSignal):Promise<MovDisplayHeader>{
 const h=await fs.open(f.path,'r');try{const before=await h.stat();if(before.size!==f.size||before.mtimeMs!==f.mtimeMs)throw Error('MOV source changed');let p=0,result:MovDisplayHeader|undefined;
  for(let count=0;p+8<=f.size&&count<256;count++){signal?.throwIfAborted();const header=Buffer.alloc(16),r=await h.read(header,0,Math.min(16,f.size-p),p);if(r.bytesRead<8)break;let n=header.readUInt32BE(0),head=8;if(n===1){if(r.bytesRead<16)break;n=Number(header.readBigUInt64BE(8));head=16;}if(n===0)n=f.size-p;if(!Number.isSafeInteger(n)||n<head||p+n>f.size)break;if(header.toString('ascii',4,8)==='moov'){if(n>8*1024*1024)throw Error('MOV moov exceeds bounded geometry limit');const b=Buffer.alloc(n),read=await h.read(b,0,n,p);if(read.bytesRead!==n)throw Error('MOV moov truncated');result=parseMovDisplayHeader(b);break;}p+=n;}
  const after=await fs.stat(f.path);if(after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ino!==before.ino||after.dev!==before.dev)throw Error('MOV source changed during geometry read');return result??{version:1,scope:'bounded-moov; no sample/timestamp scan',issue:'bounded-moov-not-found'};
 }finally{await h.close();}
}




