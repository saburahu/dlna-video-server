# HDR runtime — v0.6.0-rc.7

## One FFmpeg installation

Private includes the validated Windows x64 FFmpeg 8.1.2 full build. Clean Setup requires no separate HDR FFmpeg path. Public does not redistribute FFmpeg: download the official Gyan 8.1.2 full static build, and select its bin directory containing ffmpeg.exe and ffprobe.exe in the existing Setup flow. Essentials does not include libplacebo and is insufficient for HDR. Public may still use supported essentials builds for SDR; the dashboard explains unavailable HDR.

HDR and normal AVC/AAC use the same executable in two managed processes. Existing NUT timestamp transfer, cancellation, clock auditing, tone mapping and colour settings are retained. A Vulkan-capable GPU and working Vulkan driver are required. GPU capability is checked at packaged startup, and the dashboard shows readiness, errors and the remedy. No automatic unvalidated CPU colour fallback is used.

The validated full archive is https://github.com/GyanD/codexffmpeg/releases/download/8.1.2/ffmpeg-8.1.2-full_build.zip (SHA-256 b8cdefab5f50590a076c27c2b56b0294a0e6154faded28ba1ba05ebc4f801f57). Build/source and executable hashes are recorded in runtime-lock.json / hdr-runtime-lock.json and the package manifest. Gyan static builds are GPLv3; the Private package retains the actual build license and notices. No nonfree build is accepted.

## Existing settings and diagnostics

Old hdrFfmpegPath and PT3_HDR_FFMPEG values are ignored by packaged playback, including valid old 7.1.1 paths and nonexistent paths. The normal FFmpeg selection is authoritative. No old colour path has to be copied during an upgrade. Do not edit DB/cache or clear the catalogue to enable HDR. Public should select the single 8.1.2 full directory again if its external path was not carried to the new installation.

Diagnose.cmd reports HDR readiness. The browser dashboard displays the same startup result. Restart after changing the normal external FFmpeg installation or GPU driver. control.mjs hdr checks the unified runtime; it no longer selects an independent colour executable. An explicit --file must match the already selected normal FFmpeg.

## Update and rollback

Stop the old server and preserve its complete launcher.json, original ZIP and data backup. Extract the new ZIP into another directory, then use the existing offline import/Setup flow with a local data directory. Preserve UDN only when replacing the old server; never run two copies with the same UDN/port. Public uses its normal external FFmpeg Setup selection. Confirm the dashboard HDR readiness before playback. For rollback stop the candidate and use the older ZIP with its saved launcher configuration and pre-update state backup. Keep the newer state separately for diagnosis. Original media is never copied into the state backup.

HLG-compatible Dolby Vision profile8 base-layer processing, no RPU or dynamic peak detection, remains the validated colour scope. Other HDR profiles are not automatically admitted. Existing 59.94p compatibility settings and unresolved DBR rapid-skip limitation remain unchanged.

The colour worker uses FFmpeg automatic hardware decoding where available, then losslessly normalizes P010 storage to planar 10-bit before existing audits. CPU/native encoding and two-process timestamp transfer remain unchanged. High-resolution/high-fps real-time performance may require a working HEVC Main10 hardware decoder as well as Vulkan. A Vulkan-capable GPU alone is not a performance guarantee.
