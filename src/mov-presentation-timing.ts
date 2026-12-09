import assert from 'node:assert/strict';

interface Box {type:string;data:number;end:number}
export interface MovieTrackTiming {
 id:number;
 kind:string;
 movieDuration:number;
 mediaScale:number;
 mediaDuration:number;
 edit?:{duration:number;start:number};
 last?:{pts:number;duration:number};
}
export interface MovieTiming {movieScale:number;movieDuration:number;tracks:MovieTrackTiming[]}

/** Read the bounded moov already fetched for geometry. Unsupported edits and
 * sample-table layouts retain the original duration policy. */
export function readMovieTiming(b:Buffer, boxes:(from:number,to:number)=>Box[], movie:Box[]):MovieTiming|undefined {
 try{
  const children=(box:Box)=>boxes(box.data,box.end);
  const one=(items:Box[],kind:string)=>{const found=items.filter(box=>box.type===kind);assert.equal(found.length,1);return found[0];};
  const size=(box:Box)=>box.end-box.data;
  const uint=(at:number,long:boolean)=>long?Number(b.readBigUInt64BE(at)):b.readUInt32BE(at);
  const header=(box:Box)=>{
   const version=b[box.data];assert.ok(version<=1&&size(box)>=(version?32:20));
   return {scale:b.readUInt32BE(box.data+(version?20:12)),duration:uint(box.data+(version?24:16),!!version)};
  };
  const mv=header(one(movie,'mvhd'));
  const tracks=movie.filter(box=>box.type==='trak').map(box=>{
   const tr=children(box),tk=one(tr,'tkhd'),version=b[tk.data];assert.ok(version<=1&&size(tk)>=(version?36:24));
   const md=children(one(tr,'mdia')),m=header(one(md,'mdhd')),handler=one(md,'hdlr');
   const kind=b.toString('ascii',handler.data+8,handler.data+12);
   const timing:MovieTrackTiming={id:b.readUInt32BE(tk.data+(version?20:12)),kind,movieDuration:uint(tk.data+(version?28:20),!!version),mediaScale:m.scale,mediaDuration:m.duration};
   const ed=tr.filter(box=>box.type==='edts');
   if(ed.length!==1||!['vide','soun'].includes(kind))return timing;
   const el=children(ed[0]).filter(box=>box.type==='elst');
   if(el.length!==1)return timing;
   const e=el[0],v=b[e.data];
   if(v>1||size(e)!==(v?28:20)||b.readUInt32BE(e.data+4)!==1||b.readInt32BE(e.end-4)!==65536)return timing;
   const start=v?Number(b.readBigInt64BE(e.data+16)):b.readInt32BE(e.data+12);
   const duration=uint(e.data+8,!!v);
   if(start<0||!Number.isSafeInteger(start)||!Number.isSafeInteger(duration)||duration!==timing.movieDuration)return timing;
   timing.edit={duration,start};
   if(kind!=='vide')return timing;
   const sample=children(one(children(one(md,'minf')),'stbl'));
   const composition=sample.filter(box=>box.type==='ctts');
   if(composition.length!==1)return timing;
   timing.last=lastCompositionSample(b,one(sample,'stts'),composition[0],[...sample].find(box=>box.type==='stsz'),timing.mediaDuration);
   return timing;
  });
  return {movieScale:mv.scale,movieDuration:mv.duration,tracks};
 }catch {return undefined;}
}

/** Intersect decode and composition runs. Within any intersection, the last
 * sample has the greatest presentation timestamp and end. No sample payloads. */
function lastCompositionSample(b:Buffer,decode:Box,composition:Box,sizes:Box|undefined,mediaDuration:number){
 const dc=b.readUInt32BE(decode.data+4),cc=b.readUInt32BE(composition.data+4),v=b[composition.data];
 if(b[decode.data]!==0||v>1||dc<1||cc<1||dc+cc>65536||decode.end-decode.data!==8+8*dc||
    composition.end-composition.data!==8+8*cc||!sizes||sizes.end-sizes.data<12)return;
 const samples=b.readUInt32BE(sizes.data+8);
 let i=0,j=0,d=0,c=0,next=0,count=0,delta=0,offset=0,last:MovieTrackTiming['last'];
 while(i<dc||d){
  if(!d){const at=decode.data+8+8*i++;d=b.readUInt32BE(at);delta=b.readUInt32BE(at+4);}
  if(!c){if(j===cc)return;const at=composition.data+8+8*j++;c=b.readUInt32BE(at);offset=v?b.readInt32BE(at+4):b.readUInt32BE(at+4);}
  if(!d||!c||!delta)return;
  const run=Math.min(d,c),end=next+run*delta,p=end-delta+offset;
  if(!Number.isSafeInteger(end)||!Number.isSafeInteger(p+delta))return;
  if(!last||p>last.pts){if(last&&p+delta<last.pts+last.duration)return;last={pts:p,duration:delta};}
  else if(p===last.pts||p+delta>last.pts+last.duration)return;
  next=end;count+=run;d-=run;c-=run;
 }
 return j===cc&&!c&&count===samples&&Number.isSafeInteger(mediaDuration)&&last&&
  (next===mediaDuration||last.pts+last.duration===mediaDuration)?last:undefined;
}

export function movEditPresentationEnd(probe:any,timing:MovieTiming|undefined):number|undefined{
 if(!timing||!Number.isSafeInteger(timing.movieScale)||timing.movieScale<=0||Number(probe.format?.start_time)!==0)return;
 const raw=Number(probe.format?.duration);
 const videos=probe.streams?.filter((s:any)=>s.codec_type==='video')??[];
 const trackFor=(stream:any)=>timing.tracks.find(t=>t.id===Number(stream.id));
 const source=videos[0],video=trackFor(source??{});
 if(videos.length!==1||!video||video.kind!=='vide'||!video.edit||!video.last||source.disposition?.attached_pic||
    Number(source.start_time)!==0||video.movieDuration!==timing.movieDuration||
    ![raw,Number(source.duration),video.mediaScale].every(x=>Number.isFinite(x)&&x>0))return;
 if(Math.abs(Number(source.duration)-raw)>1/timing.movieScale)return;
 const end=video.edit.duration/timing.movieScale,last=(video.last.pts-video.edit.start)/video.mediaScale;
 const lastDuration=video.last.duration/video.mediaScale;
 if(!(end>raw&&raw<=last&&last<end&&Math.abs(last+lastDuration-end)<=1/timing.movieScale&&end-raw<=2*lastDuration))return;
 for(const stream of probe.streams.filter((s:any)=>s.codec_type==='audio')){
  const audio=trackFor(stream),duration=Number(stream.duration);
  if(!audio?.edit||audio.kind!=='soun'||Number(stream.start_time)!==0||!Number.isFinite(duration)||duration<=0||
     Math.abs(audio.edit.duration/timing.movieScale-duration)>1/timing.movieScale||duration>raw)return;
 }
 return end;
}
export function jitPresentationDuration(probe:any,allowEdit=true):number{
 return (allowEdit?probe?.movPresentation?.end:undefined)??Number(probe?.format?.duration);
}
