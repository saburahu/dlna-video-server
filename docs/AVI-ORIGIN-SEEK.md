# AVI origin replay

Some AVI files have an initial decoded display timestamp that differs from the
container index origin. An FFmpeg input seek, including an explicit seek to
zero, can skip decoded pictures and audio that are present when opening the
file sequentially. A valid timestamp on the resulting output alone does not
prove that the requested source content was retained.

For AVI, a decoded-timeline fallback or sequential-index fallback that requires
the first checkpoint now marks the seek plan for origin replay. The AVC executor
omits input `-ss` and keeps its existing absolute picture selection and audio
trim. Other containers and ordinary indexed seeks keep their existing behavior.

The MPEG-2 executor uses the existing bounded checkpoint service to inspect the
AVI prefix. Only requests at or before the first observed picture use origin
replay, with timestamp-preserving decode and the existing requested-position
trim. Later requests keep the established accurate input seek. This adds a
bounded prefix preparation cost for AVI seeks; it is not a full-library scan.

No codec settings, frame selection policy, audio sample compensation, endpoint
tolerance, stream PID, output format, or recording-TS path changes are made.
The existing source-version checks, cancellation, concurrency controls and
cleanup barrier remain in use. HEAD does not encode media; its advertised NPT
range is checked against GET.

Validation distinguishes source PCM and pre-encode picture correspondence from
lossy output decoding, transport correctness and receiver behavior. An isolated
HTTP/decode test is not receiver verification. This change does not claim to
resolve every AVI index defect, arbitrary audio priming, WMV seek recovery, or
WMA natural-EOF behavior.
