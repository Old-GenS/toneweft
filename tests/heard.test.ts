// A finished song, broken on purpose: each of these once passed `toneweft check` with "Nothing to fix".
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSong } from '../src/music/song';
import { faintProblems, silenceProblems } from '../tools/check/heard';

const good = readFileSync(resolve(import.meta.dirname, '../library/pieces/candles-for-no-one.song'), 'utf8');
/** The song with every part resting in some bars. */
function silent(from: number, to: number): string {
  let bar = 0;
  return good.split('\n').map((line) => {
    if (line.startsWith('track ')) bar = 0;
    if (!line.startsWith('|')) return line;
    const bars = line.trim().replace(/^\||\|$/g, '').split('|').map((text) => {
      bar += 1;
      return bar >= from && bar <= to ? ' R ' : text;
    });
    return `|${bars.join('|')}|`;
  }).join('\n');
}
function problems(text: string, explained?: () => boolean): string[] {
  const parsed = parseSong(text);
  if (!parsed.ok) throw new Error(parsed.errors.join('\n'));
  return silenceProblems(parsed.song, explained).map(({ what }) => what);
}

describe('a song a player cannot hear', () => {
  it('leaves the finished song alone', () => expect(problems(good)).toEqual([]));
  it('finds a silent start', () => expect(problems(silent(1, 4))).toEqual(['bars 1-4: the song starts with 11.4 s of silence']));
  it('finds a silent middle', () => expect(problems(silent(9, 12))).toEqual(['bars 9-12: nothing plays for 11.4 s']));
  it('finds a silent end', () => expect(problems(silent(17, 20))).toEqual(['bars 17-20: the song ends with 11.4 s of silence']));
  it('takes the song at its word when it explains a silence', () => expect(problems(silent(9, 12), () => true)).toEqual([]));

  it('does not count a boss layer, which a game may never turn on', () => {
    const boss = silent(1, 4).replace('track bell ', 'track drone role=chords layer=boss\n| {[E3 B3]/2. | }*20\ntrack bell ').replace('| {[E3 B3]/2. | }*20', `| ${Array(20).fill('[E3 B3]/2.').join(' | ')} |`);
    expect(problems(boss)).toHaveLength(1);
  });

  it('finds a song that is almost silent, and a start far under the rest', () => {
    expect(faintProblems({ mix: [-30, -31], whole: -29 })).toEqual([]);
    expect(faintProblems({ mix: [-60, -61], whole: -60 })[0].what).toContain('almost silent');
    expect(faintProblems({ mix: [-70, -68], whole: -29 })[0].what).toContain('quieter than the song');
  });
});
