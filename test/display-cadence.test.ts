import assert from 'node:assert/strict';
import {test} from 'node:test';
import {classifyDisplayCadence, needsCadenceRefresh, observedProgressive60Cadence} from '../src/display-cadence.js';
import {avcHighRateCandidate,avcHighRateEligible,COMMON_AVC_CFR,commonAvcCadence} from '../src/compatible-container-cfr.js';
import {jitArguments} from '../src/jit-stream.js';
import {mpeg2FieldSelection,mpeg2TemporalFieldsPolicy} from '../src/mpeg2-input-scope.js';
import {AutomaticCfrInputAudit} from '../src/receiver-playback-profile.js';
import {mpeg2FieldTrialArguments,mpeg2JitArguments,mpeg2Seek} from '../src/mpeg2-jit-target.js';

test('known progressive SDR uses the high AVC grid only with bounded decoded cadence',()=>{
  for(const [rate,fps] of [['60000/1001',60000/1001],['60/1',60],['30000/1001',30000/1001],['30/1',30],['50/1',50],['240/1',240]] as const){
    const video={codec_type:'video',codec_name:'h264',field_order:'progressive',pix_fmt:'yuv420p',color_range:'tv',color_space:'bt709',color_primaries:'bt709',color_transfer:'bt709',r_frame_rate:rate,avg_frame_rate:rate};
    const probe={format:{format_name:'mov,mp4'},streams:[video,{codec_type:'audio'}]};
    const high=rate==='60000/1001'||rate==='60/1';
    assert.equal(avcHighRateCandidate(probe),high);
    assert.equal(avcHighRateEligible(probe),false);
    const observed={...probe,displayCadence:classifyDisplayCadence(Array.from({length:96},(_,i)=>({pts:i/fps,progressive:true})))};
    assert.equal(avcHighRateEligible(observed),high);
    if(!high)continue;
    assert.equal(commonAvcCadence(observed,true,true),COMMON_AVC_CFR);
    assert.equal(commonAvcCadence(observed,true),undefined);
    assert.equal(commonAvcCadence(observed,false,true),undefined);
    assert(!avcHighRateEligible({...observed,displayCadence:{...observed.displayCadence,failure:'timeout'}}));
    for(const delta of [{field_order:'tt'},{color_transfer:'unknown'},{pix_fmt:'yuv422p'}]){
      assert(!avcHighRateEligible({...observed,streams:[{...video,...delta},probe.streams[1]]}));
    }
  }
});

test('a coarse timestamp clock can prove a high-rate grid across containers',()=>{
  const video={codec_type:'video',codec_name:'h264',field_order:'progressive',pix_fmt:'yuv420p',
    color_range:'tv',color_space:'bt709',color_primaries:'bt709',color_transfer:'bt709',
    time_base:'1/1000',r_frame_rate:'19001/317',avg_frame_rate:'19001/317'};
  const frames=Array.from({length:96},(_,i)=>({pts:Math.round(i*1001/60+21)/1000,progressive:true}));
  const prior=classifyDisplayCadence(frames);
  const rounded=classifyDisplayCadence(frames,.001);
  assert.equal(rounded.quantized60,true);
  const vfr=classifyDisplayCadence(frames.map((frame,i)=>({...frame,pts:frame.pts+(i>=32&&i<64?.003:0)})),.001);
  assert.equal(vfr.quantized60,false);
  const gap=classifyDisplayCadence(frames.map((frame,i)=>({...frame,pts:frame.pts+(i>=65?.033:0)})),.001);
  assert.equal(gap.quantized60,false);
  const fps50=classifyDisplayCadence(frames.map((frame,i)=>({...frame,pts:i/50})),.001);
  assert.equal(fps50.quantized60,false);
  const localBandVfr=classifyDisplayCadence(frames.map((frame,i)=>({...frame,
    pts:(Math.min(i,48)*55+Math.max(0,i-48)*56)*.0003})),.0003);
  assert(observedProgressive60Cadence(localBandVfr));
  assert.equal(localBandVfr.quantized60,false);
  const fineClock={format:{format_name:'matroska'},streams:[{...video,time_base:'3/10000',r_frame_rate:'60000/1001'}],
    displayCadence:localBandVfr};
  assert(!avcHighRateEligible(fineClock));
  for (const format_name of ['mov,mp4','matroska,webm']) {
    const probe={format:{format_name},streams:[video,{codec_type:'audio'}]};
    assert(avcHighRateCandidate(probe));
    assert(!avcHighRateEligible({...probe,displayCadence:prior}));
    assert(needsCadenceRefresh({...probe,displayCadence:prior}));
    assert(!needsCadenceRefresh({...probe,displayCadence:rounded}));
    assert(!needsCadenceRefresh({...probe,displayCadence:vfr}));
    assert(avcHighRateEligible({...probe,displayCadence:rounded}));
    assert(!avcHighRateEligible({...probe,displayCadence:vfr}));
    assert(!avcHighRateEligible({...probe,displayCadence:gap}));
    assert(!avcHighRateEligible({...probe,displayCadence:fps50}));
  }
});

test('MPEG-2 temporal policy defaults on and fails closed for invalid settings',()=>{
  assert.deepEqual(mpeg2TemporalFieldsPolicy(undefined),{enabled:true,reason:'default'});
  assert.deepEqual(mpeg2TemporalFieldsPolicy('observed-5994-v1'),{enabled:true,reason:'configured'});
  assert.deepEqual(mpeg2TemporalFieldsPolicy('disabled'),{enabled:false,reason:'disabled'});
  for(const value of [null,true,0,'','unknown',{}]){
    assert.deepEqual(mpeg2TemporalFieldsPolicy(value),{enabled:false,reason:'invalid-policy'});
  }
});

const frames = (fps: number, count = 96, start = 0) =>
  Array.from({length: count}, (_, index) => ({pts: start + index / fps, progressive: true}));

test('opening cadence details distinguish mixed density from sustained field-rate input',()=>{
 const a=frames(24000/1001,48),b=frames(60000/1001,48,a.at(-1)!.pts+1001/60000);
 const mixed=classifyDisplayCadence([...a,...b]);
 assert.equal(mixed.cadence,'high');
 assert.deepEqual(mixed.intervals,{approximate:{24:47,60:48},dense:48,longestDenseRun:48});
 for(const [rate,band] of [[30000/1001,'30'],[50,'50'],[60000/1001,'60'],[120,'120']] as const){
  const evidence=classifyDisplayCadence(frames(rate));
  assert.equal(evidence.intervals?.approximate[band],95);
 }
 const broken=classifyDisplayCadence([...a,{...a.at(-1)!}]);
 assert.equal(broken.timing,'duplicate');
 assert.equal(broken.intervals,undefined);
});

test('isolated MPEG-2 field pairing only changes the picture filter and audits discontinuities',()=>{
 const normal=mpeg2JitArguments('source',4,{},mpeg2Seek(2));
 const trial=mpeg2FieldTrialArguments(normal,true);
 const vf=normal.indexOf('-vf')+1;
 assert.match(normal[vf],/fps=30000\/1001:start_time=0,setfield=tff/);
 assert.match(trial[vf],/fps=60000\/1001:start_time=0,scale=.*tpad=stop_mode=clone:stop=1,tinterlace=mode=interleave_top:flags=vlpf$/);
 assert.deepEqual(trial.filter((_,i)=>i!==vf),normal.filter((_,i)=>i!==vf));
 const audit=new AutomaticCfrInputAudit(0,undefined,undefined,false,.125);
 audit.push('n: 0 pts: 0 pts_time:0 s:16x16 i:P');
 assert.throws(()=>audit.push('n: 1 pts: 1 pts_time:0.2 s:16x16 i:P'),/Discontinuous/);
});
const probe = (rate: string, displayCadence?: ReturnType<typeof classifyDisplayCadence>) => ({
  displayCadence, streams: [{codec_type: 'video', field_order: 'progressive', avg_frame_rate: rate, r_frame_rate: rate}],
});
for (const [fps, expected] of [[24000/1001, 'low'], [30000/1001, 'low'], [50, 'high'], [60000/1001, 'high'], [60, 'high'], [100, 'high'], [120000/1001, 'high'], [240, 'high']] as const) {
  test(`decoded ${fps} fps overrides a nominal 119.88 fps without considering pixel equality`, () => {
    const evidence = classifyDisplayCadence(frames(fps).map(frame => ({...frame, pixels: 'same'})));
    assert.equal(evidence.cadence, expected);
    assert.equal(commonAvcCadence(probe('120000/1001', evidence), true), expected === 'low' ? COMMON_AVC_CFR : undefined);
    assert.equal(commonAvcCadence(probe('120000/1001', evidence), false), undefined);
  });
}
test('the dense part of mixed-rate opening wins regardless of order or low nominal rate', () => {
  for (const [first, second] of [[24, 60], [60, 24]]) {
    const a = frames(first, 48);
    const b = frames(second, 48, a.at(-1)!.pts + 1 / second);
    const evidence = classifyDisplayCadence([...a, ...b]);
    assert.equal(evidence.cadence, 'high');
    assert.equal(commonAvcCadence(probe('24000/1001', evidence), true), undefined);
  }
});
test('sparse indexed timestamps are measured by decoded pictures and missing metadata can be resolved', () => {
  const a = frames(120000/1001, 480).filter((_, index) => index % 5 === 0);
  const evidence = classifyDisplayCadence(a);
  assert.equal(evidence.cadence, 'low');
  assert.equal(commonAvcCadence(probe('0/0', evidence), true), COMMON_AVC_CFR);
  assert.equal(commonAvcCadence(probe('0/0'), true), undefined);
  assert.equal(needsCadenceRefresh(probe('0/0')), true);
  assert.equal(needsCadenceRefresh(probe('120000/1001')), true);
  assert.equal(needsCadenceRefresh(probe('120000/1001', evidence)), false);
});
test('invalid timestamps, discontinuity, interlace and insufficient samples do not establish low cadence', () => {
  for (const invalid of [0, -1, 2, NaN]) {
    const a = frames(24);
    a[25].pts = invalid;
    assert.equal(classifyDisplayCadence(a).cadence, 'unknown');
  }
  assert.equal(classifyDisplayCadence(frames(24, 16)).cadence, 'unknown');
  assert.equal(classifyDisplayCadence(frames(24).map(frame => ({...frame, progressive: false}))).cadence, 'unknown');
  assert.equal(classifyDisplayCadence(frames(36)).cadence, 'unknown');
});
test('later or post-Seek dense pictures produce a diagnostic without changing the fixed opening choice', () => {
  const opening = classifyDisplayCadence(frames(24));
  const snapshot = probe('24000/1001', opening);
  for (const origin of [0, 100]) {
    const notifications: number[] = [];
    const audit = new AutomaticCfrInputAudit(origin, undefined, time => notifications.push(time));
    const a = frames(24, 48, origin);
    const b = frames(60, 48, a.at(-1)!.pts + 1 / 60);
    [...a, ...b].forEach(({pts}, i) => audit.push(`n: ${i} pts: ${i} pts_time:${pts} s:16x16 i:P`));
    audit.finish();
    assert.equal(notifications.length, 1);
    assert.equal(commonAvcCadence(snapshot, true), COMMON_AVC_CFR);
  }
});


test('header-only rates never prove low cadence, even if both claim 24 fps', () => {
  for (const [average, nominal] of [
    [undefined, undefined], ['0/0', '0/0'], ['invalid', '24/1'],
    ['24/1', undefined], ['24/1', '25/1'], ['24/1', '60/1'], ['24/1', '24/1'],
  ]) {
    const source = {streams: [{codec_type: 'video', field_order: 'progressive', avg_frame_rate: average, r_frame_rate: nominal}]};
    assert.equal(commonAvcCadence(source, true), undefined, String(average) + ' / ' + String(nominal));
    assert.equal(needsCadenceRefresh(source), true);
  }
});
test('an inconclusive decoded sample never falls back to a nominal 24 fps', () => {
  const evidence = classifyDisplayCadence(frames(24, 12));
  assert.equal(evidence.cadence, 'unknown');
  assert.equal(commonAvcCadence(probe('24/1', evidence), true), undefined);
  assert.equal(needsCadenceRefresh(probe('24/1', evidence)), false);
});

test('the unresolved AVC route keeps PTS and sets no fixed input or output frame rate', () => {
  const args = jitArguments('synthetic.mkv', 2989, 3, undefined, undefined, undefined, {
    receiverCfr: commonAvcCadence(probe('24/1'), true),
  });
  assert.equal(args[args.indexOf('-fps_mode') + 1], 'passthrough');
  assert.equal(args[args.indexOf('-enc_time_base:v') + 1], '1/90000');
  assert.match(args[args.indexOf('-x264-params') + 1], /force-cfr=0/);
  assert.ok(!args.some(arg => /^-r(?::v)?$|fps=/.test(arg)));
  assert.match(args[args.indexOf('-vf') + 1], /gte\(round\(t\*90000\)-round\(prev_selected_t\*90000\),2989\)/);
});

test('field selection requires sustained progressive presentation intervals and remains opt-in',()=>{
 const rate=60000/1001,base=frames(rate);
 const decide=(f:typeof base, enabled=true)=>mpeg2FieldSelection(probe('120000/1001',classifyDisplayCadence(f)),enabled,{eligible:true,legacy:false,reason:'test'});
 assert.equal(decide(base).mode,'B');
 assert.equal(decide(base,false).mode,'A');
 assert.equal(decide(base.map(f=>({...f,pts:Math.round(f.pts*1000)/1000}))).mode,'B');
 const openingGap=[base[0],...frames(rate,95,3/rate)];
 const startup=decide(openingGap);
 assert.equal(startup.mode,'B');
 assert.equal(startup.evidence?.startupMissingFields,2);
 for(const rate of [24000/1001,30000/1001,50,60,120]){
  assert.equal(decide(frames(rate)).mode,'A');
 }
 for(const [a,b] of [[rate,24000/1001],[rate,30000/1001],[24000/1001,rate]]){
  assert.equal(decide([...frames(a,48),...frames(b,48,48/a)]).mode,'A');
 }
 const burst=[...frames(30000/1001,12),...frames(rate,84,12/(30000/1001))];
 assert.equal(decide(burst).reason,'mixed');
 assert.equal(decide(base.slice(0,60)).reason,'insufficient');
 for(const [i,t] of [[1,0],[30,base[29].pts-.001],[60,base[59].pts+.2]]){
  assert.equal(decide(base.map((f,j)=>j===i?{...f,pts:t}:f)).reason,'unsafe');
 }
 assert.equal(decide(base.map((f,i)=>i===40?{...f,progressive:false}:f)).reason,'unsafe');
 assert.equal(mpeg2FieldSelection(probe('60000/1001',{version:1,cadence:'high',frames:96,spanSeconds:1.58}),true).mode,'A');
});

test('field runtime retains the output grid across valid low-rate transitions and rejects abnormal PTS',()=>{
 const audit=new AutomaticCfrInputAudit(0,undefined,undefined,false,.125);
 const f=[...frames(60000/1001,40),...frames(30000/1001,40,40*1001/60000),...frames(24000/1001,40,40*1001/60000+40*1001/30000)];
 for(const [i,v] of f.entries())audit.push(`n: ${i} pts: ${i} pts_time:${v.pts} s:16x16 i:P`);
 audit.finish();
 assert.ok(audit.trialInputIntervals!.near60>=39);
 assert.ok(audit.trialInputIntervals!.near30>=39);
 assert.ok(audit.trialInputIntervals!.near24>=39);
});

test('temporal field evidence cannot override the ordinary MPEG-2 technical gate',()=>{
 const displayCadence=classifyDisplayCadence(frames(60000/1001));
 const video={index:0,codec_type:'video',codec_name:'h264',profile:'High',level:40,pix_fmt:'yuv420p',
  width:1280,height:720,field_order:'progressive',time_base:'1/90000',start_time:'0',avg_frame_rate:'60000/1001'};
 const audio={index:1,codec_type:'audio',codec_name:'aac',channels:2,sample_rate:'48000',time_base:'1/48000',start_time:'0',duration:'10'};
 const original={displayCadence,format:{duration:'10',start_time:'0',format_name:'mp4'},streams:[video,audio]};
 assert.equal(mpeg2FieldSelection(original,true).mode,'B');
 assert.equal(mpeg2FieldSelection(original,false).mode,'A');
 for(const rejected of [{...video,field_order:'tt'},{...video,color_transfer:'smpte2084'},{...video,width:4096}]){
  assert.equal(mpeg2FieldSelection({...original,streams:[rejected,audio]},true).mode,'A');
 }
 assert.equal(mpeg2FieldSelection({...original,streams:[video]},true).reason,'existing-technical-gate');
});

test('explicit BT.709 full-range input can use the same high AVC cadence as limited-range input',()=>{
 for(const [pix_fmt,codec_name] of [['yuvj420p','h264'],['yuv420p10le','hevc']]){
  for(const rate of ['60000/1001','60/1']){
   const [n,d]=rate.split('/').map(Number);
   const video={codec_type:'video',codec_name,field_order:'progressive',pix_fmt,color_range:'pc',
    color_space:'bt709',color_primaries:'bt709',color_transfer:'bt709',r_frame_rate:rate,avg_frame_rate:rate};
   const probe={format:{format_name:'mov,mp4'},streams:[video,{codec_type:'audio'}],
    displayCadence:classifyDisplayCadence(frames(n/d))};
   assert(avcHighRateCandidate(probe));
   assert(avcHighRateEligible(probe));
   assert.equal(commonAvcCadence(probe,true,true),COMMON_AVC_CFR);
   assert.equal(commonAvcCadence(probe,true,false),undefined);
   for(const change of [{color_range:'unknown'},{color_transfer:'arib-std-b67'},{field_order:'tt'}]){
    assert.equal(avcHighRateCandidate({...probe,streams:[{...video,...change},probe.streams[1]]}),false);
   }
  }
 }
 const args=jitArguments('full.mp4',1407,10,undefined,undefined,undefined,{receiverCfr:COMMON_AVC_CFR,avcFrameRate:'60000/1001',fullRange:true});
 assert.match(args[args.indexOf('-vf')+1],/fps=60000\/1001.*scale=.*in_range=pc:out_range=tv/);
 assert.equal(args[args.indexOf('-color_range')+1],'tv');
});
