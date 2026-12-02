import type { Mode } from './playback-decision.js';

/** All strategies have an explicit execution boundary. No legacy TS fallback. */
export function jitExecutorKind(strategy: Mode,videoOnly=false) {
  switch (strategy) {
    case 'full-transcode': return 'software-main40-jp' as const;
    case 'audio-transcode': return 'h264-copy-aac-experimental' as const;
    case 'video-transcode': return videoOnly?'software-main40-jp' as const:'not-connected' as const;
    case 'direct': case 'remux': return 'not-connected' as const;
  }
}
