import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { misfits, soundsBefore } from '../tools/browser/sfx-fit.mjs';

const row = (name, ring, weight, fill, text = '') => ({ name, ring, weight, fill, text });
// EmberSwarm's own numbers, 2026-12-30: the sounds it had, and the realistic ones that ruined it.
const game = [row('explode', 0.1, -35, 0.1), row('boss', 0.4, -30, 0.32), row('hit', 0.06, -41, 0.05), row('kill', 0.1, -43, 0.05)];

describe('sounds that do not fit the game', () => {
  it('refuses the realistic replacements, though they were no louder', () => {
    const found = misfits(game, [row('explode', 0.27, -37, 0.2, 'new'), row('boss', 2.15, -25, 0.7, 'new'), ...game.slice(2)]);
    expect(found.map(({ name, why }) => [name, why.length > 0])).toEqual([['explode', true], ['boss', true]]);
    expect(found[0].why[0]).toBe('rings 2.7x as long (0.10 s to 0.27 s)');
  });

  it('passes the calmer sounds the game kept, and says nothing about the ones left alone', () => {
    expect(misfits(game, [...game.slice(0, 2), row('hit', 0.06, -46, 0.05, 'new'), row('kill', 0.07, -47, 0.05, 'new')]))
      .toEqual([{ name: 'hit', isNew: false, why: [], note: [] }, { name: 'kill', isNew: false, why: [], note: [] }]);
  });

  it('holds a new sound against the length the game is used to, as a note only', () => {
    const found = misfits(game, [...game, row('fire-whoosh', 0.7, -30, 0.5, 'new'), row('zap', 0.12, -40, 0.1, 'new')]);
    expect(found.map(({ name, isNew, why, note }) => [name, isNew, why.length, note.length])).toEqual([['fire-whoosh', true, 0, 1], ['zap', true, 0, 0]]);
  });

  it('refuses a measured sound in place of a written one, and lets a game of measured sounds use them', () => {
    const cannon = { ...row('explode', 0.1, -35, 0.1, 'new'), measured: true };
    expect(misfits(game, [cannon])[0].why).toEqual(['is measured, in place of a written sound']);
    expect(misfits(game, [{ ...cannon, name: 'gun' }])[0]).toMatchObject({ why: [], note: ['is measured, and all the sounds in this game are written'] });
    const real = game.map((one) => ({ ...one, measured: true }));
    expect(misfits(real, [cannon])[0].why).toEqual([]);
    expect(misfits(real, [{ ...cannon, name: 'gun' }])[0].note).toEqual([]);
  });

  it('has nothing to say about the first sounds of a new game', () => {
    expect(misfits([], [row('hit', 3, -10, 1, 'new')])).toEqual([{ name: 'hit', isNew: true, why: [], note: [] }]);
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
