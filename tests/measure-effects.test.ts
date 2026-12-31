import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { distance, effectLines, leadIn, measureEffect, play, RATE } from '../tools/measure/effect';
import { replaceLayers } from '../tools/measure/effects';
import { parseSfx } from '../src/sfx/parse';

/** A thump and a hiss that die away at different speeds, with a bell in it if asked. */
function bang(bell: boolean): Float32Array {
  let seed = 7;
  let low = 0;
  return Float32Array.from({ length: RATE * 0.6 }, (_, i) => {
    seed = (seed * 16807) % 2147483647;
    const noise = seed / 1073741824 - 1;
    low += (noise - low) * 0.02;
    const t = i / RATE;
    return 0.9 * low * Math.exp(-t * 9) + 0.08 * noise * Math.exp(-t * 30) + (bell ? 0.2 * Math.sin(2 * Math.PI * 1234 * t) * Math.exp(-t * 4) : 0);
  });
}

describe('measuring a sound effect', () => {
  it('makes a sound close to the recording, far closer than one with the wrong tail', () => {
    const recording = bang(false);
    const made = play(measureEffect(recording), recording.length);
    expect(distance(recording, made)).toBeLessThan(4);
    expect(distance(recording, recording.map((x, i) => x * Math.exp((-12 * i) / RATE)))).toBeGreaterThan(8);
  });

  it('hears a bell as a tone', () => {
    const { rings } = measureEffect(bang(true), { rings: 4 });
    expect(rings[0].hertz).toBeCloseTo(1234, -1);
  });

  it('finds how long before its strike a ringing clip starts', () => {
    const strike = bang(true);
    const late = new Float32Array(strike.length);
    late.set(strike.subarray(0, strike.length - RATE * 0.05), RATE * 0.05);
    expect(leadIn(strike, 4)).toBe(0);
    expect(leadIn(late, 4) / RATE).toBeGreaterThan(0.04);
    expect(leadIn(late, 4) / RATE).toBeLessThan(0.06);
  });

  it('writes lines the parser reads', () => {
    const lines = effectLines(measureEffect(bang(true), { rings: 4 }), -10);
    const parsed = parseSfx(['sfx bang', ...lines].join('\n'));
    expect(parsed.ok ? [] : parsed.errors).toEqual([]);
  });

  it('replaces the layers of one sound and keeps its vary, limit and neighbours', () => {
    const text = 'sfx a\n  tone sine 100 dur=1 vol=1\n  vary pitch=2\n  limit voices=1\n\nsfx b\n  tone sine 200 dur=1 vol=1\n';
    expect(replaceLayers(text, 'a', ['  band 57 0:-3 9:-9'])).toBe('sfx a\n  band 57 0:-3 9:-9\n  vary pitch=2\n  limit voices=1\n\nsfx b\n  tone sine 200 dur=1 vol=1\n');
  });
});

it('keeps the layers written by hand above the measured ones', () => {
  const text = 'sfx a\n  tone sine 100 dur=1 vol=1\n  # Measured from old\n  band 57 0:-3 9:-9\n  limit voices=1\n';
  expect(replaceLayers(text, 'a', ['  # Measured from new', '  band 80 0:-3 9:-9']))
    .toBe('sfx a\n  tone sine 100 dur=1 vol=1\n  # Measured from new\n  band 80 0:-3 9:-9\n  limit voices=1\n');
});

it('names the public-domain source of every measured sound', () => {
  for (const [path, count] of [['library/sounds/everyday.sfx', 29], ['library/sounds/scifi.sfx', 2], ['starter.sfx', 1]] as const) {
    const text = readFileSync(resolve(import.meta.dirname, '..', path), 'utf8');
    const measured = text.split(/^sfx /m).filter((block) => block.includes('  band ') || /dur=[\d.]+ vol=[\d.e-]+ attack=0\.001/.test(block));
    expect(measured).toHaveLength(count);
    for (const block of measured) expect(block).toMatch(/# Measured from .+: freesound\.org\/s\/\d+ by .+, CC0/);
  }
});
