import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { flagsOf, differences, soundsBefore } from '../tools/browser/sfx-fit.mjs';

const row = (name, ring, weight, fill, text = '') => ({ name, ring, weight, fill, text });
// EmberSwarm's own numbers, 2026-12-30: the sounds it had, and the realistic ones that ruined it.
const game = [row('explode', 0.1, -35, 0.1), row('boss', 0.4, -30, 0.32), row('hit', 0.06, -41, 0.05), row('kill', 0.1, -43, 0.05)];

describe('how a changed sound differs', () => {
  it('says so in numbers, with no verdict', () => {
    const found = differences(game, [row('explode', 0.27, -37, 0.2, 'new'), row('boss', 2.15, -25, 0.7, 'new'), ...game.slice(2)]);
    expect(found.map(({ name }) => name)).toEqual(['explode', 'boss']);
    expect(found[0]).toEqual({ name: 'explode', isNew: false, note: ['rings 2.7x as long (0.10 s to 0.27 s)'] });
    expect(found[1].note).toHaveLength(3);
  });

  it('says nothing about the sounds left alone, or the first ones of a new game', () => {
    expect(differences(game, game)).toEqual([]);
    expect(differences([], [row('hit', 3, -10, 1, 'new')])).toEqual([{ name: 'hit', isNew: true, note: [] }]);
  });

  it('compares with the last commit unless told otherwise, and with nothing outside git', () => {
    const folder = mkdtempSync(join(tmpdir(), 'sfx-fit-'));
    try {
      const file = join(folder, 'sounds.sfx');
      writeFileSync(file, 'old');
      expect(soundsBefore(file)).toBeNull();
      const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: folder, stdio: 'ignore' });
      git('init');
      git('add', '.');
      git('commit', '-m', 'one');
      writeFileSync(file, 'new');
      expect(soundsBefore(file)).toBe('old');
      expect(soundsBefore(file, file)).toBe('new');
      expect(() => soundsBefore(file, 'nowhere')).toThrow(/no 'nowhere'/);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe('flagsOf', () => {
  it('flags a sound effect nobody can hear', () => {
    const fine = { peakDb: -15, spamPeakDb: -14, loudnessDb: -29 };
    expect(flagsOf(fine)).toEqual([]);
    expect(flagsOf({ ...fine, peakDb: -66, loudnessDb: -120 })).toEqual(['silent']);
  });
});
