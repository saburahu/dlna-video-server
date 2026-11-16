/** Bounded moov facts. Original streams remain facts; this is not an APAC decoder. */
export interface MovAudioTrack {trackId:number;enabled:boolean;alternateGroup:number;sampleEntry:string;references:Record<string,number[]>}
export interface MovAudioFacts {version:1;tracks:MovAudioTrack[];issue?:string}
export function parseMovAudioFacts(b:Buffer):MovAudioFacts{
 try{const boxes=(start:number,end:number)=>{const out:{type:string;data:number;end:number}[]=[];for(let p=start;p<end;){if(p+8>end)throw Error('audio-box-header');let n=b.readUInt32BE(p),h=8;if(n===1){n=Number(b.readBigUInt64BE(p+8));h=16;}if(n===0)n=end-p;if(!Number.isSafeInteger(n)||n<h||p+n>end)throw Error('audio-box-bounds');out.push({type:b.toString('ascii',p+4,p+8),data:p+h,end:p+n});p+=n;}return out;},one=(a:ReturnType<typeof boxes>,t:string)=>{const v=a.filter(x=>x.type===t);if(v.length!==1)throw Error('audio-box-ambiguous:'+t);return v[0];},children=(x:{data:number;end:number})=>boxes(x.data,x.end),moov=one(boxes(0,b.length),'moov'),tracks:MovAudioTrack[]=[];
 for(const t of children(moov).filter(x=>x.type==='trak')){const tc=children(t),mdia=one(tc,'mdia'),mc=children(mdia),hdlr=one(mc,'hdlr');if(b.toString('ascii',hdlr.data+8,hdlr.data+12)!=='soun')continue;const tk=one(tc,'tkhd'),v=b[tk.data];if(v>1||tk.end-tk.data!==(v?96:84))throw Error('audio-tkhd-layout');const stbl=one(children(one(mc,'minf')),'stbl'),stsd=one(children(stbl),'stsd');if(b.readUInt32BE(stsd.data+4)!==1)throw Error('audio-sample-description-count');const entries=boxes(stsd.data+8,stsd.end);if(entries.length!==1)throw Error('audio-sample-description-layout');const references:Record<string,number[]>={};for(const ref of tc.filter(x=>x.type==='tref'))for(const r of children(ref)){if((r.end-r.data)%4||references[r.type])throw Error('audio-reference-layout');references[r.type]=[];for(let p=r.data;p<r.end;p+=4)references[r.type].push(b.readUInt32BE(p));}tracks.push({trackId:b.readUInt32BE(tk.data+(v?20:12)),enabled:!!(b.readUIntBE(tk.data+1,3)&1),alternateGroup:b.readInt16BE(tk.data+(v?46:34)),sampleEntry:entries[0].type,references});}
 if(new Set(tracks.map(t=>t.trackId)).size!==tracks.length)throw Error('audio-track-id-duplicate');return{version:1,tracks};}catch(e){return{version:1,tracks:[],issue:String(e)};}
}
/** A verified alternate recording, not an independent language/dual-audio track.
 * Apple TN3177: enabled AAC stereo is the fallback for disabled spatial audio.
 * Require both moov grouping and stream identity; names/ordering are not evidence.
 */
export function movAudioSelection(probe:any){
 const audio=probe?.streams?.filter((s:any)=>s.codec_type==='audio')??[],facts:MovAudioFacts|undefined=probe?.movDisplayHeader?.audioFacts;if(audio.length!==2||facts?.version!==1||facts.issue||facts.tracks.length!==2)return;
 const id=(s:any)=>typeof s.id==='string'?Number(s.id):NaN,entries=audio.map((s:any)=>({s,t:facts.tracks.find(t=>t.trackId===id(s))}));if(entries.some((x:any)=>!x.t))return;
 const main=entries.find((x:any)=>x.t.enabled),alt=entries.find((x:any)=>!x.t.enabled);if(!main||!alt||entries.filter((x:any)=>x.t.enabled).length!==1)return;
 const a=main.s,x=alt.s;if(a.codec_name!=='aac'||a.profile!=='LC'||a.channels!==2||a.channel_layout!=='stereo'||!['44100','48000'].includes(String(a.sample_rate))||a.codec_tag_string!=='mp4a'||main.t!.sampleEntry!=='mp4a'||a.disposition?.default!==1)return;
 if(x.codec_tag_string!=='apac'||alt.t!.sampleEntry!=='apac'||x.disposition?.default!==0||x.channels!==4||String(x.sample_rate)!==String(a.sample_rate)||a.tags?.language!==x.tags?.language)return;
 if(!(main.t!.alternateGroup>0&&main.t!.alternateGroup===alt.t!.alternateGroup))return;
 if(alt.t!.references.fall?.length!==1||alt.t!.references.fall[0]!==main.t!.trackId)return;
 if(!audio.every((s:any)=>Number.isSafeInteger(s.index)&&s.index>=0)||new Set(audio.map((s:any)=>s.index)).size!==2)return;
 if(![a,x].every(s=>Number.isFinite(Number(s.start_time))&&Number.isFinite(Number(s.duration))&&Number(s.duration)>0)||Math.abs(Number(a.start_time)-Number(x.start_time))>.003||Math.abs(Number(a.duration)-Number(x.duration))>.003)return;
 return{version:'mov-enabled-aac-fallback-v1' as const,streamIndex:a.index,trackId:main.t!.trackId,audioOrdinal:audio.indexOf(a),excluded:[{streamIndex:x.index,trackId:alt.t!.trackId,codecTag:'apac',reason:'disabled spatial alternative in the same moov alternate group; enabled AAC stereo fallback selected'}],evidence:facts};
}
/** Only JIT callers use this projection. InputFacts and source streams are retained. */
export function jitPlaybackProbe(probe:any){if(!probe)return probe;if(probe.sourceStreams)probe={...probe,streams:probe.sourceStreams};const audioSelection=movAudioSelection(probe);return audioSelection?{...probe,sourceStreams:probe.streams,audioSelection,streams:probe.streams.filter((s:any)=>!audioSelection.excluded.some(x=>x.streamIndex===s.index))}:probe;}
