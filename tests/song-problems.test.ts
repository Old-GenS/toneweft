import { describe, expect, it } from 'vitest';
import { analyzeSong } from '../tools/check/analyze';
import { noteProblems } from '../tools/check/notes';
import { barsText } from '../tools/check/problem';

const song = (...lines: string[]) => ['title: T', 'composer: SZ', 'year: 2026', 'source: original', 'category: originals',
  'style: studio', 'key: C major', 'tempo: 120', 'time: 4/4', ...lines].join('\n');
const PAD = ['track pad role=pad', '| [C3 E3 G3]/1 | % | % | % |'];
const notes = (...lines: string[]) => noteProblems(analyzeSong(song(...lines)).findings);

describe('noteProblems', () => {
  it('says the same clash in several bars once', () => {
    expect(notes('track tune role=lead', '| F4/1 | G4/1 | F4/1 | E4/1 |', ...PAD)).toEqual(['bars 1, 3: tune F4 is a semitone above pad E3']);
  });

  it('counts a clash that is also off the chord once', () => {
    expect(notes('# chords: C', 'track tune role=lead', '| F4/1 | G4/1 | C5/1 | E4/1 |', ...PAD)).toHaveLength(1);
  });

  it('names the chord of an off-chord note, and stays quiet once the song says why', () => {
    const tune = ['track tune role=lead', '| A4/1 | G4/1 | C5/1 | E4/1 |', ...PAD];
    expect(notes('# chords: C', ...tune)).toEqual(['bar 1: tune A4 is not in the chord, C']);
    expect(notes('# chords: C', '# ok @1 tune A4: leans into G', ...tune)).toEqual([]);
  });
});

describe('barsText', () => {
  it('writes runs of bars', () => {
    expect(barsText([21, 1, 2, 3])).toBe('bars 1-3, 21');
    expect(barsText([4])).toBe('bar 4');
  });
});
