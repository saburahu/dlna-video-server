import test from 'node:test';import assert from 'node:assert/strict';import {jitArguments,newJitStats,tsPackets,liveTts,jpBlocks,startupBlocks,normalizeJitAudio} from '../src/jit-stream.js';import {Readable} from 'node:stream';import {TTS_MODULUS} from '../src/full-clocks.js';import {PCR_WRAP} from '../src/core.js';import {Tts192Transform} from '../src/tts.js';
import {COMMON_AVC_CFR} from '../src/compatible-container-cfr.js';
const collect=async<T>(input:AsyncIterable<T>)=>{const a:T[]=[];for await(const v of input)a.push(v);return a;};

test('common fixed grid keeps seek gates and the source audit without reapplying greedy state',()=>{
 const seek={requested:1.02,anchor:{pts:0,index:0,lastRetainedTimestamp:-3000},firstVideoTicks:92850,audioTrimTicks:92160,minimumTicks:2989,policyFingerprint:'synthetic',preRollSeconds:1.0316666667};
 const args=jitArguments('synthetic.mov',2989,3,seek,undefined,undefined,{receiverCfr:COMMON_AVC_CFR});
 const f=args[args.indexOf('-vf')+1];
 assert.ok(f.includes("select='gte(round(t*90000),0)'"));
 assert.ok(f.includes("select='gte(round(t*90000),92850)'"));
 assert.ok(f.includes('start_time='+Math.ceil(92850/3003)*3003/90000));
 assert.ok(!f.includes('prev_selected_t'));
 assert.ok(f.indexOf('showinfo')<f.indexOf("select='"));
 assert.ok(f.indexOf("select='")<f.indexOf('fps='));
 assert.ok(f.indexOf('fps=')<f.indexOf('scale='));
 assert.ok(args[args.indexOf('-af')+1].startsWith('atrim=start=1.024,'));
 assert.throws(()=>jitArguments('x',3004,3,undefined,undefined,undefined,{receiverCfr:COMMON_AVC_CFR}),/removal interval/);
 assert.ok(jitArguments('x',3004,3)[jitArguments('x',3004,3).indexOf('-vf')+1].includes('prev_selected_t'));
});

import {promises as fs} from 'node:fs';import os from 'node:os';import path from 'node:path';
import {execute,ffmpeg} from '../src/prepare-executor.js';
test('a short source interval remains a distinct image on the fixed grid instead of a duplicate',async t=>{
 try{await execute(ffmpeg(),['-version']);}catch{t.skip('FFmpeg required');return;}
 const root=path.resolve(os.tmpdir()),dir=await fs.mkdtemp(path.join(root,'cfr-grid-test-'));
 t.after(async()=>{assert.equal(path.dirname(dir),root);await fs.rm(dir,{recursive:true,force:true});});
 const source=path.join(dir,'source.nut'),opts={windowsHide:true,timeout:30000,maxBuffer:8*1024*1024};
 await execute(ffmpeg(),['-v','error','-nostdin','-f','lavfi','-i','testsrc2=size=64x64:rate=30:duration=2.1','-vf',"settb=1/90000,setpts='PTS-if(gte(N,31),150,0)'",'-fps_mode','passthrough','-enc_time_base:v','1/90000','-c:v','ffv1',source],opts);
 const hashes=async(correction:typeof COMMON_AVC_CFR|'receiver-cfr-30000-1001-v1')=>{
  const a=jitArguments(source,2989,2.1,undefined,undefined,undefined,{receiverCfr:correction});
  const r=await execute(ffmpeg(),['-v','error','-nostdin','-i',source,'-an','-vf',a[a.indexOf('-vf')+1],'-fps_mode','passthrough','-enc_time_base:v','1/90000','-threads','1','-f','framemd5','-'],opts);
  return r.stdout.split(/\r?\n/).filter(l=>/^0,/.test(l)).map(l=>l.split(',').map(v=>v.trim()));
 };
 const previous=await hashes('receiver-cfr-30000-1001-v1'),current=await hashes(COMMON_AVC_CFR);
 assert.equal(current.length,previous.length,'same output grid and duration');
 assert.equal(new Set(current.map(a=>a[5])).size,current.length,'each output uses a different source image');
 assert.equal(new Set(previous.map(a=>a[5])).size,previous.length-1,'old double selection duplicates one image');
 for(let i=1;i<current.length;i++)assert.equal(Number(current[i][2])-Number(current[i-1][2]),3003);
});

test('source transforms deinterlace before selection, resample before audio audit, and preserve target clocks',()=>{
 const ordinary=jitArguments('source.mkv',2989,30),a=jitArguments('source.mkv',2989,30,undefined,undefined,undefined,{deinterlace:true,resample:true,channelMix:true,aspectFit:true});
 const vf=a[a.indexOf('-vf')+1],af=a[a.indexOf('-af')+1];assert.ok(vf.indexOf('bwdif=mode=send_frame')<vf.indexOf('prev_selected_t'));assert.ok(vf.includes('pad=1920:1080'));assert.ok(af.indexOf('aresample=48000')<af.indexOf('ashowinfo'));assert.ok(!vf.includes('fps='));
 for(const key of ['-x264-params','-enc_time_base:v','-muxrate','-muxdelay','-output_ts_offset'])assert.equal(a[a.indexOf(key)+1],ordinary[ordinary.indexOf(key)+1]);
 assert.deepEqual(jitArguments('source.mkv',2989,30,undefined,undefined,undefined,{deinterlace:false,resample:false,channelMix:false,aspectFit:false,fullRange:false}),ordinary);
});
function pcrPacket(ticks?:number){const b=Buffer.alloc(188,255);b[0]=0x47;b[1]=1;b[2]=0;b[3]=0x20;b[4]=183;b[5]=0;if(ticks!==undefined){b[5]=16;const base=Math.floor(ticks/300),ext=ticks%300;b[6]=Math.floor(base/2**25);b[7]=Math.floor(base/2**17)&255;b[8]=Math.floor(base/2**9)&255;b[9]=Math.floor(base/2)&255;b[10]=((base%2)<<7)|126|(ext>>8);b[11]=ext&255;}return b;}
test('JIT encoder uses the exact incremental greedy filter; no precomputed frame count, CFR or artifact input',()=>{const a=jitArguments('source.mp4',2989,150);assert.ok(a.includes('pipe:1'));assert.ok(!a.includes('-frames:v'));assert.ok(!a.includes('-an'));assert.ok(a[a.indexOf('-vf')+1].includes('prev_selected_t'));assert.ok(!a[a.indexOf('-vf')+1].includes('fps='));assert.ok(!a.some(x=>/artifact-registry/.test(x)));assert.equal(a[a.indexOf('-enc_time_base:v')+1],'1/90000');});
test('online PCR lookahead equals completed index TTS, including32bit wrap and arbitrary input chunks',async()=>{const origin=TTS_MODULUS-270000,delta=27000,packets=Array.from({length:100},(_,i)=>pcrPacket(i%20===0?(origin+i*delta)%PCR_WRAP:undefined));const bytes=Buffer.concat(packets),chunks=[];for(let i=0;i<bytes.length;i+=313)chunks.push(bytes.subarray(i,i+313));const stats=newJitStats(),actual=Buffer.concat(await collect(liveTts(tsPackets(Readable.from(chunks)),stats)));const points=Array.from({length:5},(_,i)=>({packet:i*20,pcr:origin+i*20*delta,unwrappedPcr:origin+i*20*delta,discontinuityBefore:false}));const idx={pid:256,packetCount:100,points,discontinuities:0,invalidIntervals:0,firstPacket:0,lastPacket:80,durationSeconds:.08,averageBitrate:188*8*1000};const expected=Buffer.concat(await collect(Readable.from([bytes]).pipe(new Tts192Transform(0,idx.averageBitrate,0,19200,idx))));assert.deepEqual(actual,expected);assert.equal(stats.ttsWraps,1);});
test('unknown-length JP framing emits complete blocks and correct final block, startup bounded independently of EOF',async()=>{const packets=Array.from({length:70},(_,i)=>{const b=Buffer.alloc(192);b.writeUInt32BE(i*2700000);b[4]=0x47;return b;});const blocks=await collect(jpBlocks(Readable.from(packets)));assert.deepEqual(blocks.map(b=>b.bytes.readUInt32BE(10)),[5568,5568,2304]);let ready=false;const buffered=await collect(startupBlocks(Readable.from(blocks),2.2,()=>{ready=true;}));assert.equal(ready,true);assert.deepEqual(buffered,blocks);await assert.rejects(collect(startupBlocks(Readable.from(blocks),20,()=>{})),/ended before startup/);});
test('runtime rejects missing or excessive PCR, truncated TS and unsafe timing policies',async()=>{await assert.rejects(collect(liveTts(Readable.from([pcrPacket(0),pcrPacket(2700000)]),newJitStats())),/PCR interval/);await assert.rejects(collect(tsPackets(Readable.from([Buffer.alloc(100)]))),/Partial/);assert.throws(()=>jitArguments('x',0,150));});
test('online PCR wrap remains continuous and generated discontinuity fails closed',async()=>{const origin=PCR_WRAP-27000,packets=Array.from({length:80},(_,i)=>pcrPacket(i%20===0?(origin+i*27000)%PCR_WRAP:undefined));const stats=newJitStats(),out=await collect(liveTts(Readable.from(packets),stats));assert.equal(out.length,80);assert.equal(stats.maxPcrMs,20);for(let i=1;i<out.length;i++)assert.equal((out[i].readUInt32BE(0)-out[i-1].readUInt32BE(0)+2**32)%2**32,27000);const bad=pcrPacket(0);bad[5]|=128;await assert.rejects(collect(liveTts(Readable.from([bad]),newJitStats())),/discontinuity/);});
test('MPEG-2 TTS offset preserves absolute PCR timeline through 32bit wrap and complete large JP blocks',async()=>{
 const origin=13500000-270000,packets=Array.from({length:100},(_,i)=>pcrPacket(i%20===0?origin+i*27000:undefined));
 const stats=newJitStats(),out=await collect(liveTts(Readable.from(packets),stats,-13500000));
 for(let i=0;i<out.length;i++)assert.equal(out[i].readUInt32BE(0),((origin+i*27000-13500000)%2**32+2**32)%2**32);
 assert.equal(stats.ttsWraps,1);const blocks=await collect(jpBlocks(Readable.from(out),4166));assert.equal(blocks.length,1);assert.equal(blocks[0].bytes.readUInt32BE(10),19200);
});
function payloadPacket(payload:Buffer,start:boolean,cc:number){const b=Buffer.alloc(188,255);b[0]=0x47;b[1]=1|(start?64:0);b[2]=1;b[3]=0x30|cc;b[4]=183-payload.length;if(b[4])b[5]=0;payload.copy(b,188-payload.length);return b;}

test('a 2.836 second video gap remains rejected with the original timing bounds',async()=>{
 const video=(ticks:number,cc:number)=>{const pes=Buffer.alloc(15);pes.set([0,0,1,224,0,0,128,128,5]);
  pes[9]=0x21|((Math.floor(ticks/2**30)&7)<<1);pes[10]=Math.floor(ticks/2**22)&255;
  pes[11]=((Math.floor(ticks/2**15)&127)<<1)|1;pes[12]=Math.floor(ticks/2**7)&255;pes[13]=((ticks&127)<<1)|1;
  const packet=payloadPacket(pes,true,cc);packet[2]=0;return packet;};
 await assert.rejects(collect(normalizeJitAudio(Readable.from([video(0,0),video(255240,1)]),newJitStats(),2989)),/previousDts=0, currentDts=255240, delta=255240, minimum=2989, exclusiveMaximum=180000/);
});
test('MPEG2 AAC ID normalization changes only the ID bit, including ADTS header across TS boundary',async()=>{const adts=Buffer.alloc(20,0);adts.set([255,241,76,128,2,159,252]);const pes=Buffer.alloc(14+20);pes.set([0,0,1,192,0,28,128,128,5,33,0,1,0,1]);adts.copy(pes,14);const a=payloadPacket(pes.subarray(0,15),true,0),b=payloadPacket(pes.subarray(15),false,1);const expected=Buffer.from(b);expected[188-(pes.length-15)]|=8;const stats=newJitStats(),out=await collect(normalizeJitAudio(Readable.from([a,b]),stats,2989));assert.deepEqual(out,[a,expected]);assert.equal(stats.audioFrames,1);});

test('high grid reproduces the verified AVC B1 arguments at the beginning and after Seek',()=>{
 const seek={requested:1.02,anchor:{pts:0,index:0},firstVideoTicks:92850,audioTrimTicks:92160,minimumTicks:1500,policyFingerprint:'synthetic',preRollSeconds:1.0316666667};
 for(const origin of [undefined,seek]){
  const args=jitArguments('synthetic.mov',1500,3,origin,undefined,undefined,{receiverCfr:COMMON_AVC_CFR,avcFrameRate:'60000/1001'});
  for(const [key,value] of Object.entries({'-profile:v':'high','-level:v':'4.2','-g':'180','-bf':'1','-refs':'2','-b:v':'8M','-maxrate':'10M','-bufsize':'10M','-muxrate':'12000000','-enc_time_base:v':'1001/60000','-fps_mode':'passthrough',
   '-x264-params':'nal-hrd=vbr:force-cfr=1:aud=1:repeat-headers=1:scenecut=0:rc-lookahead=12:b-pyramid=none:b-adapt=0:intra-refresh=1'})){
   assert.ok(args.includes(key),key);
   assert.equal(args[args.indexOf(key)+1],value,key);
  }
  assert(!args.includes('-keyint_min'));
  for(const [key,value] of [['-forced-idr','1'],['-force_key_frames','expr:eq(n,30)']]){
   assert.equal(args.filter(a=>a===key).length,origin?0:1);
   if(!origin)assert.equal(args[args.indexOf(key)+1],value);
  }
  assert.match(args[args.indexOf('-vf')+1],/fps=60000\/1001:round=near/);
 }
});

test('the PES parser tracks the max display PTS for B1 and still rejects B1 on the B0 path',async()=>{
 const writeClock=(value:number,tag:number)=>Buffer.from([
  tag*16+((Math.floor(value/2**30)&7)<<1)+1,(value>>>22)&255,((value>>>14)&254)|1,(value>>>7)&255,((value&127)<<1)|1
 ]);
 const packet=(t:number,d:number,cc:number)=>{
  const clocks=t===d?writeClock(t,2):Buffer.concat([writeClock(t,3),writeClock(d,1)]);
  const header=Buffer.from([0,0,1,224,0,0,128,t===d?128:192,clocks.length]);
  const ts=payloadPacket(Buffer.concat([header,clocks]),true,cc);
  ts[2]=0;
  return ts;
 };
 const packets=[packet(1502,0,0),packet(4505,1502,1),packet(3004,3004,2)];
 const stats=newJitStats();
 assert.deepEqual(await collect(normalizeJitAudio(Readable.from(packets),stats,1500,{avcB1:true})),packets);
 assert.equal(stats.firstVideoPts,1502);
 assert.equal(stats.lastVideoPts,4505);
 assert.equal(stats.videoPictures,3);
 await assert.rejects(collect(normalizeJitAudio(Readable.from(packets),newJitStats(),1500)),/B0 expected/);
 await assert.rejects(collect(normalizeJitAudio(Readable.from(packets.slice(0,2)),newJitStats(),1500,{avcB1:true})),/Unfilled/);
 const corrupt=Buffer.from(packets[0]);
 corrupt[5+corrupt[4]+14]&=~1; // Clear the first DTS marker bit.
 await assert.rejects(collect(normalizeJitAudio(Readable.from([corrupt]),newJitStats(),1500,{avcB1:true})),/Invalid AVC B1 video PES clock/);
 let delivered=0;
 for await(const _ of normalizeJitAudio(Readable.from(packets.slice(0,2)),newJitStats(),1500,{avcB1:true})){
  if(++delivered===2)break;
 }
 assert.equal(delivered,2,'Cancellation does not impose a natural EOF requirement');
});
