// Whether a changed sound still fits the game it is in. EmberSwarm's short, soft sounds were once replaced by
// realistic ones that were no louder, so every other check passed them; they rang 2 to 5 times as long, and a
// fight full of them was unbearable. So a sound is held against the one it replaces.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';

/** The file as it was: another file, or a git commit's version (the last commit unless one is named). Null without one. */
export function soundsBefore(path, against) {
  if (against && existsSync(against)) return readFileSync(against, 'utf8');
  try {
    return execFileSync('git', ['show', `${against ?? 'HEAD'}:./${basename(path)}`], {
      cwd: dirname(path), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 26,
    });
  } catch {
    if (against) throw new Error(`no '${against}': --against takes a .sfx file or a git commit that has this file`);
    return null;
  }
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/**
 * What is out of place in each new or changed sound: `why` it is refused, or a `note` about a new one. `ring` is the seconds until it has fallen 20 dB, `weight` its
 * energy in dB as heard, and `fill` the share of a busy fight in which it is still sounding.
 */
export function misfits(before, after) {
  const old = new Map(before.map((row) => [row.name, row]));
  const usual = before.length > 0 ? median(before.map((row) => row.ring)) : 0;
  return after.flatMap((row) => {
    const was = old.get(row.name);
    if (was && was.text === row.text) return [];
    // Nothing to hold a new sound against but the game's style, and a victory tune is meant to be long: only a note.
    if (!was) {
      const note = usual > 0 && row.ring > 3 * usual ? [`rings ${(row.ring / usual).toFixed(1)}x as long as this game's usual sound`] : [];
      return [{ name: row.name, isNew: true, why: [], note }];
    }
    const why = [];
    if (row.ring > 1.7 * was.ring && row.ring - was.ring > 0.04) why.push(`rings ${(row.ring / was.ring).toFixed(1)}x as long (${was.ring.toFixed(2)} s to ${row.ring.toFixed(2)} s)`);
    if (row.weight - was.weight >= 3.5) why.push(`${(row.weight - was.weight).toFixed(0)} dB heavier`);
    if (row.fill >= 0.5 && row.fill - was.fill >= 0.2) why.push(`fills ${Math.round(100 * row.fill)}% of a busy fight, was ${Math.round(100 * was.fill)}%`);
    return [{ name: row.name, isNew: false, why, note: [] }];
  });
}

/** What is wrong with a sound by itself. The quietest sound of the games and the starter file is at -38 dBFS. */
export function flagsOf({ peakDb, spamPeakDb, length, loudnessDb }) {
  return [
    peakDb > -1 ? 'clip' : '',
    spamPeakDb > -1 ? 'spam-clip' : '',
    length > 3 ? 'long' : '',
    loudnessDb < -50 ? 'silent' : '',
  ].filter(Boolean);
}
