import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSfx } from '../src/sfx/parse';
import { soundGroups, soundPicture } from '../site/sounds';

const read = (path: string): string => readFileSync(resolve(import.meta.dirname, '..', path), 'utf8');

describe('the listening page', () => {
  it.each(['starter.sfx', 'library/sounds/measured.sfx', 'library/sounds/scifi.sfx'])('shows every sound of %s once, under a heading, with a picture', (path) => {
    const parsed = parseSfx(read(path));
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    const { sounds } = parsed.bank;
    expect(soundGroups(read(path)).flatMap((group) => group.names)).toEqual(sounds.map((sound) => sound.name));
    for (const sound of sounds) {
      const picture = soundPicture(sound);
      expect(picture.match(/<path/g)).toHaveLength(sound.layers.length);
      expect(picture).not.toMatch(/NaN|Infinity/);
    }
  });
});
