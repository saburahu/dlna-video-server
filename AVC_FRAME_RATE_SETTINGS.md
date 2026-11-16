# Receiver AVC output preference

The ordinary server's **Clients** page offers **Established output (default)** and **Prefer 1080p59.94 (compatibility)** for a currently corroborated AVC receiver. Open the server's programme list on the receiver, then refresh Clients. Stop playback before saving. Reopen the programme list after a change. No command line or separate management service is needed.

This is an explicit receiver output preference, not an automatic model allowlist or a source-specific correction. It reuses current request/endpoint association, admission, `jit.json`, the existing atomic JSON store, the clients page and the common ContentDirectory/HTTP JIT. No new encoder pipeline or capability database is introduced. Default and other receivers' existing contracts remain unchanged.

## Scope

- The validated high-grid input scope remains progressive HEVC Main10 HLG/BT.2020 with existing SDR v2-A normalization, AAC selection and bounded high-cadence evidence. Unknown HDR, interlaced, unobserved and unsupported inputs acquire no new permission.
- Qualifying high-rate HDR uses 1920x1080, H.264 Main L4.2, 60000/1001 progressive with the existing AAC48k, JP Content Packet/TTS, TimeSeek and pacing contract. JP normative conformance for this combination remains **unconfirmed**; recording-programme UI playback acceptance has been observed on one receiver under this exact contract.
- A 60/1 source is sampled by PTS to 60000/1001 without changing playback or audio speed. This does not enable exact 60/1 output. Low-rate inputs and the MPEG-2, dual-audio, recording-TS and Direct Play routes retain their established conditions. A preference is not a promise that every source will use 59.94p.
- The shared input sampler, HDR colour worker, native encoder/AAC, rational TS tick audit, 64ms endpoint audit, cancellation and process recovery are reused. No 720p fallback is added. The preference path uses a single logical JIT slot.

## Persistence and consistency

The selected endpoint is stored in `jit.json` under `avcFrameRates`, version `receiver-avc-frame-rate-v1`. It binds UDN, ConnectionManager control URL, Sink hash and implementation fingerprint. Model/friendly names are display labels only. Current request binding and current capability recheck are mandatory; cached, ambiguous or changed endpoint evidence cannot activate the preference. UI eligibility uses the existing selected AVC target, not manufacturer/model inference.

The record is a user choice, **not** a synthesized playback-success or normative-capability record. The same setting is available to other already admitted AVC receivers, with their default preserved until explicitly selected. A recorder using the established MPEG-2 target is not redirected to AVC.

Preference revision is part of the resource binding and runtime/session identity. HEAD and GET use the same output timing constraint; runtime checkpoints include the output rate. A stale high-rate URL is rejected after restoring the default. Changing settings is blocked during active/preparing requests; new requests are temporarily rejected while the setting is being saved. Unknown JSON values fail closed.

Preferences survive restart. After restart, a fresh receiver list request must corroborate the endpoint again. An offline saved preference can be removed without enabling anything. Restore **Established output** to remove that receiver's override; existing DB, source keys, observations and other settings are retained. No cache purge is required.

Management API (used by the existing UI): GET/POST `/api/clients/avc-frame-rate`. POST requires the current row `id`, `revision` and `mode` (`established` or `prefer-5994`). Same-origin checks and existing LAN management access rules apply. No API accepts a file name or a free-form target/codec.

## Historical experiment

`avc5994Compatibility` dependency injection remains available for reproducing the old isolated experiment, but is not required for the browser preference or ordinary server. The normal path rechecks a saved output authorization at runtime. Prior short-source hardware and long-source PC evidence remain valid at their recorded conditions; no repeated short-source hardware test is needed merely to enable this management path.

Other receiver results must remain separate from the confirmed contract. Keep the established output if the new condition is unverified or rejected. A new receiver experiment is optional, not required to keep its existing support.
