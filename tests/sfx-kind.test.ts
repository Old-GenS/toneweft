import { describe, expect, it } from 'vitest';
import { kindErrors, layersAtOnce } from '../src/sfx/kind';
import { parseSfx } from '../src/sfx/parse';

const LIGHT = 'sfx hit\n  tone sine 160>80 dur=0.1 vol=0.1\n';
const HEAVY = `sfx cannon\n${'  tone sine 80>30 dur=1 vol=0.03\n'.repeat(18)}`;
const wrong = (text: string): string[] => {
  const parsed = parseSfx(text);
  return parsed.ok ? kindErrors(text, parsed.bank) : parsed.errors;
};

describe('the one choice a game makes about its sounds', () => {
  it('is light unless the file says otherwise, and then a heavy sound is refused by name', () => {
    expect(wrong(LIGHT)).toEqual([]);
    expect(wrong(LIGHT + HEAVY)).toEqual([expect.stringMatching(/^line 3: 'cannon' is heavy, with 18 layers at once, .*'sounds: heavy' at the top$/)]);
    expect(wrong(`sounds: light\n${LIGHT}${HEAVY}`)).toHaveLength(1);
  });

  it('is changed with one word, and a heavy game may still have light sounds', () => {
    expect(wrong(`# My shooter\nsounds: heavy\n${LIGHT}${HEAVY}`)).toEqual([]);
  });

  it.each(['sounds:', 'sounds: loud', 'sounds: heavy light', 'sounds: light\nsounds: heavy'])('refuses "%s"', (line) => {
    expect(wrong(`${line}\n${LIGHT}`)).toEqual(["say 'sounds: light' or 'sounds: heavy' once, at the top"]);
  });

  it('counts what sounds at once, so many short sounds in a row are light', () => {
    const snaps = `sfx sparks\n${Array.from({ length: 30 }, (_, i) => `  noise highpass 3000 dur=0.01 vol=0.1 at=${i / 20}\n`).join('')}`;
    const { bank } = parseSfx(snaps);
    expect(layersAtOnce(bank.sounds[0])).toBe(1);
    expect(wrong(snaps)).toEqual([]);
  });

  it('never keeps a game from playing: the sounds are all still in the bank', () => {
    expect(parseSfx(LIGHT + HEAVY).bank.sounds.map((sound) => sound.name)).toEqual(['hit', 'cannon']);
  });
});
