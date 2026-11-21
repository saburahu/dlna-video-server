import {inspectTsSource} from './ts-source-classification.js';
import type {Fingerprint} from './playback-shadow.js';

export const cameraTsFilename = (file: string) => /\.(?:mts|m2ts|ts)$/i.test(file);

/** A single HDMV video/audio program can use the existing AVC/AAC conversion.
 * PGS is an ancillary stream and is excluded by the existing explicit A/V maps. */
export function cameraTsInput(probe: any) {
  if (probe?.cameraTsClassification?.kind !== 'avchd-candidate' ||
      probe.cameraTsClassification.packetSize !== 192 ||
      probe.format?.format_name !== 'mpegts' || !Array.isArray(probe.streams)) return false;
  const types: number[] = probe.cameraTsClassification.streamTypes ?? [];
  if (types.filter(t => t === 0x1b).length !== 1 ||
      types.filter(t => t === 0x81).length !== 1 ||
      types.some(t => ![0x1b, 0x81, 0x90].includes(t))) return false;
  const video = probe.streams.filter((s: any) => s.codec_type === 'video');
  const audio = probe.streams.filter((s: any) => s.codec_type === 'audio');
  const [v] = video, [a] = audio;
  return video.length === 1 && audio.length === 1 &&
    v.codec_name === 'h264' && v.pix_fmt === 'yuv420p' &&
    [1440, 1920].includes(v.width) && v.height === 1080 &&
    ['tt', 'bb', 'tb', 'bt'].includes(v.field_order) &&
    v.avg_frame_rate === '30000/1001' &&
    !['arib-std-b67', 'smpte2084'].includes(v.color_transfer) && v.color_primaries !== 'bt2020' &&
    a.codec_name === 'ac3' && Number(a.sample_rate) === 48000 &&
    (a.channels === 2 || a.channels === 6 && ['5.1', '5.1(side)'].includes(a.channel_layout)) &&
    Number.isFinite(Number(probe.format.start_time)) &&
    probe.streams.every((s: any) => ['video', 'audio'].includes(s.codec_type) ||
      s.codec_type === 'subtitle' && s.codec_name === 'hdmv_pgs_subtitle');
}

export function cameraTsClassification(fingerprint: Fingerprint) {
  return inspectTsSource(fingerprint.path, fingerprint);
}

/** FFmpeg -copyts -start_at_zero subtracts the same container origin for A/V. */
export function cameraTsPlaybackProbe(probe: any) {
  if (!cameraTsInput(probe) || probe.cameraTsTimeline) return probe;
  const origin = Number(probe.format.start_time);
  return {
    ...probe, cameraTsTimeline: true,
    streams: probe.streams.map((stream: any) => ({
      ...stream,
      ...(Number.isFinite(Number(stream.start_time))
        ? {start_time: String(Number(stream.start_time) - origin)} : {}),
    })),
  };
}
