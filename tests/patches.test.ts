import { describe, expect, it } from 'vitest';
import { DEFAULT_CLAP, DEFAULT_COWBELL, DEFAULT_TOMS, drums, env, isMeasured, kitClap, kitCowbell, kitToms, synth, VOWELS } from '../src/audio/patches';
import type { DrumKit } from '../src/audio/patches';
import { INSTRUMENTS } from '../src/audio/instruments';
import { patchLoad } from '../src/audio/load';

describe('vowel formants', () => {
  const vowels = Object.entries(VOWELS);

  it('has the four vowels', () => {
    expect(vowels.map(([name]) => name).sort()).toEqual(['ah', 'ee', 'oh', 'oo']);
  });

  it('has exactly three formants per vowel, ascending in frequency', () => {
    for (const [name, formants] of vowels) {
      expect(formants, name).toHaveLength(3);
      for (let index = 1; index < formants.length; index += 1) {
        expect(formants[index].hz, `${name} formant ${index}`).toBeGreaterThan(
          formants[index - 1].hz,
        );
      }
    }
  });

  it('keeps every q above zero and every gain in (0, 1]', () => {
    for (const [name, formants] of vowels) {
      for (const formant of formants) {
        expect(formant.q, `${name} formant q`).toBeGreaterThan(0);
        expect(formant.gain, `${name} formant gain`).toBeGreaterThan(0);
        expect(formant.gain, `${name} formant gain`).toBeLessThanOrEqual(1);
      }
    }
  });

  it('gives the first formant of each vowel a gain of 1', () => {
    for (const [name, formants] of vowels) expect(formants[0].gain, name).toBe(1);
  });
});

// A kit with only the required fields, for the optional-settings tests.
function testKit(extra: Partial<Pick<DrumKit, 'toms' | 'clap' | 'cowbell'>> = {}): DrumKit {
  return drums({
    name: 'Test kit',
    kick: { wave: 'sine', hz: 55, sweep: 2, sweepTime: 0.05, decay: 0.3, click: 0 },
    snare: { noise: 'white', filter: 'bandpass', hz: 1500, toneHz: 0, decay: 0.15 },
    hat: { noise: 'white', hz: 6000, decay: 0.04 },
    crashDecay: 1,
    gain: 1,
    ...extra,
  });
}

describe('chorus', () => {
  it('is off unless a patch opts in, and keeps explicit settings', () => {
    const plain = synth({
      name: 'Plain',
      oscs: [],
      env: env(0.01, 0.1, 0.8, 0.1),
      gain: 1,
    });
    expect(plain.chorus).toBeUndefined();

    const wide = synth({
      name: 'Wide',
      oscs: [],
      env: env(0.01, 0.1, 0.8, 0.1),
      gain: 1,
      chorus: { rate: 0.4, depth: 3, mix: 0.3 },
    });
    expect(wide.chorus).toEqual({ rate: 0.4, depth: 3, mix: 0.3 });
  });
});

describe('high-pass', () => {
  it('is off unless a patch opts in, and keeps explicit settings', () => {
    const plain = synth({
      name: 'Plain',
      oscs: [],
      env: env(0.01, 0.1, 0.8, 0.1),
      gain: 1,
    });
    expect(plain.highpass).toBeUndefined();

    const clear = synth({
      name: 'Clear',
      oscs: [],
      env: env(0.01, 0.1, 0.8, 0.1),
      gain: 1,
      highpass: { hz: 320, q: 0.7 },
    });
    expect(clear.highpass).toEqual({ hz: 320, q: 0.7 });
  });
});

describe('velocity-to-filter', () => {
  it('is off unless a patch opts in, and keeps an explicit depth', () => {
    const plain = synth({
      name: 'Plain',
      oscs: [],
      env: env(0.01, 0.1, 0.8, 0.1),
      gain: 1,
    });
    expect(plain.velFilter).toBeUndefined();

    const expressive = synth({
      name: 'Expressive',
      oscs: [],
      env: env(0.01, 0.1, 0.8, 0.1),
      gain: 1,
      velFilter: 0.6,
    });
    expect(expressive.velFilter).toBe(0.6);
  });
});

describe('drum kit defaults', () => {
  it('has the old toms as defaults', () => {
    expect(DEFAULT_TOMS).toEqual({
      hz: [90, 130, 180],
      sweep: 1.6,
      sweepTime: 0.06,
      decay: 0.35,
      wave: 'sine',
    });
  });

  it('gives a kit without toms the defaults', () => {
    expect(kitToms(testKit())).toEqual(DEFAULT_TOMS);
  });

  it('fills a missing tom wave with sine', () => {
    const kit = testKit({
      toms: { hz: [100, 140, 200], sweep: 1.4, sweepTime: 0.05, decay: 0.3 },
    });
    expect(kitToms(kit)).toEqual({
      hz: [100, 140, 200],
      sweep: 1.4,
      sweepTime: 0.05,
      decay: 0.3,
      wave: 'sine',
    });
  });

  it('gives a kit without clap the defaults', () => {
    expect(kitClap(testKit())).toEqual({ hz: 1100, q: 1.2, decay: 0.18 });
    expect(DEFAULT_CLAP).toEqual({ hz: 1100, q: 1.2, decay: 0.18 });
  });

  it('gives a kit without cowbell the 808 540/800 Hz defaults', () => {
    expect(DEFAULT_COWBELL).toEqual({ hz: [540, 800], decay: 0.22 });
    expect(kitCowbell(testKit())).toEqual({ hz: [540, 800], decay: 0.22 });
    expect(kitCowbell(testKit({ cowbell: { hz: [500, 750], decay: 0.3 } }))).toEqual({ hz: [500, 750], decay: 0.3 });
  });
});


describe('patch source and load', () => {
  const patches = Object.values(INSTRUMENTS);

  it('tags measured, synth and drum patches structurally', () => {
    expect(patches.filter(isMeasured)).toHaveLength(21);
    expect(patches.filter((p) => p.source === 'drums')).toHaveLength(9);
    expect(INSTRUMENTS['grand-piano'].source).toBe('measured');
    expect(INSTRUMENTS['saw-lead'].source).toBe('synth');
    expect(INSTRUMENTS['909-kit'].source).toBe('drums');
    expect(patches.every((p) => p.source === 'measured' || p.source === 'synth' || p.source === 'drums')).toBe(true);
  });

  it('patchLoad reports measured partials versus synth oscillators', () => {
    const piano = patchLoad(INSTRUMENTS['grand-piano'], 60, 90);
    expect(piano).toBeGreaterThanOrEqual(12);
    expect(piano).toBeLessThanOrEqual(36);
    const guitar = patchLoad(INSTRUMENTS['clean-guitar'], 60, 90);
    expect(guitar).toBeGreaterThan(0);
    expect(guitar).toBeLessThanOrEqual(36);
    const saw = patchLoad(INSTRUMENTS['saw-lead'], 60, 90);
    expect(saw).toBeGreaterThan(0);
    expect(saw).toBeLessThanOrEqual(5);
    expect(piano).toBeGreaterThan(saw);
  });

  it('counts drum sources per hit', () => {
    expect(patchLoad(INSTRUMENTS['909-kit'], 42, 100)).toBe(1);
    expect(patchLoad(INSTRUMENTS['909-kit'], 56, 100)).toBe(2);
    expect(patchLoad(INSTRUMENTS['909-kit'], 49, 100)).toBe(2);
  });
});
