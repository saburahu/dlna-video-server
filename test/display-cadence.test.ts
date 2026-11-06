import assert from 'node:assert/strict';
import {test} from 'node:test';
import {classifyDisplayCadence, needsCadenceRefresh} from '../src/display-cadence.js';
import {COMMON_AVC_CFR, commonAvcCadence} from '../src/compatible-container-cfr.js';
import {jitArguments} from '../src/jit-stream.js';
import {AutomaticCfrInputAudit} from '../src/receiver-playback-profile.js';

const frames = (fps: number, count = 96, start = 0) =>
  Array.from({length: count}, (_, index) => ({pts: start + index / fps, progressive: true}));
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
