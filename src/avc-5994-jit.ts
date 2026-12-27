/** The common progressive AVC recipe for the 60000/1001 output grid. */
export const AVC_5994_JIT = {
  revision: 'avc-5994-high-b1-pir180-opening30-v1',
  profile: 'High',
  level: 42,
  refs: 2,
  bFrames: 1,
  gop: 180,
  openingIdrFrame: 30,
  muxrate: 12_000_000,
  timeBase: '1001/60000',
  x264: 'nal-hrd=vbr:force-cfr=1:aud=1:repeat-headers=1:scenecut=0:rc-lookahead=12:b-pyramid=none:b-adapt=0:intra-refresh=1',
} as const;
