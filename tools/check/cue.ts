// What `toneweft check` says about a song with a `loop:` header: its parts, layers and baked size, and
// what is wrong with its length or its loop point.
import { cueBytes, cueLayers, cueParts, cueWarnings, DEFAULT_CUE_LIMITS } from '../../src/music/cue';
import type { CueLimits } from '../../src/music/cue';
import type { Song } from '../../src/music/song';
import type { Problem } from './problem';

function seconds(value: number): string {
  return `${Math.round(value)} s`;
}

/** The `cue:` line, or null for a song that is no cue. */
export function cueLine(song: Song): string | null {
  const parts = cueParts(song);
  const bytes = cueBytes(song);
  if (!parts || bytes === null) return null;
  const layers = cueLayers(song).length;
  const shape = [
    parts.intro > 0 ? `intro ${seconds(parts.intro)}` : 'no intro',
    `loop ${seconds(parts.loop)}`,
    parts.ending > 0 ? `ending ${seconds(parts.ending)}` : 'no ending',
    `${layers} ${layers === 1 ? 'layer' : 'layers'}`,
    `about ${(bytes / 1e6).toFixed(1)} MB of memory once baked`,
  ];
  return `  cue: ${shape.join(' · ')}`;
}

export function cueProblems(song: Song, limits: Partial<CueLimits> = {}): Problem[] {
  return cueWarnings(song, { ...DEFAULT_CUE_LIMITS, ...limits }).map((what) => ({
    what,
    fix: what.includes('past the loop end')
      ? 'End those notes on the last bar of the loop, or they play over its first bar.'
      : `Cut bars${what.startsWith('loop') ? ' and shorten the loop: header' : ''}: every second takes the player's memory.`,
  }));
}
