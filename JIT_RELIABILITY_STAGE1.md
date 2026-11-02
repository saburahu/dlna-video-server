# General JIT reliability: stage 1

Based on the released 0.4.5 executors. Recording-TS delivery and encoder recipes are unchanged.

## HEAD preparation

HEAD has an independent limit of two concurrent preparations. Excess requests receive 409 with Retry-After. A HEAD does not cancel a playing GET or reserve a playback slot. This is a separate budget, not a combined CPU guarantee for HEAD and playback.

Metadata inspection, current-capability lookup, bounded timing selection, checkpoint construction and seek resolution receive the request cancellation signal. The HEAD budget is released after awaited preparation unwinds. Socket close alone does not prematurely free it.

HEAD uses the same timing-selection policy as GET rather than a cache-only provisional clock. Checkpoints cover at most min(duration, requested NPT + 3 seconds), matching GET's existing prefix bound. A late cold seek can still require a long prefix, and ambiguous timestamps can require decoding from the beginning. This change is not constant-time seeking.

HEAD never starts an encoder or emits a response body. Invalid ranges retain their existing error mapping. Failed or cancelled preparation cannot become a successful HEAD. The bounded timing analysis can add work to a cold HEAD compared with its former cache-only timing selection; it avoids advertising a different clock from GET.

## Coverage observations

STREAM_COVERAGE records requested range, observed first/last timestamps and frame counts for video and each output audio track, after removing the established transport shift. Audio's exclusive observed endpoint includes the fixed AAC frame duration. The last video picture's duration is unknown.

Coverage is shadow-only in this stage. Contradictory statistics are labelled invalid; other output is unverified. Neither status replaces the existing clock, source-version, transport or 64ms audio-endpoint gates. No new rejection is based on a guessed video duration. Legal short video, delayed audio, VFR and partial seeks are not automatically rejected.

These aggregates do not prove source-content preservation, enumerate internal gaps, or establish an expected source picture endpoint. Source-to-output correspondence and independent sample/picture evidence remain prerequisites for stronger rejection. Coverage is currently emitted at completed generation; earlier cancellation continues to use existing partial JIT_END statistics.

## Verification boundaries

The added loopback HEAD test checks bounded arguments, cancellation, two concurrent preparations, overload, invalid NPT, no encoder and retry after cancellation. Existing GET replacement tests remain authoritative. Dependency-controlled HTTP tests do not prove real decoder performance or receiver behavior.

No new receiver compatibility or repair of the unresolved legacy-container seek issue is claimed. No new distribution archive is produced.
