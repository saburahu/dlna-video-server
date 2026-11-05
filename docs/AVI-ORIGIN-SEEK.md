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

For MPEG-2 AVI seeks inside the three-second preparation budget, the existing
checkpoint service supplies the initial picture. When the requested trim is
past that picture, origin replay requires the next decoded picture to be a
dependent picture at or after the trim. The original timestamps and
requested-position trim are preserved. Requests outside the budget bypass
this prefix preparation.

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
