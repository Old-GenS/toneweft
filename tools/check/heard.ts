// Whether a player can hear the song at all: silence at its start, in its middle or at its end, an opening far quieter
// than the rest, or a song too quiet as a whole. The other checks compare the parts with each other, so they
// pass a song whose parts are all missing or all faint.
import type { Song } from '../../src/music/song';
import { tickToSeconds } from '../../src/music/timing';
import type { MeasuredSong } from './levels';
import { barsText } from './problem';
import type { Problem } from './problem';

// The longest rest, in seconds, that none of the radio's 77 songs or the library's six goes past.
const OPENING_REST = 1.5;
const REST = 3;
// How far under the song its first two seconds may play, in LU, and how quiet the whole song may be.
const OPENING_UNDER = 15;
const FAINT = -50;

/** The layer a game always plays: `base`, or everything in a song that has none. */
export const alwaysHeard = <T extends { layer: string }>(tracks: readonly T[]): T[] => {
  const base = tracks.filter((track) => track.layer === 'base');
  return base.length > 0 ? base : [...tracks];
};

/** Reads `# balance-ok [@<bars>] song: <reason>`: a silence or a quiet start that is meant. */
type Explained = (from: number, to: number) => boolean;

/** Stretches with no note sounding, found in the score, so they need no render. */
export function silenceProblems(song: Song, explained: Explained = () => false): Problem[] {
  const last = song.bars[song.bars.length - 1];
  if (!last) return [];
  const end = last.startTick + last.ticks;
  const notes = alwaysHeard(song.tracks).flatMap((track) => track.notes.map(({ tick, ticks }) => [tick, tick + ticks]))
    .sort((a, b) => a[0] - b[0]);
  const gaps: [number, number][] = [];
  let heard = 0;
  for (const [from, to] of [...notes, [end, end]]) {
    if (from > heard) gaps.push([heard, from]);
    heard = Math.max(heard, to);
  }
  return gaps.flatMap(([from, to]) => {
    const seconds = tickToSeconds(song, to) - tickToSeconds(song, from);
    if (seconds <= (from === 0 ? OPENING_REST : REST)) return [];
    const bars = song.bars.filter((bar) => bar.startTick < to && bar.startTick + bar.ticks > from).map((bar) => bar.number);
    if (explained(bars[0], bars[bars.length - 1])) return [];
    const where = from === 0 ? 'the song starts with' : to === end ? 'the song ends with' : 'nothing plays for';
    return [{
      what: `${barsText(bars)}: ${where} ${seconds.toFixed(1)} s${from === 0 || to === end ? ' of silence' : ''}`,
      fix: from === 0 ? 'Start a part on the first beat: a player hears nothing and thinks the music is broken.'
        : `Hold a part through those bars, or cut them. If the silence is meant, say so: # balance-ok @${bars[0]}-${bars[bars.length - 1]} song: <reason>`,
    }];
  });
}

/** A song, or its opening, too quiet to hear, from the render. */
export function faintProblems({ mix, whole }: Pick<MeasuredSong, 'mix' | 'whole'>, explained: Explained = () => false): Problem[] {
  if (whole < FAINT) {
    return [{ what: `the whole song is almost silent (${whole.toFixed(0)} LU; songs play at about -20 to -40)`, fix: 'Raise vol= on every track together, or their velocities.' }];
  }
  const opening = 10 * Math.log10((10 ** (mix[0] / 10) + 10 ** ((mix[1] ?? mix[0]) / 10)) / 2);
  if (!(whole - opening > OPENING_UNDER) || explained(1, 1)) return [];
  return [{
    what: `the first two seconds are ${(whole - opening).toFixed(0)} LU quieter than the song`,
    fix: 'Bring a part in at full level on the first beat. If the song should fade in, say so: # balance-ok @1 song: <reason>',
  }];
}
