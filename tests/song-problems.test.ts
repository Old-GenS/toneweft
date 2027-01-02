import { describe, expect, it } from 'vitest';
import { velocityGain } from '../src/audio/curves';
import { analyzeSong } from '../tools/check/analyze';
import { levelProblems } from '../tools/check/levels';
import type { MeasuredSong } from '../tools/check/levels';
import { noteProblems } from '../tools/check/notes';
import { barsText } from '../tools/check/problem';
import { partProblems } from '../tools/check/stats';

type Part = [id: string, role: string, loudness: number[], more?: { vol?: number; layer?: string; low?: number }];
/** A measured song with one 8-bar section for each loudness; -120 is a section the part rests in. */
function measured(parts: Part[], style = 'studio'): MeasuredSong {
  return {
    style,
    home: 'studio',
    tracks: parts.map(([id, role, , more]) => ({ id, role, layer: more?.layer ?? 'base', vol: more?.vol ?? 0.5 })),
    sections: parts[0][2].map((_, i) => ({ from: i * 8 + 1, to: i * 8 + 8, start: i * 16 })),
    mix: [-30, -30],
    whole: -30,
    levels: parts.map(([, , loudness, more]) =>
      loudness.map((play) => ({ loud: play, play, peak: play + 12, low: more?.low ?? null, plays: play > -120 }))),
  };
}
const judge = (parts: Part[], text = '', style?: string) => levelProblems(measured(parts, style), text);

describe('levelProblems', () => {
  it('finds nothing in an even mix', () => {
    expect(judge([['tune', 'lead', [-30, -30]], ['pad', 'pad', [-40, -40]], ['low', 'bass', [-29, -29]]])).toEqual({ problems: [], explained: [] });
  });

  it.each([-40, -47, -59, -90])('names a lead buried at %d, however quiet it is', (lead) => {
    const { problems } = judge([['tune', 'lead', [lead, lead], { vol: 0.01 }], ['pad', 'pad', [-30, -30]], ['low', 'bass', [-30, -30]]]);
    expect(problems).toHaveLength(1);
    expect(problems[0].what).toMatch(/^bars 1-16: the lead, tune, is buried, up to \d+ LU under low, pad$/);
    expect(problems[0].fix).toContain('on tune (now 0.01');
  });

  it('leaves the bars where the lead rests alone', () => {
    expect(judge([['tune', 'lead', [-120, -30]], ['pad', 'pad', [-28, -32]], ['low', 'bass', [-28, -32]]]).problems).toEqual([]);
  });

  it('blames a single part over the lead, and gives the volume that clears it', () => {
    const { problems } = judge([['tune', 'lead', [-34, -34]], ['harp', 'arp', [-24, -24]], ['pad', 'pad', [-40, -40]], ['low', 'bass', [-34, -34]]]);
    expect(problems).toEqual([{ what: 'bars 1-16: harp covers the lead, tune, by 10 LU', fix: 'Set vol=0.20 on harp (now 0.5, down 8 dB).' }]);
  });

  it('gives a velocity factor when only a few bars are off', () => {
    const { problems } = judge([['tune', 'lead', [-30, -30, -30]], ['horn', 'counter', [-31, -40, -31]]]);
    expect(problems[0].what).toBe('bars 9-16: horn is lost, 10 LU under tune');
    const factor = Number(/by ([\d.]+) \(up 5 dB\)/.exec(problems[0].fix)?.[1]);
    expect(20 * Math.log10(velocityGain(80 * factor) / velocityGain(80))).toBeCloseTo(5, 0);
  });

  it('changes only that style in a remix', () => {
    expect(judge([['tune', 'lead', [-30]], ['horn', 'counter', [-40]]], '', 'lofi').problems[0].fix).toContain('Set vol.lofi=');
  });

  it('keeps what the song explains apart, bar by bar', () => {
    const parts: Part[] = [['tune', 'lead', [-30, -30]], ['horn', 'counter', [-40, -40]]];
    const { problems, explained } = judge(parts, '# balance-ok @1-8 horn: far away');
    expect(problems.map(({ what }) => what)).toEqual(['bars 9-16: horn is lost, 10 LU under tune']);
    expect(explained).toEqual(['bars 1-8: horn is lost, 10 LU under tune: far away']);
  });

  it('names a boss layer nobody would notice', () => {
    const parts = (boss: number): Part[] => [['tune', 'lead', [-30]], ['toms', 'drums', [boss], { layer: 'boss' }]];
    expect(judge(parts(-32)).problems[0].what).toBe('the boss layer adds only 2.1 LU, so a player won\'t notice it come in');
    expect(judge(parts(-29)).problems).toEqual([]);
  });

  it('compares a bass with the kick under it', () => {
    const parts = (low: number): Part[] => [['tune', 'lead', [-30]], ['low', 'bass', [-30], { low }], ['kit', 'drums', [-30], { low: -30 }]];
    expect(judge(parts(-25)).problems[0].what).toBe('bars 1-8: the low end of low covers the kick in kit by 5 dB');
    expect(judge(parts(-30)).problems).toEqual([]);
  });

  it('never asks to lose the bass under a soft kick', () => {
    const [problem] = judge([['tune', 'lead', [-30]], ['low', 'bass', [-30], { low: -25 }], ['kit', 'drums', [-40], { low: -38 }]]).problems;
    expect(problem.fix).toContain('turn low down a little and kit up');
  });

  it('says both when a bass covers the lead and the kick', () => {
    const { problems } = judge([['tune', 'lead', [-30]], ['low', 'bass', [-24], { low: -25 }], ['kit', 'drums', [-30], { low: -30 }], ['pad', 'pad', [-40]]]);
    expect(problems.map(({ what }) => what)).toEqual([
      'bars 1-8: low covers the lead, tune, by 6 LU, and in bars 1-8: the low end of low covers the kick in kit by 5 dB',
    ]);
  });
});

const song = (...lines: string[]) => ['title: T', 'composer: SZ', 'year: 2026', 'source: original', 'category: originals',
  'style: studio', 'key: C major', 'tempo: 120', 'time: 4/4', ...lines].join('\n');
const PAD = ['track pad role=pad', '| [C3 E3 G3]/1 | % | % | % |'];
const notes = (...lines: string[]) => noteProblems(analyzeSong(song(...lines)).findings);

describe('noteProblems', () => {
  it('lists the same clash in several bars once, with the nearest notes that fit', () => {
    expect(notes('track tune role=lead', '| F4/1 | G4/1 | F4/1 | E4/1 |', ...PAD)).toEqual([{
      what: 'bars 1, 3: tune F4 is a semitone above pad E3',
      fix: 'Move it to E4 or G4. If you mean it, say why, a line for each bar: # ok @1 tune F4: <reason>',
    }]);
  });

  it('counts a clash that is also off the chord once', () => {
    expect(notes('# chords: C', 'track tune role=lead', '| F4/1 | G4/1 | C5/1 | E4/1 |', ...PAD)).toHaveLength(1);
  });

  it('names the chord of an off-chord note', () => {
    expect(notes('# chords: C', 'track tune role=lead', '| A4/1 | G4/1 | C5/1 | E4/1 |', ...PAD)[0]).toMatchObject({
      what: 'bar 1: tune A4 is not in the chord, C', fix: expect.stringContaining('Move it to G4 or C5.'),
    });
  });

  it('gives an ok line that explains the note, and then stays quiet', () => {
    const tune = ['track tune role=lead', '| F4/1 | G4/1 | C5/1 | E4/1 |', ...PAD];
    const line = /# ok .*$/.exec(notes(...tune)[0].fix)?.[0].replace('<reason>', 'leans into E') ?? '';
    expect(notes(line, ...tune)).toEqual([]);
  });
});

describe('partProblems', () => {
  const parts = (...lines: string[]) => {
    const result = analyzeSong(song(...lines));
    if (!result.song) throw new Error(result.errors.join());
    return partProblems(result.song).map(({ what }) => what);
  };
  it('names a lead that never rests and never swells', () => {
    expect(parts('track tune role=lead', '| C4/4 D4/4 E4/4 G4/4 | C4/2 D4/2 | E4/2 G4/2 | C4/1 |')).toEqual([
      'tune, the lead, plays in every bar', 'tune, the lead, plays every note at velocity 100',
    ]);
  });
  it('lets a supporting part do both', () => {
    expect(parts('track low role=bass', '| C2/4 D2/4 E2/4 G2/4 | % | % | % |')).toEqual([]);
  });
});

it('barsText joins runs of bars', () => {
  expect([barsText([4]), barsText([3, 1, 2]), barsText([1, 2, 21, 9])]).toEqual(['bar 4', 'bars 1-3', 'bars 1-2, 9, 21']);
});
