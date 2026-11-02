# WMV seek recovery: evidence and remaining requirements

The previous HEAD preparation limits, cancellation propagation and per-stream shadow coverage remain in place. This investigation does not change encoder arguments, transport clocks, audio endpoint tolerance, admission policy, or playback-session ownership.

## What a PC result establishes

Successful demux, independent decode, transport checks and server cleanup establish the corresponding server-side contracts for the inspected interval. They do not establish that a receiver resumed its decoder, displayed video, rendered audio or reached a natural user-interface EOF.

A client disconnect can be an explicit user stop. Neither a disconnect nor the absence of a server error is a receiver-success label. A historical report that a file played and switched audio also does not label every later seek request as successful.

## Conditions needed to isolate the receiver-visible failure

The essential comparison is the same source revision, receiver, requested position and playback recipe, with separately identified successful and failed operations. Each operation may contain multiple HTTP requests. Record which operation recovered video/audio, and distinguish the user's eventual stop from the time recovery failed.

Existing request IDs, generations, TimeSeek headers, preparation/encoder timestamps and cleanup events should be correlated first. If these do not explain the difference, a bounded summary of the actual emitted startup transport may become useful. A PC-regenerated prefix is not the byte sequence received during the original failed operation. Server-side counters are not receiver arrival or decoder state.

## Changes not justified by the present evidence

Do not change copyts, mux delay, PCR origin, pacing, GOP or audio trimming merely because those settings differ from another container. Do not apply a fixed seek offset, extend the 64ms tolerance, or infer a position from bytes already sent. Near-start-only explanations cannot account for failures also reported at intermediate positions.

Legacy-container natural-EOF endpoint mismatches, independent sample-alignment differences and receiver seek recovery are separate questions unless evidence connects them. Audio-only delivery is also distinct from decoding WMA inside a video file. Subtitle and secondary-codec admission remain separately scoped.

## Next decision

If server-side or source-decoder failure is reproduced, fix that specific contract and retain the established recipe. If the receiver-visible failure cannot be reproduced or correlated, preserve the unresolved status. A new remux engine is not justified by missing receiver evidence alone.

This document does not claim that WMV seek recovery is fixed and does not request an additional receiver test.
