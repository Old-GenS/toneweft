// Where nothing in a song plays, for whoever asks. A silence can be the best bar in a song, so this only says where.
import type { Song } from '../../src/music/song';
import { tickToSeconds } from '../../src/music/timing';
import { barsText } from './problem';

/** The layer a game always plays: `base`, or everything in a song that has none. */
const alwaysHeard = (song: Song) => {
  const base = song.tracks.filter((track) => track.layer === 'base');
  return base.length > 0 ? base : song.tracks;
};

/** Every stretch of a second or more with no note sounding. */
export function silences(song: Song): string[] {
  const last = song.bars[song.bars.length - 1];
  if (!last) return [];
  const end = last.startTick + last.ticks;
  const notes = alwaysHeard(song).flatMap((track) => track.notes.map(({ tick, ticks }) => [tick, tick + ticks]))
    .sort((a, b) => a[0] - b[0]);
  const found: string[] = [];
  let heard = 0;
  for (const [from, to] of [...notes, [end, end]]) {
    const seconds = from > heard ? tickToSeconds(song, from) - tickToSeconds(song, heard) : 0;
    if (seconds >= 1) {
      const bars = song.bars.filter((bar) => bar.startTick < from && bar.startTick + bar.ticks > heard).map((bar) => bar.number);
      found.push(`${barsText(bars)}: ${seconds.toFixed(1)} s`);
    }
    heard = Math.max(heard, to);
  }
  return found;
}
