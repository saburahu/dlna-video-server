/** Bounded decoded-format facts shared by catalog and live execution. */
export function decodedPixelFormat(value: unknown) {
 const m = /^yuv(j?)(420|422|444)p(?:(10|12|14|16)(?:le|be))?$/.exec(String(value));
 if (!m || (m[1] && m[3])) return;
 return {bitDepth: Number(m[3] ?? 8), chroma: m[2], jpegRange: !!m[1]};
}

const sdrTransfers = new Set(['bt709', 'smpte170m', 'bt470bg', 'bt470m', 'iec61966-2-4']);
const unspecified = (v: unknown) => v === undefined || v === 'unknown' || v === 'unspecified';

export function ordinarySdr(video: any) {
 return (unspecified(video?.color_transfer) || sdrTransfers.has(video.color_transfer)) &&
  video?.color_primaries !== 'bt2020' &&
  !['bt2020nc', 'bt2020c', 'ictcp'].includes(video?.color_space) &&
  !video?.side_data_list?.some((s: any) => /dovi|mastering display|content light|hdr/i.test(s.side_data_type ?? ''));
}

/** The AVC scale/format stage converts YUV depth and sampling before x264.
 * Wide-gamut, HDR and ambiguous high-depth sources need a separate plan. */
export function avcSdrPixelConversion(video: any) {
 const format = decodedPixelFormat(video?.pix_fmt);
 if (!format || !ordinarySdr(video)) return false;
 if (format.bitDepth === 8 && format.chroma === '422' && video.codec_name === 'mjpeg' && format.jpegRange) return true;
 if (!['h264', 'hevc'].includes(video.codec_name) || format.chroma !== '422') return false;
 return format.bitDepth === 10 &&
  ['tv', 'pc'].includes(video.color_range) &&
  ['bt709', 'smpte170m', 'bt470bg'].includes(video.color_space) &&
  ['bt709', 'smpte170m', 'bt470bg'].includes(video.color_primaries) &&
  ['bt709', 'smpte170m', 'bt470bg'].includes(video.color_transfer);
}
