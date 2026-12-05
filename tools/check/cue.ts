// The cue lines `toneweft check` and `npm run check:songs` print under a song with a `loop:` header:
// its parts, layers and baked size, then any length or seam warning. Warnings never fail a check.
import { cueBytes, cueLayers, cueParts, cueWarnings, DEFAULT_CUE_LIMITS } from '../../src/music/cue';
import type { CueLimits } from '../../src/music/cue';
import type { Song } from '../../src/music/song';

function seconds(value: number): string {
  return `${Math.round(value)} s`;
}

export function cueLines(song: Song, limits: Partial<CueLimits> = {}): string[] {
  const parts = cueParts(song);
  const bytes = cueBytes(song);
  if (!parts || bytes === null) return [];
  const layers = cueLayers(song).length;
  const shape = [
    parts.intro > 0 ? `intro ${seconds(parts.intro)}` : 'no intro',
    `loop ${seconds(parts.loop)}`,
    parts.ending > 0 ? `ending ${seconds(parts.ending)}` : 'no ending',
    `${layers} ${layers === 1 ? 'layer' : 'layers'}`,
    `about ${(bytes / 1e6).toFixed(1)} MB baked at game quality`,
  ];
  const warnings = cueWarnings(song, { ...DEFAULT_CUE_LIMITS, ...limits });
  return [`  cue: ${shape.join(' · ')}`, ...warnings.map((warning) => `  warning: ${warning}`)];
}
