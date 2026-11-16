# HDR v2-A installation — 0.6.0-rc.2

This is a local release candidate, not a published release. SDR and recording playback do not require the HDR colour worker.

## Separate tools

The native FFmpeg 8.1.2 handles AAC, AVC encoding and TS generation. Private bundles this build; Public requires the external native tools described in INSTALL. Do not select FFmpeg 7.1.1 as the native tool: its AAC clock is not the validated path.

HDR colour conversion uses a separate user-installed Gyan FFmpeg 7.1.1 full build with libplacebo 7.350.0. It is not included in either ZIP. Obtain the matching build from the upstream Gyan FFmpeg archive, and verify the SHA-256 in hdr-runtime-lock.json. Do not substitute an arbitrary same-version build. The external build is GPLv3; consult its LICENSE, build README and corresponding source before redistribution. Upstream: https://www.gyan.dev/ffmpeg/builds/ ; source revision: https://github.com/FFmpeg/FFmpeg/commit/db69d06eee . This package does not redistribute that colour binary.

Configure it with Setup, or from a command prompt in the extracted package:

    runtime\node.exe control.mjs hdr --file "tools\hdr\bin\ffmpeg.exe"
    runtime\node.exe control.mjs doctor

The path may be absolute or relative to the package root. It is saved in launcher.json as hdrFfmpegPath. PT3_HDR_FFMPEG explicitly overrides that setting; remove this environment variable to use the saved path. With neither setting the default is tools/hdr/bin/ffmpeg.exe. Restart this package after changing the worker. The hdr command tests the build and a small Vulkan conversion before saving. doctor reports readiness and Vulkan failures; missing HDR tools do not block SDR startup. No automatic Mobius fallback is used.

## Runtime and colour scope

A working Vulkan runtime and GPU driver supporting the libplacebo pipeline are required. Install a current GPU-vendor driver; nominal Vulkan support alone is not a playback guarantee. Diagnose tests actual device initialization. GPU colour conversion is combined with CPU HEVC decode and CPU AVC encode; only one logical JIT session is admitted. CPU/RAM/GPU demand depends on the source. Unsupported devices or missing drivers produce an HDR error rather than a new CPU colour approximation.

The pinned v2-A conversion is BT.2446A tone mapping with perceptual gamut mapping, BT.709 limited output, fixed peak handling and no dynamic Dolby Vision RPU. Only the verified HLG-compatible Dolby Vision profile 8 base-layer conditions are admitted. The nominal HLG peak and SDR white are conversion assumptions, not measurements of the source or display. Unknown Dolby Vision, PQ and Log are not blanket-supported.

## Evidence and limitations

Eight HDR MOVs received good playback feedback in the recording-programme UI. High-rate HDR retains the established 1080p29.97 default. A saved receiver output preference can select shared 1080p59.94 where the validated input gates pass; see AVC-FRAME-RATE-ja.md. Exact JP normative conformance is unconfirmed. Two long high-fps sources have playback/PC evidence but their TV natural EOF remains unconfirmed. Twenty-eight SDR MOV successes remain evidence for their tested output recipe. These are not claims that all camera videos or all receivers work.

Rapid repeated 30-second skips on a DBR may stop picture playback. Root cause is unresolved. Stop playback and reopen the same programme; the tested receiver can resume at its remembered position.

## Update and rollback

Stop the old instance, back up application state with its Backup command, and preserve the old ZIP and launcher.json. Extract the RC into a new directory. Import an offline copy with control.mjs import --from OLD_DATA --source-stopped, then Setup using a new local data directory. Preserve the UDN only when replacing the old instance; never run both with that UDN/port. External FFmpeg paths are launcher settings and must be configured in the new installation. Do not clear DB/cache or rescan the entire library to enable HDR.

For rollback stop the RC and use the previous package with the pre-update state backup and its original launcher configuration. Keep the newer state separately for diagnosis; do not rely on older code accepting future schema changes. Original media is never part of the state copy.
