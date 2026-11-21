# Common AVC output frame rate

The ordinary server selects the output grid from the source's observed presentation cadence and the receiver's existing JP AVC contract. The **Clients** page defaults to **Match the input**. A receiver using the common AVC contract does not need a saved preference.

- A qualifying progressive 59.94p or 60.000p input selects 1920×1080/60000/1001, H.264 Main L4.2. The single PTS sampler keeps the original playback duration and audio speed.
- Verified low cadence continues to use the existing 30000/1001 AVC grid where applicable. This includes 30.000p sources on that contract. Unresolved and other cadence cases keep their existing paths.
- The high-rate input gate uses a bounded decoded opening observation and the streaming PTS audit. It covers the existing HLG HDR path and already admitted unrotated SDR MP4/Matroska with progressive H.264/HEVC, 8-bit limited BT.709 and one playback audio stream. Existing input admission, geometry and audio safety checks still apply.
- The high-rate path uses AAC 48 kHz, JP Content Packet/TTS, TimeSeek and the existing pacing, 64 ms audio endpoint audit and process cleanup. It reserves a single logical JIT slot. The JP profile's normative conformance for Main L4.2 at 1080p59.94 is unconfirmed. Receiver playback evidence applies to the conditions actually tested.
- The existing AVC paths for AVCHD and two audio streams, MPEG-2, broadcast recordings and Direct Play retain their established contracts.

## Existing settings and URLs

Use **Keep established output** in the existing **Clients** page to restore the earlier output policy for a receiver. Stop playback before saving, then reopen the programme list on the receiver. Select **Match the input** to remove the override.

The existing `jit.json` schema and management endpoint are retained. A saved `established` record takes priority. A matching legacy `prefer-5994` record continues to work. If its endpoint identity changes, clear the saved record using **Match the input** to return to the ordinary policy after the receiver is corroborated. No manual configuration migration or cache reset is required.

The selected policy revision is included in high-cadence resource and session identities. HEAD and GET use the same timing constraint and Seek checkpoint identity. An obsolete receiver or output binding must be refreshed through Browse. The normal current endpoint check still applies when opening a stream. The existing `avc5994Compatibility` injection remains available for reproducing prior isolated trials.

Management API used by the Clients page. GET/POST `/api/clients/avc-frame-rate`. POST accepts the current row `id`, `revision` and `mode`. The existing values `prefer-5994` and `established` select automatic policy and established output respectively.
