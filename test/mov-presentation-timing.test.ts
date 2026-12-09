import assert from 'node:assert/strict';
import {test} from 'node:test';
import {jitPresentationDuration,movEditPresentationEnd,type MovieTiming} from '../src/mov-presentation-timing.js';

const video={id:'0x1',codec_type:'video',duration:'12.029',start_time:'0'};
const audio={id:'0x2',codec_type:'audio',duration:'12.000',start_time:'0'};
const probe={format:{duration:'12.029',start_time:'0'},streams:[video,audio]};
const timing:MovieTiming={movieScale:1000,movieDuration:12062,tracks:[
 {id:1,kind:'vide',movieDuration:12062,mediaScale:1000,mediaDuration:12079,
  edit:{duration:12062,start:17},last:{pts:12062,duration:17}},
 {id:2,kind:'soun',movieDuration:12000,mediaScale:48000,mediaDuration:577024,
  edit:{duration:12000,start:1024}},
]};

test('a corroborated unit-rate video edit recovers the last presentation inside the movie duration',()=>{
 assert.equal(movEditPresentationEnd(probe,timing),12.062);
 const observed={...probe,movPresentation:{end:movEditPresentationEnd(probe,timing)}};
 assert.equal(jitPresentationDuration(observed),12.062);
 assert.equal(jitPresentationDuration(observed,false),12.029);
});

test('an absent final picture, unknown edit, later audio or conflicting movie keeps probe duration',()=>{
 for(const change of [
  {...timing,tracks:[{...timing.tracks[0],last:undefined},timing.tracks[1]]},
  {...timing,tracks:[{...timing.tracks[0],edit:undefined},timing.tracks[1]]},
  {...timing,movieDuration:13000},
  {...timing,tracks:[timing.tracks[0],{...timing.tracks[1],edit:undefined}]},
 ])assert.equal(movEditPresentationEnd(probe,change),undefined);
 assert.equal(movEditPresentationEnd({...probe,streams:[video,{...audio,duration:'12.1'}]},timing),undefined);
});
