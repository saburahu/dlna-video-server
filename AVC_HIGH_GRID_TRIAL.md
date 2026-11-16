# AVC 1080p59.94 common-JIT experiment

The existing JIT pipeline is reused. The default remains common 1080p29.97, with MPEG-2/recording routes unchanged. An injected loopback-only experiment can use the same single PTS sampler at 60000/1001, actual Main4.2 encoding, rational 1501/1502-tick audit and output-rate-specific seek checkpoint keys. It requires bounded progressive high-rate HDR evidence and an explicit runtime experiment authorization, not a model/file/ID exception. Integer 60 is not silently treated as 59.94.

The existing HDR v2-A colour filters, NUT transport, AAC clock, rotation, HTTP pacing, cancellation and 64ms endpoint gate are unchanged. No receiver capability database or duplicate encoder pipeline was added. No user/client/movie correction toggle was added.

This is PC-only, not normal catalogue admission. The experimental HTTP response deliberately omits the unverified PN. The historical fixed-media 1080p59.94 prototype does not prove a correct contemporary DLNA profile or receiver acceptance. Do not advertise Main4.2 as a certified Main4.0 contract. Do not activate a TV catalogue until a truthful accepted declaration is available. A complete profile definition has not been recovered; its absence alone does not prove the format cannot work. 720p is only a later comparison if needed, not an automatic fallback.
