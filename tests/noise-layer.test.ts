import { describe, expect, it } from 'vitest';
import {
  NOISE_BANDS_HZ,
  NOISE_BAND_Q,
  noiseBands,
  noiseLayerPeak,
  noiseLayerSamples,
  seededNoise,
  type NoiseLayer,
} from '../src/audio/noise-layer';
import { DEFAULT_PIANO, measuredAnchorAt, measuredSamples, packMeasuredModel, unpackMeasuredModel } from '../src/audio/measured';
import type { MeasuredAnchor, MeasuredModel } from '../src/audio/measured';

const RATE = 48000;
const LAYER: NoiseLayer = {
  levels: [0.002, 0.01, 0.03, 0.02, 0.01, 0.005, 0.002],
  attack: 0.003,
  decay: 0.08,
};

describe('noise layer', () => {
  it('normalises each band to a sine-equivalent amplitude (power 0.5 at level 1)', () => {
    for (let j = 0; j < NOISE_BANDS_HZ.length; j += 1) {
      const levels = NOISE_BANDS_HZ.map((_, k) => (k === j ? 1 : 0));
      const samples = noiseLayerSamples({ levels, attack: 0.0015, decay: 1e6 }, RATE, 3, RATE * 2);
      let power = 0;
      const from = Math.round(0.2 * RATE);
      for (let i = from; i < samples.length; i += 1) power += samples[i] * samples[i];
      power /= samples.length - from;
      const db = 10 * Math.log10(power / 0.5);
      expect(Math.abs(db)).toBeLessThan(1);
    }
  });

  it('skips bands above Nyquist and bands at level 0, and keeps the band centre', () => {
    const bands = noiseBands({ levels: [1, 0, 1, 1, 1, 1, 1], attack: 0.01, decay: 0.1 }, 8000);
    // 125, 250, 500, 1000, 2000 are under 0.45 * 8000; 4000 and 8000 are not.
    expect(bands.map((b) => b.hz)).toEqual([125, 500, 1000, 2000]);
    const quiet = noiseBands({ levels: [0, 0, 0, 0, 0, 0, 0], attack: 0.01, decay: 0.1 }, RATE);
    expect(quiet).toEqual([]);
  });

  it('makes deterministic samples that stop after attack + 1.2 x decay', () => {
    const a = noiseLayerSamples(LAYER, RATE, 60, RATE);
    const b = noiseLayerSamples(LAYER, RATE, 60, RATE);
    expect(a).toEqual(b);
    expect(a.length).toBe(Math.ceil((LAYER.attack + LAYER.decay * 1.2) * RATE));
    expect(noiseLayerSamples(LAYER, RATE, 60, 16).length).toBe(16);
  });

  it('seededNoise is the same generator as src/audio/noise', async () => {
    const shared = (await import('../src/audio/noise')).seededNoise(17);
    const own = seededNoise(17);
    for (let i = 0; i < 5; i += 1) expect(own()).toBe(shared());
  });

  it('noiseLayerPeak is the expected 3-sigma peak', () => {
    const sum = LAYER.levels.reduce((s, v) => s + v * v, 0);
    expect(noiseLayerPeak(LAYER)).toBeCloseTo(3 * Math.sqrt(0.5 * sum), 12);
    expect(noiseLayerPeak({ levels: [], attack: 0.0015, decay: 1 })).toBe(0);
  });

  it('packs and unpacks the noise layer, and interpolates it between anchors', () => {
    const base = measuredAnchorAt(DEFAULT_PIANO, 60, 80);
    const lo: MeasuredAnchor = { ...base, midi: 60, noise: LAYER };
    const hi: MeasuredAnchor = { ...base, midi: 62, noise: { levels: LAYER.levels.map((v) => v * 2), attack: 0.006, decay: 0.16 } };
    const model: MeasuredModel = { name: 't', source: 't', anchors: [lo, hi] };
    const round = unpackMeasuredModel(packMeasuredModel(model));
    expect(round.anchors[0].noise).toBeDefined();
    for (let j = 0; j < NOISE_BANDS_HZ.length; j += 1) {
      expect(round.anchors[0].noise!.levels[j]).toBeCloseTo(LAYER.levels[j], 4);
    }
    expect(round.anchors[0].noise!.attack).toBeCloseTo(LAYER.attack, 4);
    expect(round.anchors[0].noise!.decay).toBeCloseTo(LAYER.decay, 4);

    const mid = measuredAnchorAt(model, 61, 80).noise!;
    expect(mid.levels[0]).toBeCloseTo(LAYER.levels[0] * 1.5, 5);
    expect(mid.attack).toBeCloseTo(Math.sqrt(LAYER.attack * 0.006), 5);
    expect(mid.decay).toBeCloseTo(Math.sqrt(LAYER.decay * 0.16), 5);

    // One anchor without noise: the blend has none (the hammer knock is the fallback).
    const bare: MeasuredModel = { name: 't', source: 't', anchors: [lo, { ...base, midi: 62 }] };
    expect(measuredAnchorAt(bare, 61, 80).noise).toBeUndefined();
  });

  it('uses NOISE_BAND_Q apart from the coefficients', () => {
    expect(NOISE_BAND_Q).toBeCloseTo(Math.SQRT2, 12);
  });
});

// ---- Measuring the noise layer (tools/measure/analyze.ts) ----
// An 80 ms noise burst holds very little energy (its effective duration is ~6 ms), and the seven
// octave bands overlap (Q sqrt2), so a single note's per-band estimate has a large spread; the
// total energy and the decay are stable. The tests below hold the measurement to the accuracy a
// single note actually supports.

function modelNoiseModal(): MeasuredModel {
  const anchor: MeasuredAnchor = {
    midi: 60,
    velocity: 80,
    inharmonicity: 0,
    ratios: [1, 4, 10],
    cents: 0,
    partials: [
      { amp: 1, decay1: 1.5, decay2: 1.5, mix: 0 },
      { amp: 0.1, decay1: 1.2, decay2: 1.2, mix: 0 },
      { amp: 0.05, decay1: 1.0, decay2: 1.0, mix: 0 },
    ],
    beat: 0,
    hammer: { level: 0, hz: 2000, decay: 0.03 },
    noise: LAYER,
  };
  return { name: 'test', source: 'test', unison: false, anchors: [anchor] };
}

function energyDb(got: number[], want: number[]): number {
  const g = got.reduce((s, v) => s + v * v, 0);
  const w = want.reduce((s, v) => s + v * v, 0);
  return 10 * Math.log10(g / w);
}

describe('measureNoise', () => {
  it('recovers a noise-only note: decay, total energy and bands', async () => {
    const { measureNoise } = await import('../tools/measure/analyze');
    const layer: NoiseLayer = { levels: LAYER.levels, attack: 0.003, decay: 0.5 };
    const samples = noiseLayerSamples(layer, RATE, 60, RATE * 2);
    const got = measureNoise(samples, RATE, 0, [], 1);
    expect(got).not.toBeNull();
    expect(Math.abs(got!.decay / 0.5 - 1)).toBeLessThan(0.2);
    expect(Math.abs(energyDb(got!.levels, layer.levels))).toBeLessThan(3);
    got!.levels.forEach((v, j) => {
      expect(Math.abs(20 * Math.log10(v / layer.levels[j]))).toBeLessThan(8);
    });
  });

  it('measures the noise layer of a rendered modal note', async () => {
    const { analyzeNote } = await import('../tools/measure/analyze');
    const samples = measuredSamples(RATE, 60, 80, modelNoiseModal(), 2);
    const { anchor } = analyzeNote(samples, RATE, 60, 80, 'modal');
    expect(anchor.noise).toBeDefined();
    expect(Math.abs(anchor.noise!.decay / 0.08 - 1)).toBeLessThan(0.6);
    expect(Math.abs(energyDb(anchor.noise!.levels, LAYER.levels))).toBeLessThan(3);
    LAYER.levels.forEach((want, j) => {
      if (want < 0.01 - 1e-9) return; // only bands at or above -40 dB of the loudest partial
      expect(Math.abs(20 * Math.log10(anchor.noise!.levels[j] / want))).toBeLessThan(10);
    });
  });

  it('measures the noise layer of a rendered piano note', async () => {
    const { analyzeNote } = await import('../tools/measure/analyze');
    const base = measuredAnchorAt(DEFAULT_PIANO, 48, 80);
    // A measured piano model stores at most 32 partials (the analyzer's MAX_PARTIALS).
    const partials = base.partials.slice(0, 32);
    const model: MeasuredModel = { name: 'p', source: 'p', anchors: [{ ...base, midi: 48, velocity: 80, partials, noise: LAYER }] };
    const samples = measuredSamples(RATE, 48, 80, model, 2);
    const { anchor } = analyzeNote(samples, RATE, 48, 80, 'piano');
    expect(anchor.noise).toBeDefined();
    expect(Math.abs(anchor.noise!.decay / 0.08 - 1)).toBeLessThan(0.3);
    // The piano residual (many partials, fast high-partial decays) carries a little more
    // subtraction error than the sparse modal case.
    expect(Math.abs(energyDb(anchor.noise!.levels, LAYER.levels))).toBeLessThan(4);
  });

  it('returns no noise layer when the note has none', async () => {
    const { analyzeNote } = await import('../tools/measure/analyze');
    const model = modelNoiseModal();
    delete model.anchors[0].noise;
    const samples = measuredSamples(RATE, 60, 80, model, 2);
    const { anchor } = analyzeNote(samples, RATE, 60, 80, 'modal');
    expect(anchor.noise).toBeUndefined();
  });
});
