/** FFmpeg 9 rejects the legacy output option. Call only for filters already
 * marking frames with setfield=tff or tinterlace=interleave_top. */
export function topFieldOptions(major=Number(process.env.PT3_FFMPEG_MAJOR)){
 return major>=9?[]:['-top','1'];
}
