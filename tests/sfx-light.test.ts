import { describe, expect, it } from 'vitest';
import { layersAtOnce, tooHeavy } from '../src/sfx/light';
import { parseSfx } from '../src/sfx/parse';

const sound = (count: number, at = (_: number): number => 0): string =>
  `sfx boom\n${Array.from({ length: count }, (_, i) => `  tone sine 80>30 dur=0.1 vol=0.03 at=${at(i)}\n`).join('')}`;

describe('sound effects are light', () => {
  it('allows ten layers at once and refuses eleven, by name', () => {
    expect(tooHeavy(parseSfx(sound(10)).bank)).toEqual([]);
    expect(tooHeavy(parseSfx(sound(11)).bank)).toEqual([expect.stringMatching(/^line 1: 'boom' has 11 layers at once, .* at most 10/)]);
  });

  it('counts what sounds at once, not a run of short ones', () => {
    const { bank } = parseSfx(sound(40, (i) => i / 10));
    expect(layersAtOnce(bank.sounds[0])).toBe(1);
    expect(tooHeavy(bank)).toEqual([]);
  });
});
