import test from 'node:test';
import assert from 'node:assert/strict';
import {audioCopyPlan,audioCopyArguments,audioCopyRequest,AUDIO_COPY_PROFILE} from '../src/audio-copy-plan.js';
import {snapshotHash} from '../src/playback-shadow.js';
const entry=()=>({fingerprint:{path:'fixture.mp4',size:100,mtimeMs:100},lightweightProbe:{format:{format_name:'mov,mp4',duration:'10',bit_rate:'54000000'},streams:[{index:0,codec_type:'video',codec_name:'h264',profile:'High',level:51,width:3840,height:2160,pix_fmt:'yuv420p',field_order:'progressive',avg_frame_rate:'30000/1001',start_time:'0',color_range:'tv',color_space:'bt709',color_primaries:'bt709',color_transfer:'iec61966-2-4'},{index:1,codec_type:'audio',codec_name:'pcm_s16be',sample_rate:'48000',channels:2,channel_layout:'stereo',start_time:'0',duration:'10'},{index:2,codec_type:'data',codec_name:'bin_data'}]}});
const policy=()=>({audioCopyTrial:{version:AUDIO_COPY_PROFILE,enabled:true,scope:'isolated-experiment'},capabilities:[{remoteIp:'127.0.0.1',deviceId:'uuid:synthetic',sink:'',sinkHash:snapshotHash('')}]});
test('copy plan requires independent experiment permission and explicit policy, not source brand or sink alone',()=>{
 assert.equal(audioCopyPlan(entry(),policy(),'127.0.0.1',false).plan,undefined);
 assert.equal(audioCopyPlan(entry(),{},'127.0.0.1',true).plan,undefined);
 assert.equal(audioCopyPlan(entry(),policy(),'127.0.0.2',true).plan,undefined);
 const p=policy();p.capabilities[0].sinkHash='changed';assert.equal(audioCopyPlan(entry(),p,'127.0.0.1',true).plan,undefined);
});
test('copy execution explicitly maps main tracks, copies video, converts PCM and never claims a 1080 DLNA profile',()=>{
 const p=audioCopyPlan(entry(),policy(),'127.0.0.1',true).plan!;assert(p);assert.equal(p.video.width,3840);assert.equal(p.receiver,'unverified-isolated-experiment');assert(!p.transport.protocolInfo.includes('DLNA.ORG_PN'));assert.equal(p.transport.byteRange,false);
 const args=audioCopyArguments(p,{requested:3,actual:2.9,firstDts:2.8,firstPts:2.9,scope:'synthetic'});
 assert.equal(args[args.indexOf('-c:v')+1],'copy');assert.equal(args[args.indexOf('-bsf:v')+1],'h264_mp4toannexb');assert.deepEqual(args.flatMap((v,i)=>v==='-map'?[args[i+1]]:[]),['0:0','0:1']);assert(!args.includes('-vf'));assert(!args.includes('-t'));assert.throws(()=>audioCopyArguments(p,{requested:0,actual:0,firstDts:0,firstPts:0,scope:''},4));
});
test('unverified HDR, rotation, interlace, high fps, bit depth and audio clocks are rejected independently',()=>{
 const changes=[['codec_name','hevc'],['pix_fmt','yuv420p10le'],['color_transfer','smpte2084'],['field_order','tt'],['avg_frame_rate','60000/1001'],['side_data_list',[{rotation:90}]]] as const;
 for(const [key,value]of changes){const e:any=entry();e.lightweightProbe.streams[0][key]=value;assert.equal(audioCopyPlan(e,policy(),'127.0.0.1',true).plan,undefined,key);}
 for(const duration of ['NaN',null,undefined,'9']){const e:any=entry();e.lightweightProbe.streams[1].duration=duration;assert.equal(audioCopyPlan(e,policy(),'127.0.0.1',true).plan,undefined,String(duration));}
 const e:any=entry();e.lightweightProbe.streams.push({...e.lightweightProbe.streams[1],index:3});assert.equal(audioCopyPlan(e,policy(),'127.0.0.1',true).plan,undefined,'no implicit primary or two-audio loss');
});
test('copy contract binds source version, stream facts and receiver identity without treating identity as 4K success',()=>{
 const a=entry(),p=policy(),base=audioCopyPlan(a,p,'127.0.0.1',true).plan!;a.fingerprint.mtimeMs++;assert.notEqual(audioCopyPlan(a,p,'127.0.0.1',true).plan?.binding,base.binding);a.fingerprint.mtimeMs--;a.lightweightProbe.streams[0].level=50;assert.notEqual(audioCopyPlan(a,p,'127.0.0.1',true).plan?.binding,base.binding);p.capabilities.push({...p.capabilities[0],deviceId:'uuid:ambiguous'});assert.equal(audioCopyPlan(a,p,'127.0.0.1',true).plan,undefined);
});

test('copy request preflight rejects unsupported intervals before session replacement',()=>{const p=audioCopyPlan(entry(),policy(),'127.0.0.1',true).plan!;assert.equal(audioCopyRequest('GET',{},p).status,undefined);assert.equal(audioCopyRequest('HEAD',{'timeseekrange.dlna.org':'npt=3-'},p).requested,3);assert.equal(audioCopyRequest('GET',{'timeseekrange.dlna.org':'npt=3-4'},p).status,406);assert.equal(audioCopyRequest('GET',{'timeseekrange.dlna.org':'npt=99-'},p).status,416);assert.equal(audioCopyRequest('GET',{range:'bytes=0-'},p).status,400);assert.equal(audioCopyRequest('POST',{},p).status,405);});
