/// <reference types="node" />
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSong } from '../src/music/song';
import { songLoad } from '../tools/analysis/report';

const root = resolve(import.meta.dirname, '..');
const fixtureDir = join(root, 'tools/bench/fixtures');

describe('playback benchmark fixtures', () => {
  const expected: Record<string, { tracks: number; measured: number }> = {
    rest: { tracks: 1, measured: 0 },
    'guitar-1': { tracks: 1, measured: 1 },
    'guitar-5': { tracks: 5, measured: 5 },
    'piano-1': { tracks: 1, measured: 1 },
    'piano-5': { tracks: 5, measured: 5 },
    'carol-5': { tracks: 5, measured: 5 },
    'synth-5': { tracks: 5, measured: 0 },
  };

  it('has the expected fixture files and every one parses with the expected measured load', () => {
    const files = readdirSync(fixtureDir).filter((file) => file.endsWith('.song')).sort();
    expect(files).toEqual(Object.keys(expected).map((name) => `${name}.song`).sort());
    for (const [name, want] of Object.entries(expected)) {
      const parsed = parseSong(readFileSync(join(fixtureDir, `${name}.song`), 'utf8'));
      expect(parsed.ok, name).toBe(true);
      if (!parsed.ok) continue;
      expect(parsed.song.tracks, name).toHaveLength(want.tracks);
      const load = songLoad(parsed.song);
      expect(load.measuredTracks, name).toBe(want.measured);
      if (want.measured > 0) {
        expect(load.mean, name).toBeGreaterThan(0);
        expect(load.peak, name).toBeGreaterThan(0);
      }
    }
  });

  it('records a baseline with synth-5 ratios for every fixture', () => {
    const baseline = JSON.parse(readFileSync(join(root, 'tools/bench/baseline.json'), 'utf8')) as {
      version: number;
      fixtures: Record<string, { medianMs: number; ratioToSynth: number | null }>;
    };
    expect(baseline.version).toBe(1);
    expect(Object.keys(baseline.fixtures).sort()).toEqual(
      Object.keys(expected).map((name) => name).sort(),
    );
    for (const name of Object.keys(expected)) {
      expect(baseline.fixtures[name].medianMs, name).toBeGreaterThan(0);
      if (name === 'synth-5') expect(baseline.fixtures[name].ratioToSynth).toBeNull();
      else expect(baseline.fixtures[name].ratioToSynth, name).toBeGreaterThan(0);
    }
  });
});
