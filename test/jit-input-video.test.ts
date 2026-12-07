import assert from 'node:assert/strict';
import test from 'node:test';
import {inputFacts, movInputIssue} from '../src/input-facts.js';
import {sourceFromProbe} from '../src/playback-shadow-store.js';
import {assertJitSource, parseInstalledJitDecoders} from '../src/jit-source-support.js';

const filename='sample.mov';
const fingerprint={size:42,mtimeMs:0};
const bt709={color_range:'tv',color_space:'bt709',color_primaries:'bt709',color_transfer:'bt709'};
const avc={codec_type:'video',codec_name:'h264',field_order:'progressive',width:1920,height:1080,profile:'High',level:42,pix_fmt:'yuv420p'};
const audio={codec_type:'audio',codec_name:'pcm_s16be',channels:2,sample_rate:'48000'};
function probe(video: typeof avc & Partial<typeof bt709>=avc, track=audio){
 const result={format:{format_name:'mov,mp4,m4a,3gp,3g2,mj2',duration:'12.5'},streams:[video,track]};
 return {...result,inputFacts:inputFacts(result)};
}

test('common AVC scales BT.709 10-bit 4:2:2 without widening the MPEG-2 executor',()=>{
 const p=probe({...avc,...bt709,pix_fmt:'yuv422p10le',profile:'High 4:2:2'});
 const {characteristics:s}=sourceFromProbe(filename,fingerprint,p);
 assert.equal(s.video.bitDepth,10);
 assert.equal(s.video.chroma,'422');
 assert.equal(movInputIssue(filename,p),undefined);
 assert.doesNotThrow(()=>assertJitSource(s,undefined,false,true));
 assert.throws(()=>assertJitSource(s),/pixel\/scan/);
});

test('common AVC accepts explicitly signaled BT.709 10-bit 4:2:0',()=>{
 for(const codec_name of ['h264','hevc'])for(const color_range of ['tv','pc']){
  const p=probe({...avc,...bt709,color_range,codec_name,pix_fmt:'yuv420p10le',profile:codec_name==='hevc'?'Main 10':'High 10'});
  const {characteristics:s}=sourceFromProbe(filename,fingerprint,p);
  assert.equal(s.video.bitDepth,10);
  assert.equal(s.video.chroma,'420');
  assert.equal(s.video.fullRange===true,color_range==='pc');
  assert.equal(movInputIssue(filename,p),undefined);
  assert.doesNotThrow(()=>assertJitSource(s,undefined,false,true));
  assert.throws(()=>assertJitSource(s),/pixel\/scan/);
 }
 for(const change of [{color_range:'unknown'},{color_space:'unknown'},{color_primaries:'unknown'},
  {color_transfer:'unknown'},{color_transfer:'arib-std-b67'},{color_transfer:'smpte2084'},
  {pix_fmt:'yuv444p10le'},{pix_fmt:'yuv420p12le'}]){
  const p=probe({...avc,...bt709,codec_name:'hevc',pix_fmt:'yuv420p10le',...change});
  assert.throws(()=>assertJitSource(sourceFromProbe(filename,fingerprint,p).characteristics,undefined,false,true),/pixel\/scan/);
 }
});

test('unsupported HDR or unknown high-depth color cannot use the SDR converter',()=>{
 for(const color of [{...bt709,color_transfer:'smpte2084'},{},{...bt709,side_data_list:[{side_data_type:'DOVI configuration record'}]}]){
  const p=probe({...avc,...color,pix_fmt:'yuv422p10le'});
  const {characteristics:s}=sourceFromProbe(filename,fingerprint,p);
  assert.ok(movInputIssue(filename,p));
  assert.throws(()=>assertJitSource(s,undefined,false,true),/pixel\/scan/);
 }
});

test('ordinary untagged MOV SDR with IMA ADPCM uses the existing PCM-to-AAC clock',()=>{
 const p=probe(avc,{...audio,codec_name:'adpcm_ima_wav',sample_rate:'44100'});
 assert.equal(movInputIssue(filename,p),undefined);
 const {characteristics:s}=sourceFromProbe(filename,fingerprint,p);
 assert.doesNotThrow(()=>assertJitSource(s,undefined,false,true));
 assert.throws(()=>assertJitSource(s),/source audio/);
 assert.deepEqual(parseInstalledJitDecoders(' A....D pcm_u8  PCM\n A....D adpcm_ima_wav  ADPCM\n'),['pcm_u8','adpcm_ima_wav']);
});

test('legacy full-range MJPEG AVI and its integer PCM clock are representable',()=>{
 const p=probe({...avc,codec_name:'mjpeg',field_order:'unknown',pix_fmt:'yuvj422p'},{...audio,codec_name:'pcm_u8',channels:1,sample_rate:'11024'});
 p.format.format_name='avi';
 const {characteristics:s}=sourceFromProbe('sample.avi',fingerprint,p);
 assert.equal(s.video.fullRange,true);
 assert.doesNotThrow(()=>assertJitSource(s,undefined,false,true));
 assert.throws(()=>assertJitSource({...s,audio:{...s.audio!,sampleRate:0}},undefined,false,true),/source audio/);
});


test('exact AAC LC config needs a decodable opening clock, not only packet durations',async()=>{
 const {inspectAacOpeningClock}=await import('../src/jit-audio-clock.js');
 assert.equal(inspectAacOpeningClock('0,1024\n1024,1024\n2049,1024\n',48000,'1/48000'),undefined);
 assert.match(inspectAacOpeningClock('0,1024\n1770,1024\n',48000,'1/48000')!,/gap\/drift/);
 assert.match(inspectAacOpeningClock('0,1024\nN\/A,1024\n',48000,'1/48000')!,/unavailable/);
});
