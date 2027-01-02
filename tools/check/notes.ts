// Puts a song's clashes and off-chord notes into words, one line for the same note in several bars.
import { midiName, NOTE_NAMES } from '../../src/music/pitch';
import type { NoteFinding } from './analyze';
import { barsText } from './problem';

const name = (midi: number): string => midiName(midi, NOTE_NAMES.mixed);

export function noteProblems(findings: readonly NoteFinding[]): string[] {
  // A note can clash with the pad, with the bass and be outside the chord: one slip, one entry.
  const slips = new Map<string, NoteFinding & { over: undefined; under: { track: string; midi: number }[] }>();
  for (const { over, ...found } of findings) {
    if (found.ok !== undefined) continue;
    const key = `${found.bar} ${found.track} ${found.midi}`;
    const slip = slips.get(key) ?? { ...found, over: undefined, under: [] };
    if (over && !slip.under.some((low) => low.track === over.track && low.midi === over.midi)) slip.under.push(over);
    slips.set(key, slip);
  }
  const groups = new Map<string, { bars: number[]; what: string }>();
  for (const { bar, track, midi, chord, under } of slips.values()) {
    const what = under.length > 0
      ? `${track} ${name(midi)} is a semitone above ${under.map((low) => `${low.track} ${name(low.midi)}`).join(' and ')}`
      : `${track} ${name(midi)} is not in the chord, ${chord}`;
    const group = groups.get(what) ?? { bars: [], what };
    group.bars.push(bar);
    groups.set(what, group);
  }
  return [...groups.values()].map(({ bars, what }) => `${barsText(bars)}: ${what}`);
}
