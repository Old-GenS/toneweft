// Turns a song's clashes and off-chord notes into things to fix: the same slip in several bars is one
// entry, and each names the nearest notes that fit.
import { midiName, NOTE_NAMES } from '../../src/music/pitch';
import type { NoteFinding } from './analyze';
import { barsText } from './problem';
import type { Problem } from './problem';

const name = (midi: number): string => midiName(midi, NOTE_NAMES.mixed);
const semitoneAbove = (a: number, b: number): boolean => (((a - b) % 12) + 12) % 12 === 1;

/** The nearest pitch that fits below `midi`, and above it. */
function nearest(midi: number, safe: readonly number[], over: readonly number[]): number[] {
  const fits = (pitch: number): boolean => safe.includes(pitch % 12) && !over.some((low) => semitoneAbove(pitch, low));
  return [-1, 1].flatMap((step) => {
    for (let away = 1; away <= 6; away += 1) if (fits(midi + step * away)) return [midi + step * away];
    return [];
  });
}

export function noteProblems(findings: readonly NoteFinding[]): Problem[] {
  // A note can clash with the pad, with the bass and be outside the chord: one slip, one entry.
  const slips = new Map<string, NoteFinding & { over: undefined; under: { track: string; midi: number }[] }>();
  for (const { over, ...found } of findings) {
    if (found.ok !== undefined) continue;
    const key = `${found.bar} ${found.track} ${found.midi}`;
    const slip = slips.get(key) ?? { ...found, over: undefined, under: [] };
    if (over && !slip.under.some((low) => low.track === over.track && low.midi === over.midi)) slip.under.push(over);
    slips.set(key, slip);
  }
  const groups = new Map<string, { bars: number[]; what: string; moves: number[]; track: string; midi: number }>();
  for (const { bar, track, midi, chord, safe, under } of slips.values()) {
    const what = under.length > 0
      ? `${track} ${name(midi)} is a semitone above ${under.map((low) => `${low.track} ${name(low.midi)}`).join(' and ')}`
      : `${track} ${name(midi)} is not in the chord, ${chord}`;
    const group = groups.get(what) ?? { bars: [], what, moves: nearest(midi, safe, under.map((low) => low.midi)), track, midi };
    group.bars.push(bar);
    groups.set(what, group);
  }
  return [...groups.values()].map(({ bars, what, moves, track, midi }) => {
    const move = moves.length > 0 ? `Move it to ${moves.map(name).join(' or ')}.` : 'Change the note or what is under it.';
    const each = new Set(bars).size > 1 ? ', a line for each bar' : '';
    return {
      what: `${barsText(bars)}: ${what}`,
      fix: `${move} If you mean it, say why${each}: # ok @${Math.min(...bars)} ${track} ${name(midi)}: <reason>`,
    };
  });
}
