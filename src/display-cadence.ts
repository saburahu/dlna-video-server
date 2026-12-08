import {execute, ffmpeg} from './prepare-executor.js';

export type DisplayCadence = 'low' | 'high' | 'unknown';
export interface Field5994Evidence {
  state: 'sustained' | 'mixed' | 'other' | 'insufficient' | 'unsafe' | 'unavailable';
  intervals?: number;
  observedFps?: number;
  startupMissingFields?: number;
}
export interface DisplayCadenceEvidence {
  version: 1;
  cadence: DisplayCadence;
  frames: number;
  spanSeconds: number;
  failure?: 'error' | 'timeout';
  retryAfter?: number;
  timing?: 'regular' | 'bounded-vfr' | 'dense' | 'duplicate' | 'reversed' | 'gap' |
    'interlaced' | 'missing-pts' | 'short' | 'outside-envelope' | 'unavailable';
  field5994?: Field5994Evidence;
  /** Whether the bounded sample fits a 59.94/60 grid at its decoded PTS precision. */
  quantized60?: boolean;
  /** Clock observed at the bounded decoded video filter input. */
  decodedTimeBase?: string;
  intervals?: {approximate: Partial<Record<'24'|'30'|'50'|'60'|'120'|'other',number>>; dense:number; longestDenseRun:number};
}

export function headerFrameRate(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^\d+\/\d+$/.test(value)) return;
  const [numerator, denominator] = value.split('/').map(Number);
  if (numerator > 0 && denominator > 0 && Number.isSafeInteger(numerator) && Number.isSafeInteger(denominator)) {
    return numerator / denominator;
  }
}

export function singleVideo(probe: any) {
  const video = probe?.streams?.filter((stream: any) => stream.codec_type === 'video') ?? [];
  return video.length === 1 && !video[0].disposition?.attached_pic ? video[0] : undefined;
}

export function cadenceCandidate(probe: any): boolean {
  const video = singleVideo(probe);
  return !!video && (!video.field_order || ['unknown', 'progressive'].includes(video.field_order));
}

export function needsCadenceRefresh(probe: any): boolean {
  if (!cadenceCandidate(probe)) return false;
  const evidence = probe.displayCadence as DisplayCadenceEvidence | undefined;
  if (evidence?.version !== 1) return true;
  const video = singleVideo(probe);
  const tick = headerFrameRate(video?.time_base);
  const rate = headerFrameRate(video?.r_frame_rate);
  return !evidence.failure && evidence.frames >= 90 && evidence.cadence === 'high' &&
    evidence.timing === 'dense' && evidence.quantized60 === undefined && !observedProgressive60Cadence(evidence) &&
    isCoarseVideoTimestampTick(tick) && nominalAvc60(rate, tick);
}

export function needsMpeg2CadenceDetail(evidence?: DisplayCadenceEvidence) {
  return evidence?.version===1&&evidence.cadence==='unknown'&&!evidence.failure&&!evidence.timing;
}

export function needsMpeg2FieldDetail(evidence?: DisplayCadenceEvidence) {
  return evidence?.version===1&&evidence.cadence==='high'&&!evidence.failure&&!evidence.field5994;
}

// Above the legacy 60p interval band, normal timestamp rounding can put
// consecutive intervals outside that band. Keep the phase test well below
// one frame, even for a source with a coarse timestamp clock.
function isCoarseVideoTimestampTick(tick: number | undefined): tick is number {
  return tick !== undefined && tick > .015 / 60 && tick <= .002;
}

export function nominalAvc60(rate: number | undefined, tick: number | undefined): boolean {
  if (rate === undefined) return false;
  return rate === 60000 / 1001 || rate === 60 || isCoarseVideoTimestampTick(tick) &&
    (Math.abs(rate - 60000 / 1001) <= .01 || Math.abs(rate - 60) <= .01);
}

/** Rounded timestamps on one grid share a phase interval. Check its
 * intersection across the sample, so local rounding cannot hide drift. */
function quantized60Grid(frames: readonly {pts:number}[], tick: number): boolean {
  return [1001 / 60000, 1 / 60].some(period => {
    const first = frames[0].pts;
    let minimum = 0, maximum = 0;
    for (let i = 1; i < frames.length; i++) {
      const phase = frames[i].pts - first - i * period;
      minimum = Math.min(minimum, phase);
      maximum = Math.max(maximum, phase);
    }
    return maximum - minimum <= tick + 1e-8;
  });
}

const fieldPeriod=1001/60000;
const fieldTolerance=.00085;

function fieldEvidence(frames: readonly {pts:number}[]): Field5994Evidence {
  if(frames.length<90)return {state:'insufficient'};
  const opening=frames[1].pts-frames[0].pts;
  const periods=Math.round(opening/fieldPeriod);
  // One bounded opening gap, with its size explicitly preserved in evidence.
  const skipOpening=periods>=2&&periods<=3&&Math.abs(opening-periods*fieldPeriod)<=fieldTolerance;
  const first=skipOpening?1:0;
  let intervals=0;
  for(let i=first+1;i<frames.length;i++){
    if(Math.abs(frames[i].pts-frames[i-1].pts-fieldPeriod)<=fieldTolerance)intervals++;
  }
  const count=frames.length-1-first;
  const observedFps=count/(frames.at(-1)!.pts-frames[first].pts);
  const state=intervals===count
    ?Math.abs(observedFps-60000/1001)<=.04?'sustained':'other'
    :intervals>0?'mixed':'other';
  return {state,intervals,observedFps,...(skipOpening?{startupMissingFields:periods-1}:{})};
}

/** A nominal or average header value cannot establish a decoded cadence. */
export function resolvedDisplayCadence(probe: any): DisplayCadence {
  const video = singleVideo(probe);
  if (!video || (video.field_order && !['unknown', 'progressive'].includes(video.field_order))) return 'unknown';
  const evidence = probe.displayCadence;
  if (evidence?.version === 1 && (evidence.cadence === 'low' || evidence.cadence === 'high')) return evidence.cadence;
  return 'unknown';
}

/** A bounded progressive PTS sample authorizes resampling; later frames are audited during JIT. */
export function observedAvcSampling(e?:DisplayCadenceEvidence):boolean {
 return e?.version===1&&!e.failure&&e.frames>=4&&e.spanSeconds>0&&
  ['regular','dense','bounded-vfr','short','outside-envelope'].includes(e.timing??'');
}

/** Bounded opening evidence, with the existing per-frame streaming audit still required. */
export function observedProgressive60Cadence(e?: DisplayCadenceEvidence): boolean {
  if (e?.version !== 1 || e.failure || e.cadence !== 'high' || e.timing !== 'dense' ||
      e.frames < 90 || e.frames > 96 || !(e.spanSeconds >= 1 && e.spanSeconds <= 4)) return false;
  const intervals = e.intervals;
  return !!intervals?.approximate && (intervals.approximate['60'] ?? 0) >= e.frames - 3 &&
    !intervals.approximate['50'] && !intervals.approximate['120'] &&
    intervals.dense >= e.frames - 3 && intervals.longestDenseRun >= 80;
}

/** Inspect decoded presentation times. Pixel equality carries no timing evidence. */
export function classifyDisplayCadence(frames: readonly {pts: number; progressive: boolean}[], secondsPerTick?: number): DisplayCadenceEvidence {
  const spanSeconds = frames.length > 1 ? frames.at(-1)!.pts - frames[0].pts : 0;
  const result: DisplayCadenceEvidence = {version: 1, cadence: 'unknown', frames: frames.length, spanSeconds: Math.max(0, spanSeconds || 0)};
  let high = false;
  let dense = 0;
  let irregular = 0;
  const approximate: NonNullable<DisplayCadenceEvidence['intervals']>['approximate']={};
  let denseCount=0,longestDenseRun=0;
  for (const [index, frame] of frames.entries()) {
  if (!Number.isFinite(frame.pts)) return {...result,timing:'missing-pts',field5994:{state:'unsafe'}};
  if (!frame.progressive) return {...result,timing:'interlaced',field5994:{state:'unsafe'}};
    if (!index) continue;
    const interval = frame.pts - frames[index - 1].pts;
    if (interval <= 0 || interval > 0.125) return {...result,timing:interval===0?'duplicate':interval<0?'reversed':'gap',field5994:{state:'unsafe'}};
    const rate=[24,30,50,60,120].find(fps=>Math.abs(interval*fps-1)<=.015);
    const band=rate===undefined?'other':String(rate) as keyof typeof approximate;
    approximate[band]=(approximate[band]??0)+1;
    if (interval < 1 / 36) {
      dense++;
      denseCount++;
      longestDenseRun=Math.max(longestDenseRun,dense);
      if (dense >= 8) high = true;
    } else {
      dense = 0;
    }
    if (interval < 1 / 32 || interval > 1 / 22) irregular++;
  }
  if(frames.length>1)result.intervals={approximate,dense:denseCount,longestDenseRun};
  if(high)result.field5994=fieldEvidence(frames);
  if (high && frames.length >= 90 && frames.length <= 96 && isCoarseVideoTimestampTick(secondsPerTick)) {
    result.quantized60 = quantized60Grid(frames, secondsPerTick);
  }
  if (high) return {...result, cadence: 'high',timing:'dense'};
  const rate = (frames.length - 1) / spanSeconds;
  if (spanSeconds >= 1 && rate >= 22.5 && rate <= 31 && irregular <= Math.max(2, Math.floor(frames.length * 0.05))) {
    return {...result,cadence:'low',timing:'regular'};
  }
  // A narrow VFR envelope needs no high-rate field conversion. Keep this
  // separate from the original classification used by AVC and existing caches.
  const bounded=spanSeconds>=1&&rate>=22.5&&rate<=31&&frames.every((f,i)=>
    !i||(f.pts-frames[i-1].pts>=1/32&&f.pts-frames[i-1].pts<=1/15));
  return {...result,timing:bounded?'bounded-vfr':spanSeconds<1?'short':'outside-envelope'};
}

export async function observeOpeningCadence(file: string, signal?: AbortSignal, maximumFrames:32|96=96, timeoutMs=3000): Promise<DisplayCadenceEvidence> {
  try {
    const {stderr} = await execute(ffmpeg(), [
      '-hide_banner', '-nostdin', '-xerror', '-threads', '4',
      '-probesize', '4194304', '-analyzeduration', '2000000', '-i', file,
      '-map', '0:v:0', '-an', '-sn', '-dn', '-filter_threads', '1',
      '-vf', 'sidedata=mode=delete,showinfo=checksum=0', '-fps_mode', 'passthrough', '-frames:v', String(maximumFrames), '-t', '4', '-f', 'null', '-',
    ], {windowsHide: true, timeout: timeoutMs, maxBuffer: 256 * 1024, signal});
    const timeBase = /config in time_base: (\d+\/\d+)/.exec(stderr);
    const secondsPerTick = headerFrameRate(timeBase?.[1]);
    if (secondsPerTick !== undefined) {
      const records = [...stderr.matchAll(/\bn:\s*(\d+)\s+pts:\s*(\S+)[^\r\n]*?\bi:(\S)/g)].slice(0, maximumFrames);
      if (records.every((record, index) => Number(record[1]) === index)) {
        const evidence = classifyDisplayCadence(records.map(record => ({
          pts: Number(record[2]) * secondsPerTick, progressive: record[3] === 'P',
        })), secondsPerTick);
        if (evidence.timing === 'regular' || evidence.timing === 'dense' || evidence.timing === 'bounded-vfr') {
          evidence.decodedTimeBase = timeBase?.[1];
        }
        return evidence;
      }
    }
  } catch (error) {
    signal?.throwIfAborted();
    const timeout = (error as {killed?: boolean; signal?: string}).killed === true &&
      (error as {signal?: string}).signal === 'SIGTERM';
    return {...classifyDisplayCadence([]), failure: timeout ? 'timeout' : 'error'};
  }
  return {...classifyDisplayCadence([]),timing:'unavailable'};
}
