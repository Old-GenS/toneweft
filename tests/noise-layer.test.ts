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
import { DEFAULT_PIANO, measuredAnchorAt, packMeasuredModel, unpackMeasuredModel } from '../src/audio/measured';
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
