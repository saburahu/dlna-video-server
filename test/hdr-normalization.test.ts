import test from 'node:test';import assert from 'node:assert/strict';
import {hdrNormalizationPlan,hdrSpatialFilter,HdrDecodedAudit} from '../src/hdr-normalization.js';
import {inputFacts,movInputIssue} from '../src/input-facts.js';
import {jitArguments} from '../src/jit-stream.js';import {COMMON_AVC_CFR} from '../src/compatible-container-cfr.js';
const fixture=():any=>({inputPictureStructure:'frame-sequence',format:{format_name:'mov,mp4',duration:'10'},streams:[{index:0,codec_type:'video',codec_name:'hevc',profile:'Main 10',pix_fmt:'yuv420p10le',width:1920,height:1080,coded_width:1920,coded_height:1080,sample_aspect_ratio:'1:1',color_range:'tv',color_space:'bt2020nc',color_primaries:'bt2020',color_transfer:'arib-std-b67',r_frame_rate:'30/1',avg_frame_rate:'30/1',side_data_list:[{side_data_type:'DOVI configuration record',dv_profile:8,dv_bl_signal_compatibility_id:4,bl_present_flag:1,el_present_flag:0,rpu_present_flag:1}]},{index:1,codec_type:'audio',codec_name:'aac',profile:'LC',sample_rate:'48000',channels:2,channel_layout:'stereo'}]});
test('HLG base layer plan keeps original input facts and does not enable direct/default MOV admission',()=>{
 const p=fixture();p.inputFacts=inputFacts(p);const before=JSON.stringify(p),plan=hdrNormalizationPlan(p)!;assert(plan);assert.equal(plan.dolbyVision,'profile8-ccid4-base-layer-only');assert.equal(plan.dynamicMetadataApplied,false);assert.equal(plan.referencePeakNits,1000);assert(movInputIssue('generic.mov',p));assert.equal(movInputIssue('generic.mov',p,plan),undefined);assert.equal(JSON.stringify(p),before);assert.equal(p.inputFacts.streams[0].bitDepth,10);
 for(const change of [(p:any)=>p.streams[0].color_transfer='smpte2084',(p:any)=>p.streams[0].color_range='pc',(p:any)=>p.streams[0].pix_fmt='yuv422p10le',(p:any)=>p.streams[0].side_data_list[0].dv_profile=5,(p:any)=>p.streams[0].side_data_list[0].dv_bl_signal_compatibility_id=1,(p:any)=>p.streams[0].side_data_list[0].el_present_flag=1,(p:any)=>p.streams[0].field_order='tt',(p:any)=>p.streams[0].r_frame_rate='60/1',(p:any)=>p.streams.push({...p.streams[1],codec_name:undefined,codec_tag_string:'apac'}),(p:any)=>delete p.streams[0].sample_aspect_ratio]){const rejected=fixture();change(rejected);assert.equal(hdrNormalizationPlan(rejected),undefined);}
});
test('HDR filter executes in float before dithering and preserves the existing AAC/transport arguments',()=>{
 const p=fixture(),plan={...hdrNormalizationPlan(p)!,version:'hlg1000-sdr100-mobius-v1' as const,targetNits:100 as const};
 const normal=jitArguments('generic.mov',2989,10,undefined,undefined,undefined,{receiverCfr:COMMON_AVC_CFR}),hdr=jitArguments('generic.mov',2989,10,undefined,undefined,undefined,{receiverCfr:COMMON_AVC_CFR,hdrNormalization:plan});
 const vf=hdr[hdr.indexOf('-vf')+1];assert(vf.startsWith('sidedata=mode=delete,showinfo='));assert(vf.indexOf('fps=')<vf.indexOf('zscale='));assert(vf.indexOf('format=gbrpf32le')<vf.indexOf('tonemap='));assert(vf.indexOf('tonemap=')<vf.indexOf('dither=error_diffusion'));assert(vf.includes('transferin=arib-std-b67'));assert(vf.includes('primaries=bt709'));assert(!vf.includes('prev_selected_t'));assert.equal(hdr[hdr.indexOf('-color_trc')+1],'bt709');
 for(const key of ['-af','-c:a','-profile:a','-ar','-ac','-b:a','-x264-params','-muxrate','-muxdelay','-pcr_period','-output_ts_offset'])assert.equal(hdr[hdr.indexOf(key)+1],normal[normal.indexOf(key)+1]);
 assert.throws(()=>jitArguments('generic.mov',2989,10,undefined,undefined,undefined,{hdrNormalization:plan}),/HDR requires/);
});
test('decoded HDR changes and missing colour evidence fail closed',()=>{
 const plan=hdrNormalizationPlan(fixture())!,audit=new HdrDecodedAudit(plan);
 audit.push('n: 0 pts: 0 pts_time:0 fmt:yuv420p10le sar:1/1 s:1920x1080 i:P');audit.push('color_range:tv color_space:bt2020nc color_primaries:bt2020 color_trc:arib-std-b67');audit.finish();
 assert.throws(()=>new HdrDecodedAudit(plan).push('n: 0 pts: 0 fmt:yuv420p sar:1/1 s:1920x1080'),/pixel format/);
 assert.throws(()=>audit.push('color_range:tv color_space:bt709 color_primaries:bt709 color_trc:bt709'),/colour|Incomplete/);
 assert.throws(()=>new HdrDecodedAudit(plan).finish(),/Incomplete/);
 const mixed=new HdrDecodedAudit(plan);mixed.push('[ashowinfo] n:119 pts:132546 pts_time:2.7 fmt:fltp channels:2 rate:48000 n: 47 pts: 1176 pts_time:1.96 fmt:yuv420p10le sar:0/1 s:1920x1080 i:P');mixed.push('color_range:tv color_space:bt2020nc color_primaries:bt2020 color_trc:arib-std-b67');mixed.finish();assert.equal(mixed.frames,1);
 const split=new HdrDecodedAudit(plan);split.push('n: 0 pts: 0 fmt:yuv420p10le sar:1/1 s:1920x1080');split.push('color_range:tv color_space:bt2020ncn:330 pts:367718 pts_time:7 fmt:fltp channels:2 chlayout:stereo rate:48000 nb_samples:1114 checksum:A plane_checksums: [ B C ]');split.push('color_primaries:bt2020 color_trc:arib-std-b67');split.finish();const checksum=new HdrDecodedAudit(plan);checksum.push('n: 0 pts: 0 fmt:yuv420p10le sar:1/1 s:1920x1080');checksum.push('color_range:tv color_space:bt2020ncplane_checksums: [ ABC DEF ]');checksum.push('color_primaries:bt2020 color_trc:arib-std-b67');checksum.finish();
});

import {promises as fs} from 'node:fs';import path from 'node:path';import os from 'node:os';import {execute,ffmpeg} from '../src/prepare-executor.js';
test('HLG grayscale has independently computed luminance, monotone SDR highlights and legal neutral endpoints',async t=>{
 try{await execute(ffmpeg(),['-version']);}catch{t.skip('FFmpeg required');return;}
 const root=path.resolve(os.tmpdir()),dir=await fs.mkdtemp(path.join(root,'hlg-patch-'));t.after(async()=>{assert.equal(path.dirname(dir),root);await fs.rm(dir,{recursive:true,force:true});});
 const values=[0,.1,.25,.5,.75,.9,1],raw=Buffer.concat(values.map(e=>{const b=Buffer.alloc(16*16*3);for(let i=0;i<256;i++)b.writeUInt16LE(Math.round(64+876*e),i*2);for(let i=256;i<384;i++)b.writeUInt16LE(512,i*2);return b;})),file=path.join(dir,'gray.raw');await fs.writeFile(file,raw);
 const linear='zscale=rangein=limited:matrixin=bt2020nc:primariesin=bt2020:transferin=arib-std-b67:transfer=linear:primaries=bt709:matrix=gbr:range=full:npl=100:agamma=0,format=gbrpf32le';
 const run=(filter:string,pix:string)=>execute(ffmpeg(),['-v','error','-nostdin','-f','rawvideo','-pixel_format','yuv420p10le','-video_size','16x16','-framerate','1','-i',file,'-vf',filter,'-pix_fmt',pix,'-threads','1','-f','rawvideo','pipe:1'],{windowsHide:true,encoding:'buffer',maxBuffer:1024*1024,timeout:10000});
 const floats=(await run(linear,'gbrpf32le')).stdout;
 for(let i=0;i<values.length;i++){const e=(Math.round(64+876*values[i])-64)/876,a=.17883277,b=1-4*a,c=.5-a*Math.log(4*a),scene=e<=.5?e*e/3:(Math.exp((e-c)/a)+b)/12,expected=10*Math.pow(scene,1.2);assert(Math.abs(floats.readFloatLE(i*3072)-expected)<.002,'BT2100 1000nit reference linearization');}
 const plan={...hdrNormalizationPlan(fixture())!,version:'hlg1000-sdr100-mobius-v1' as const,targetNits:100 as const},filter=hdrSpatialFilter(plan).replace('w=1920:h=1080','w=16:h=16').replace('pad=1920:1080:(ow-iw)/2:(oh-ih)/2:black,','');
 const mapped=(await run(filter,'yuv420p')).stdout,levels=values.map((_,i)=>mapped[i*384]);assert.equal(levels[0],16);assert(Math.abs(levels.at(-1)!-235)<=1);assert(levels.every((n,i)=>!i||n>levels[i-1]),'highlights remain distinct');
 for(let frame=0;frame<values.length;frame++)for(let i=256;i<384;i++)assert(Math.abs(mapped[frame*384+i]-128)<=1,'neutral chroma');
 // Independent BT.2020 NCL -> inverse HLG -> luminance OOTF -> BT.709 matrix.
 const patches=[[502,560,490],[640,470,570],[390,540,540]],colour=Buffer.concat(patches.map(([y,u,v])=>{const b=Buffer.alloc(768);for(let i=0;i<256;i++)b.writeUInt16LE(y,i*2);for(let i=256;i<320;i++)b.writeUInt16LE(u,i*2);for(let i=320;i<384;i++)b.writeUInt16LE(v,i*2);return b;}));await fs.writeFile(file,colour);
 const rgb=(await run(linear,'gbrpf32le')).stdout;
 const inverse=(e:number)=>{const a=.17883277,b=1-4*a,c=.5-a*Math.log(4*a);return e<=.5?e*e/3:(Math.exp((e-c)/a)+b)/12;};
 for(let i=0;i<patches.length;i++){const[y,u,v]=patches[i],l=(y-64)/876,cb=(u-512)/896,cr=(v-512)/896,r=inverse(l+1.4746*cr),b=inverse(l+1.8814*cb),g=inverse(l-.1645531268*cb-.5713531268*cr),gain=10*Math.pow(.2627*r+.6780*g+.0593*b,.2),expected=[(-.124550*r+1.132900*g-.008349*b)*gain,(-.018151*r-.100579*g+1.118730*b)*gain,(1.660491*r-.587641*g-.072850*b)*gain];for(let plane=0;plane<3;plane++)assert(Math.abs(rgb.readFloatLE(i*3072+plane*1024)-expected[plane])<.005,'independent gamut/HLG colour patch');}
});
test('verified MOV HLG can use mixed progressive PTS and exact AAC-LC config evidence',()=>{
 const p=fixture(),v=p.streams[0],a=p.streams[1];
 p.movDisplayHeader={version:1,width:v.width,height:v.height,matrix:[65536,0,0,0,65536,0,0,0,1073741824]};
 Object.assign(v,{r_frame_rate:'60/1',avg_frame_rate:'42/1'});
 delete a.profile;
 assert.equal(hdrNormalizationPlan(p),undefined);
 a.aacLcConfig=true;
 assert.equal(hdrNormalizationPlan(p)?.sampleFromPts,true);
 assert.equal(hdrNormalizationPlan(p)?.temporalConversion,undefined);
 a.profile='HE-AAC';
 assert.equal(hdrNormalizationPlan(p),undefined);
 delete a.profile;
 p.movDisplayHeader.issue='clean-aperture-unverified';
 assert.equal(hdrNormalizationPlan(p),undefined);
});
test('catalog refreshes old HLG MOV with missing AAC config once and retains cadence and identity',async t=>{
 const {openMediaIndex}=await import('../src/media-catalog-index.js');
 const {compactCatalogProbe}=await import('../src/catalog-background.js');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mov-aac-config-')),media=path.join(root,'media'),cache=path.join(root,'cache');
 await fs.mkdir(media);
 const file=path.join(media,'capture.mov');await fs.writeFile(file,'header fixture');
 const db=await openMediaIndex(cache);
 t.after(async()=>{db.close();await fs.rm(root,{recursive:true,force:true});});
 await db.scan([media],cache);
 const row=db.find(file)!,p=fixture();
 p.movDisplayHeader={version:1};
 p.displayCadence={version:1,cadence:'low',frames:96,spanSeconds:3.2};
 delete p.streams[1].profile;
 db.setMetadata(row.objectId,row,compactCatalogProbe(p),10);
 db.queueMovDisplayHeaders();
 assert.equal(db.get(row.objectId)?.probeStatus,'pending');
 const queued=db.get(row.objectId)!;
 assert.equal(queued.analysisKey,row.analysisKey);
 assert.deepEqual((queued.metadata as any).displayCadence,p.displayCadence);
 p.streams[1].aacLcConfig=false;
 db.setMetadata(row.objectId,row,compactCatalogProbe(p),10);
 db.queueMovDisplayHeaders();
 assert.equal(db.get(row.objectId)?.probeStatus,'ready');
});
