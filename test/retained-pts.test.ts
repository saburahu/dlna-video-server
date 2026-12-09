import assert from 'node:assert/strict';
import {test} from 'node:test';
import {IncrementalSelection} from '../src/full-cadence.js';
import {retainedPtsCorrection,retainedPresentationTimestamp} from '../src/retained-pts.js';

test('bounded projection keeps quantized 29.97p without relaxing the decode interval',()=>{
 const selector=new IncrementalSelection(2989,45);
 const pts=Array.from({length:240},(_,i)=>Math.round(i*1001/30)*90);
 const output=pts.map((p,index)=>{
  assert(selector.push({pts:p,duration:0,index,key:false,retained:false}).retained);
  return selector.last!.pts;
 });
 assert(output.every((p,i)=>p>=pts[i]&&p-pts[i]<=45&&(!i||p-output[i-1]>=2989)));
 assert.equal(retainedPresentationTimestamp(1000,0,2989,45),undefined);
 assert.equal(retainedPresentationTimestamp(8100,0,2989,45),8100);
});

test('retained correction uses corroborated precision and a progressive track',()=>{
 const video={codec_type:'video',field_order:'progressive',time_base:'1/1000'};
 const probe={streams:[video],displayCadence:{decodedTimeBase:'1/1000'}};
 assert.equal(retainedPtsCorrection(probe),45);
 assert.equal(retainedPtsCorrection({streams:[video]}),0);
 assert.equal(retainedPtsCorrection({...probe,streams:[video,video]}),0);
 assert.equal(retainedPtsCorrection({...probe,streams:[{...video,field_order:'unknown'}]}),0);
});
