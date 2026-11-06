import assert from 'node:assert/strict';
import {test} from 'node:test';
import {classifyDisplayCadence} from '../src/display-cadence.js';
import {mpeg2InputEligibility, mpeg2InputReady} from '../src/mpeg2-input-scope.js';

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
