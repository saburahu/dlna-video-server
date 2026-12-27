import test from 'node:test';import assert from 'node:assert/strict';
import {displayGeometry} from '../src/display-geometry.js';import {parseMovDisplayHeader} from '../src/mov-display-header.js';import {inputFacts,movInputIssue,movGeometryPlan,p3MovSdr} from '../src/input-facts.js';import {jitArguments} from '../src/jit-stream.js';import {avcHighRateCandidate,avcHighRateEligible,commonAvcCadence,COMMON_AVC_CFR} from '../src/compatible-container-cfr.js';
import {classifyDisplayCadence} from '../src/display-cadence.js';
const identity=[65536,0,0,0,65536,0,0,0,1073741824];
function video(rotation=90){const matrices:Record<number,number[]>={0:identity,90:[0,65536,0,-65536,0,0,1080*65536,0,1073741824],270:[0,-65536,0,65536,0,0,0,1920*65536,1073741824],180:[-65536,0,0,0,-65536,0,1920*65536,1080*65536,1073741824]},m=matrices[rotation];return {index:0,codec_type:'video',codec_name:'h264',profile:'High',level:40,width:1920,height:1080,pix_fmt:'yuv420p',field_order:'progressive',sample_aspect_ratio:'1:1',display_aspect_ratio:'16:9',color_range:'tv',color_space:'bt709',color_primaries:'bt709',color_transfer:'bt709',r_frame_rate:'30/1',avg_frame_rate:'30/1',side_data_list:[{side_data_type:'Display Matrix',rotation:-rotation,displaymatrix:m.map((_,i)=>i%3===0?`${String(i/3).padStart(8,'0')}: ${m.slice(i,i+3).join(' ')}`:null).filter(Boolean).join('\n')}]};}
test('observed orthogonal matrix yields correct display DAR and explicit one-time rotation',()=>{for(const angle of [0,90,180,270]){const v=video(angle),g=displayGeometry(v).plan!;assert(g);assert.equal(g.rotation,angle);assert.equal(g.displayDar,[90,270].includes(angle)?9/16:16/9);const args=jitArguments('fixture.mov',450,4,undefined,undefined,undefined,{geometry:g,aspectFit:[90,270].includes(angle),receiverCfr:COMMON_AVC_CFR});assert(args.indexOf('-noautorotate')<args.indexOf('-i'));assert.equal(args[args.indexOf('-display_rotation:v:0')+1],'0');const f=args[args.indexOf('-vf')+1];assert.equal(f.split('transpose=').length-1,[90,270].includes(angle)?1:0);if([90,270].includes(angle)){assert(f.includes('pad=1920:1080'));assert(f.includes('round(1080*dar/2)'));}assert.equal(args[args.indexOf('-metadata:s:v:0')+1],'rotate=0');}});
test('unknown, contradictory, reflected and perspective matrices never enable rotation',()=>{for(const change of [(v:any)=>v.side_data_list[0].rotation=0,(v:any)=>v.side_data_list[0].displaymatrix='unknown',(v:any)=>v.side_data_list[0].displaymatrix=v.side_data_list[0].displaymatrix.replace('1073741824','1073741800'),(v:any)=>v.side_data_list.push(v.side_data_list[0]),(v:any)=>v.sample_aspect_ratio='0:1']){const v=video();change(v as any);assert(displayGeometry(v).issue);}const v=video();delete (v as any).sample_aspect_ratio;assert.equal(displayGeometry(v).issue,'sample-aspect-ratio-unverified');assert.equal(displayGeometry({...v,side_data_list:[],tags:{rotate:'90'}}).issue,'rotation-without-display-matrix');});
const box=(name:string,...buffers:Buffer[])=>{const body=Buffer.concat(buffers),h=Buffer.alloc(8);h.writeUInt32BE(body.length+8);h.write(name,4);return Buffer.concat([h,body]);};
function moov(claps:Buffer[]=[]){const m=Buffer.alloc(100);identity.forEach((n,i)=>m.writeInt32BE(n,36+i*4));const tk=Buffer.alloc(84);tk.writeUInt32BE(1,12);const v=video(),matrix=[0,65536,0,-65536,0,0,1080*65536,0,1073741824];matrix.forEach((n,i)=>tk.writeInt32BE(n,40+i*4));tk.writeUInt32BE(1920*65536,76);tk.writeUInt32BE(1080*65536,80);const hd=Buffer.alloc(16);hd.write('vide',8);const sample=Buffer.alloc(78);sample.writeUInt16BE(1920,24);sample.writeUInt16BE(1080,26);const desc=Buffer.alloc(8);desc.writeUInt32BE(1,4);return box('moov',box('mvhd',m),box('trak',box('tkhd',tk),box('mdia',box('hdlr',hd),box('minf',box('stbl',box('stsd',desc,box('avc1',sample,...claps)))))));}
test('bounded MOV header derives SAR from explicit track and sample dimensions without changing missing stream facts',()=>{const h=parseMovDisplayHeader(moov());assert.equal(h.issue,undefined);assert.deepEqual(h.sar,[1,1]);assert.equal(h.sarSource,'tkhd-and-sample-entry');const v:any={...video(),coded_width:1920,coded_height:1088};delete v.sample_aspect_ratio;delete v.display_aspect_ratio;const g=displayGeometry(v,h).plan!;assert.equal(g.displayDar,9/16);assert.equal(g.codedHeight,1088);assert.equal(g.imageHeight,1080);assert.equal(v.sample_aspect_ratio,undefined);assert(displayGeometry(v,{...h,width:1280}).issue);assert.equal(parseMovDisplayHeader(box('moov',moov().subarray(8),box('clip'))).issue,'movie-crop-unverified');const malformed=moov().subarray(0,-1);assert(parseMovDisplayHeader(malformed).issue);});
test('MOV geometry permission stays independent of HDR, color, temporal and output safety',()=>{const p:any={format:{format_name:'mov,mp4'},streams:[video(),{index:1,codec_type:'audio',codec_name:'aac'}]};p.inputFacts=inputFacts(p);assert.equal(movInputIssue('clip.MOV',p),undefined);assert(movGeometryPlan('clip.MOV',p));for(const change of [(v:any)=>v.pix_fmt='yuv420p12le',(v:any)=>v.color_transfer='arib-std-b67',(v:any)=>v.color_primaries='unknown',(v:any)=>v.color_range='unknown',(v:any)=>v.r_frame_rate='240/1',(v:any)=>v.avg_frame_rate='0/0',(v:any)=>v.field_order='tt']){const q=structuredClone(p);change(q.streams[0]);q.inputFacts=inputFacts(q);assert(movInputIssue('clip.MOV',q));}assert.equal(movGeometryPlan('unchanged.mp4',p),undefined);});

test('only an exact full-sample clean aperture is a verified no-op',()=>{
 const clap=(v:number[])=>{const b=Buffer.alloc(32);v.forEach((n,i)=>b.writeUInt32BE(n>>>0,i*4));return box('clap',b);},values=[1920,1,1080,1,0,1,0,1];
 for(const v of [values,[3840,2,2160,2,0,2,0,2]]){const h=parseMovDisplayHeader(moov([clap(v)]));assert.equal(h.issue,undefined);assert.equal(h.cleanAperture,'full-sample-zero-offset');assert.deepEqual(h.sar,[1,1]);}
 for(const [index,value] of [[0,1918],[2,1078],[4,1],[4,-1],[6,1],[1,0],[3,0],[5,0],[7,0]]){const v=[...values];v[index]=value;assert(parseMovDisplayHeader(moov([clap(v)])).issue);}
 assert.equal(parseMovDisplayHeader(moov([clap(values),clap(values)])).issue,'clean-aperture-ambiguous');assert.equal(parseMovDisplayHeader(moov([box('clap',Buffer.alloc(28))])).issue,'clean-aperture-layout-invalid');
});


test('old MOV cache queues only missing display headers without invalidating source identity or cadence',async t=>{
 const {promises:fs}=await import('node:fs'),path=await import('node:path'),os=await import('node:os');
 const {openMediaIndex}=await import('../src/media-catalog-index.js');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mov-header-refresh-')),media=path.join(root,'media'),cache=path.join(root,'cache');await fs.mkdir(media);await fs.mkdir(cache);
 for(const name of ['old.mov','hdr.mov','aperture.mov','ready.mov','untouched.mp4'])await fs.writeFile(path.join(media,name),'synthetic header fixture');
 const db=await openMediaIndex(cache);t.after(async()=>{db.close();await fs.rm(root,{recursive:true,force:true});});await db.scan([media],cache);
 const cadence={version:1,cadence:'low',frames:96,spanSeconds:3.2},before=[];
 for(const name of ['old.mov','hdr.mov','aperture.mov','ready.mov','untouched.mp4']){const r=db.find(path.join(media,name))!;const p:any={colorMetadataVersion:2,displayCadence:cadence,streams:[video()],format:{format_name:'mov,mp4',duration:'60'}};if(name==='hdr.mov'){p.streams[0].side_data_list=[];p.streams[0].color_transfer='arib-std-b67';}if(name==='aperture.mov')p.movDisplayHeader={version:1,issue:'clean-aperture-unverified'};if(name==='ready.mov')p.movDisplayHeader=parseMovDisplayHeader(moov());db.setMetadata(r.objectId,r,p,60);before.push(db.find(r.path)!);}
 db.queueMovDisplayHeaders();
 for(const old of before){const current=db.get(old.objectId)!;assert.equal(current.analysisKey,old.analysisKey);assert.deepEqual((current.metadata as any).displayCadence,cadence);assert.equal(current.probeStatus,['old.mov','hdr.mov','aperture.mov'].includes(old.filename)?'pending':'ready');}
 for(const name of ['old.mov','hdr.mov','aperture.mov']){const old=db.find(path.join(media,name))!;db.setMetadata(old.objectId,old,{...(old.metadata as any),movDisplayHeader:parseMovDisplayHeader(moov())},60);}db.queueMovDisplayHeaders();assert.equal(db.probeQueue(),0);
});


test('only MOV alternate-audio caches missing track IDs are refreshed, retaining cadence and source keys',async t=>{const {promises:fs}=await import('node:fs'),path=await import('node:path'),os=await import('node:os'),{openMediaIndex}=await import('../src/media-catalog-index.js');const home=await fs.mkdtemp(path.join(os.tmpdir(),'mov-track-refresh-')),media=path.join(home,'media'),cache=path.join(home,'cache');await fs.mkdir(media);for(const n of ['missing.mov','ready.mov','single.mov','other.mp4'])await fs.writeFile(path.join(media,n),'synthetic');const db=await openMediaIndex(cache);t.after(async()=>{db.close();await fs.rm(home,{recursive:true,force:true});});await db.scan([media],cache);const rows=[];for(const n of ['missing.mov','ready.mov','single.mov','other.mp4']){const row=db.find(path.join(media,n))!,streams:any[]=[{codec_type:'video',color_transfer:'arib-std-b67'},...Array.from({length:n==='single.mov'?1:2},(_,i)=>({codec_type:'audio',...(n==='ready.mov'?{id:'0x'+(i+2)}:{})}))],p={streams,movDisplayHeader:{version:1,audioFacts:{version:1,tracks:[]}},displayCadence:{version:1,cadence:'low',frames:42,spanSeconds:1.36}};db.setMetadata(row.objectId,row,p,1.4);rows.push(db.find(row.path)!);}db.queueMovDisplayHeaders();for(const row of rows){const now=db.get(row.objectId)!;assert.equal(now.probeStatus,row.filename==='missing.mov'?'pending':'ready');assert.equal(now.analysisKey,row.analysisKey);assert.deepEqual((now.metadata as any).displayCadence,(row.metadata as any).displayCadence);}const row=db.find(path.join(media,'missing.mov'))!,p:any=row.metadata;p.streams.filter((s:any)=>s.codec_type==='audio').forEach((s:any,i:number)=>s.id='0x'+(i+2));db.setMetadata(row.objectId,row,p,1.4);db.queueMovDisplayHeaders();assert.equal(db.probeQueue(),0);});

test('verified MOV rotations use common 60p input evidence and respect the established grid',()=>{
 const cadence=classifyDisplayCadence(Array.from({length:96},(_,i)=>({pts:i/60,progressive:true})));
 for(const [codec,rate] of [['h264','60000/1001'],['hevc','60/1']]){
  const v:any={...video(),codec_name:codec,r_frame_rate:rate,avg_frame_rate:rate};
  if(codec==='hevc')delete v.field_order;
  const p:any={format:{format_name:'mov,mp4'},movDisplayHeader:parseMovDisplayHeader(moov()),
   inputPictureStructure:'frame-sequence',streams:[v,{index:1,codec_type:'audio',codec_name:'aac'}]};
  p.inputFacts=inputFacts(p);
  assert(avcHighRateCandidate(p));
  assert.equal(movInputIssue('clip.mov',p),undefined);
  assert.equal(avcHighRateEligible(p),false);
  assert.equal(commonAvcCadence(p,true,false),undefined);
  p.displayCadence=cadence;
  assert(avcHighRateEligible(p));
  assert.equal(commonAvcCadence(p,true,false),COMMON_AVC_CFR);
  assert.equal(commonAvcCadence(p,true,true),COMMON_AVC_CFR);
  assert.equal(commonAvcCadence(p,false,true),undefined);
  const noHeader={...p,movDisplayHeader:undefined};
  assert.equal(avcHighRateCandidate(noHeader),false);
  assert.equal(movInputIssue('clip.mov',noHeader),'mov-oriented-temporal-rate-unverified');
  p.displayCadence={...cadence,failure:'timeout'};
  assert.equal(avcHighRateEligible(p),false);
  assert.equal(commonAvcCadence(p,true,true),undefined);
 }
});

test('oriented full-range P3-D65 SDR uses one range conversion and a real BT.709 primary transform',()=>{
 const v={...video(),pix_fmt:'yuvj420p',color_range:'pc',color_primaries:'smpte432'};
 const probe=(stream:any)=>({streams:[stream],inputFacts:inputFacts({streams:[stream]})});
 const geometry=movGeometryPlan('clip.MOV',probe(v));
 assert.ok(geometry&&p3MovSdr(v));
 const args=jitArguments('clip.MOV',2989,3,undefined,undefined,undefined,{geometry,convertP3To709:p3MovSdr(v),aspectFit:true,fullRange:true,receiverCfr:COMMON_AVC_CFR});
 const vf=args[args.indexOf('-vf')+1];
 assert.equal(vf.split('in_range=pc:out_range=tv').length,2);
 assert.match(vf,/transpose=.*fps=.*scale=.*colorspace=.*iprimaries=smpte432.*all=bt709/);
 assert.equal(args[args.indexOf('-color_primaries')+1],'bt709');
 for(const patch of [{color_range:'tv'},{color_space:'unknown'},{color_transfer:'arib-std-b67'},{color_primaries:'smpte431'},{field_order:'tt'}])
  assert.ok(movInputIssue('clip.MOV',probe({...v,...patch})));
 assert.equal(p3MovSdr(video()),false);
 const limited={...v,color_range:'tv',pix_fmt:'yuv420p'};
 assert.ok(p3MovSdr(limited));
 const landscape=jitArguments('clip.mov',2989,3,undefined,undefined,undefined,{convertP3To709:true});
 const filter=landscape[landscape.indexOf('-vf')+1];
 assert.match(filter,/colorspace=.*iprimaries=smpte432/);
 assert.doesNotMatch(filter,/in_range=pc/);
});

test('MOV track scale and centered aperture require consistent sample, clap, matrix and decoder facts',()=>{
 const make=(scaled:boolean,bad=false)=>{
  const w=scaled?1920:1800,h=scaled?1080:1000;
  const aperture=(name:string,width:number,height:number)=>{
   const b=Buffer.alloc(12);b.writeUInt32BE(width*65536,4);b.writeUInt32BE(height*65536,8);return box(name,b);
  };
  const clap=Buffer.alloc(32);
  [w,1,h,1,0,1,0,1].forEach((n,i)=>clap.writeUInt32BE(n,4*i));
  const base=moov([box('clap',clap)]),tk=base.indexOf('tkhd')+4;
  if(scaled){
   base.writeUInt32BE(2160*65536,tk+64);
   base.writeUInt32BE(3840*65536,tk+76);base.writeUInt32BE(2160*65536,tk+80);
  }
  const tapt=box('tapt',aperture('clef',w,h),aperture('prof',bad?1918:1920,1080),aperture('enof',1920,1080));
  const trak=base.indexOf('trak')-4;
  return parseMovDisplayHeader(box('moov',base.subarray(8,trak),box('trak',base.subarray(trak+8),tapt)));
 };
 const scaled=make(true),v=video();
 assert.ok(scaled.uniformTrackScale);
 assert(!displayGeometry(v,scaled).plan);
 v.side_data_list[0].displaymatrix=v.side_data_list[0].displaymatrix.replace(String(1080*65536),String(2160*65536));
 assert.equal(displayGeometry(v,scaled).plan?.rotation,90);
 assert.ok(make(true,true).issue);
 const crop=make(false),u:any={...video(),pix_fmt:'yuvj420p'};
 assert.equal(crop.cleanAperture,undefined);
 assert(!displayGeometry(u,crop).plan);
 u.side_data_list.push({side_data_type:'Frame Cropping',crop_left:60,crop_right:60,crop_top:40,crop_bottom:40});
 const plan=displayGeometry(u,crop).plan!;
 assert.equal(plan.displayDar,1000/1800);
 assert.equal(plan.filters[0],'crop=1800:1000:60:40');
 u.side_data_list[1].crop_left++;
 assert(!displayGeometry(u,crop).plan);
 assert.ok(make(false,true).issue);
});
