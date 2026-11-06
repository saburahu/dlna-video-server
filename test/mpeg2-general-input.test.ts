import assert from 'node:assert/strict';
import {test} from 'node:test';
import {classifyDisplayCadence} from '../src/display-cadence.js';
import {mpeg2InputDiagnostics, mpeg2InputEligibility, mpeg2InputReady} from '../src/mpeg2-input-scope.js';

function probe(format = 'avi', codec = 'mpeg4', rate = '120000/1001') {
  return {
    format: {format_name:format, duration:'30', start_time:'0'},
    streams: [
      {index:0, codec_type:'video', codec_name:codec, width:1440, height:810, pix_fmt:'yuv420p',
        avg_frame_rate:rate, r_frame_rate:'24000/1001', time_base:'1/120000', start_time:'0'},
      {index:1, codec_type:'audio', codec_name:'mp3', channels:2, sample_rate:'48000',
        time_base:'1/48000', start_time:'0'}
    ]
  };
}
const cadence = (fps:number) => classifyDisplayCadence(Array.from({length:96},(_,i)=>({pts:i/fps,progressive:true})));

test('MPEG-2 advertises a technical candidate and waits for decoded low cadence regardless of container and header rate',()=>{
  for(const p of [probe(),probe('matroska','mpeg4','0/0'),probe('avi','msmpeg4v3','24/1')]){
    assert.equal(mpeg2InputEligibility(p).eligible,true);
    assert.equal(mpeg2InputReady(p),false);
    assert.equal(mpeg2InputReady({...p,displayCadence:cadence(24000/1001)}),true);
    assert.equal(mpeg2InputReady({...p,displayCadence:cadence(59.94)}),false);
    assert.equal(mpeg2InputReady({...p,displayCadence:cadence(120)}),false);
    assert.equal(mpeg2InputReady({...p,displayCadence:classifyDisplayCadence([])}),false);
  }
});

test('decoded low cadence does not bypass the MPEG-2 source safety gates',()=>{
  for(const change of [{pix_fmt:'yuv420p10le'},{color_range:'pc'},{field_order:'tt'},{time_base:'0/0'},{width:3840}]){
    const p=probe();
    Object.assign(p.streams[0],change);
    assert.equal(mpeg2InputReady({...p,displayCadence:cadence(24)}),false);
  }
  const p=probe();
  Object.assign(p.streams[1],{start_time:'0.2'});
  assert.equal(mpeg2InputReady({...p,displayCadence:cadence(24)}),false);
});

test('24 and 32 kHz reuse generic resampling without bypassing audio clock or cadence',()=>{
 for(const rate of [24000,32000]){
  for(const [format,codec] of [['avi','mp3'],['mp4','aac'],['matroska','ac3']]){
   const p=probe(format,'msmpeg4v3','24000/1001');
   Object.assign(p.streams[0],{width:640,height:480});
   Object.assign(p.streams[1],{sample_rate:String(rate),codec_name:codec});
   assert.equal(mpeg2InputEligibility(p).requiresLowCadence,true);
   assert.equal(mpeg2InputReady({...p,displayCadence:cadence(24)}),true);
   assert.equal(mpeg2InputReady({...p,displayCadence:cadence(60)}),false);
   Object.assign(p.streams[1],{duration:'27'});
   assert.equal(mpeg2InputEligibility(p).eligible,false);
  }
 }
 const unsupported=probe();
 Object.assign(unsupported.streams[1],{sample_rate:'22050'});
 assert.equal(mpeg2InputEligibility(unsupported).eligible,false);
});

test('aligned shorter audio requests independent endpoint evidence without relaxing start checks',()=>{
 const p=probe();
 Object.assign(p.streams[1],{duration:'29.8'});
 assert.equal(mpeg2InputEligibility(p).verifyShortAudioEnd,29.8);
 assert.equal(mpeg2InputReady({...p,displayCadence:cadence(24)}),true);
 Object.assign(p.streams[1],{start_time:'0.02'});
 assert.equal(mpeg2InputEligibility(p).eligible,false);
 Object.assign(p.streams[1],{start_time:'0',duration:'30.2'});
 assert.equal(mpeg2InputEligibility(p).eligible,false);
});

test('bounded VFR is a separate MPEG-2 readiness evidence, not a low classification',()=>{
 const p=probe();
 const points=Array.from({length:70},(_,i)=>({pts:i/30+Math.floor(i/2)/60,progressive:true}));
 const displayCadence=classifyDisplayCadence(points);
 assert.equal(displayCadence.cadence,'unknown');
 assert.equal(displayCadence.timing,'bounded-vfr');
 assert.equal(mpeg2InputReady({...p,displayCadence}),true);
 for(const [timestamp,timing] of [[points[14].pts,'duplicate'],[points[14].pts-.01,'reversed'],[points[14].pts+.2,'gap']] as const){
  const invalid=classifyDisplayCadence(points.map((f,i)=>i===15?{...f,pts:timestamp}:f));
  assert.equal(invalid.timing,timing);
  assert.equal(mpeg2InputReady({...p,displayCadence:invalid}),false);
 }
});

test('MPEG-2 diagnostics keep observed high cadence separate from historical eligibility and output grid',()=>{
 const p={...probe('avi','msmpeg4v3','24000/1001'),displayCadence:cadence(60)};
 Object.assign(p.streams[0],{width:640,height:480});
 const historical=mpeg2InputDiagnostics(p,true);
 assert.equal(historical.preparation,'historical-route-no-low-cadence-gate');
 assert.equal(historical.cadence.classification,'high');
 assert.equal(historical.output.fps,'30000/1001');
 assert.equal(historical.output.gridMayDuplicateOrDrop,true);
 Object.assign(p.streams[1],{sample_rate:'32000'});
 const generic=mpeg2InputDiagnostics(p,true);
 assert.equal(generic.preparation,'cadence-rejected');
 assert.equal(generic.audio.tracks[0].resample,true);
 assert.equal(mpeg2InputDiagnostics(p,false).preparation,'no-resource');
});
