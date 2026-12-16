import { describe, expect, it } from 'vitest';
import {
  NOISE_BANDS_HZ,
  NOISE_BAND_Q,
  NOISE_MIN_ATTACK,
  noiseBands,
  noiseLayerPeak,
  noiseLayerSamples,
  seededNoise,
  type NoiseLayer,
} from '../src/audio/noise-layer';
import { DEFAULT_PIANO, measuredAnchorAt, measuredSamples, packMeasuredModel, unpackMeasuredModel } from '../src/audio/measured';
import type { MeasuredAnchor, MeasuredModel } from '../src/audio/measured';

const RATE = 48000;
const LEVELS = [0.002, 0.01, 0.03, 0.02, 0.01, 0.005, 0.002];

function layerOf(levels: number[], attack: number, decay: number): NoiseLayer {
  return { bands: NOISE_BANDS_HZ.map((_, j) => ({ level: levels[j] ?? 0, attack, decay })) };
}

const LAYER = layerOf(LEVELS, 0.003, 0.08);

function levelsOf(layer: NoiseLayer): number[] {
  return layer.bands.map((b) => b.level);
}

/** Median of the band decays (a band's own decay is noisy on a short burst). */
function meanDecay(layer: NoiseLayer): number {
  const ds = layer.bands.map((b) => b.decay).sort((a, b) => a - b);
  return ds.length % 2 ? ds[(ds.length - 1) / 2] : (ds[ds.length / 2 - 1] + ds[ds.length / 2]) / 2;
}

describe('noise layer', () => {
  it('normalises each band to a sine-equivalent amplitude (power 0.5 at level 1)', () => {
    for (let j = 0; j < NOISE_BANDS_HZ.length; j += 1) {
      const levels = NOISE_BANDS_HZ.map((_, k) => (k === j ? 1 : 0));
      const samples = noiseLayerSamples(layerOf(levels, 0.0015, 1e6), RATE, 3, RATE * 2);
      let power = 0;
      const from = Math.round(0.2 * RATE);
      for (let i = from; i < samples.length; i += 1) power += samples[i] * samples[i];
      power /= samples.length - from;
      const db = 10 * Math.log10(power / 0.5);
      expect(Math.abs(db)).toBeLessThan(1);
    }
  });

  it('skips bands above Nyquist and bands at level 0, and keeps the band centre and envelope', () => {
    const bands = noiseBands(layerOf([1, 0, 1, 1, 1, 1, 1], 0.01, 0.1), 8000);
    // 125, 250, 500, 1000, 2000 are under 0.45 * 8000; 4000 and 8000 are not.
    expect(bands.map((b) => b.hz)).toEqual([125, 500, 1000, 2000]);
    expect(bands[0].attack).toBe(0.01);
    expect(bands[0].decay).toBe(0.1);
    const quiet = noiseBands(layerOf([0, 0, 0, 0, 0, 0, 0], 0.01, 0.1), RATE);
    expect(quiet).toEqual([]);
  });

  it('gives every band its own envelope and length', () => {
    const bands = NOISE_BANDS_HZ.map(() => ({ level: 0, attack: 0.002, decay: 0.05 }));
    // Only the 500 Hz band (index 2) rings long; the 8000 Hz band (index 6) is a short tap.
    bands[2] = { level: 1, attack: 0.002, decay: 0.3 };
    bands[6] = { level: 1, attack: 0.002, decay: 0.02 };
    const layer: NoiseLayer = { bands };
    const samples = noiseLayerSamples(layer, RATE, 7, RATE);
    expect(samples.length).toBe(Math.ceil((0.002 + 0.3 * 1.2) * RATE));
    // At 0.2 s the 8 kHz band has long ended, so almost all the remaining power is at 500 Hz.
    const powerInBand = (bandIndex: number, from: number, to: number): number => {
      const fc = NOISE_BANDS_HZ[bandIndex];
      const w0 = (2 * Math.PI * fc) / RATE;
      const alpha = Math.sin(w0) / (2 * NOISE_BAND_Q);
      const a0 = 1 + alpha;
      const b0 = alpha / a0;
      const b2 = -alpha / a0;
      const a1 = (-2 * Math.cos(w0)) / a0;
      const a2 = (1 - alpha) / a0;
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      let sum = 0;
      for (let i = 0; i < to; i += 1) {
        const y = b0 * samples[i] + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1; x1 = samples[i];
        y2 = y1; y1 = y;
        if (i >= from) sum += y * y;
      }
      return sum;
    };
    const from = Math.round(0.2 * RATE);
    const to = Math.round(0.22 * RATE);
    expect(powerInBand(2, from, to)).toBeGreaterThan(powerInBand(6, from, to) * 10);
    // In the first 5 ms both bands are alive.
    expect(powerInBand(6, 0, Math.round(0.005 * RATE))).toBeGreaterThan(0);
  });

  it('makes deterministic samples that stop after each band\'s attack + 1.2 x decay', () => {
    const a = noiseLayerSamples(LAYER, RATE, 60, RATE);
    const b = noiseLayerSamples(LAYER, RATE, 60, RATE);
    expect(a).toEqual(b);
    expect(a.length).toBe(Math.ceil((0.003 + 0.08 * 1.2) * RATE));
    expect(noiseLayerSamples(LAYER, RATE, 60, 16).length).toBe(16);
  });

  it('seededNoise is the same generator as src/audio/noise', async () => {
    const shared = (await import('../src/audio/noise')).seededNoise(17);
    const own = seededNoise(17);
    for (let i = 0; i < 5; i += 1) expect(own()).toBe(shared());
  });

  it('noiseLayerPeak is the expected 3-sigma peak', () => {
    const sum = LEVELS.reduce((s, v) => s + v * v, 0);
    expect(noiseLayerPeak(LAYER)).toBeCloseTo(3 * Math.sqrt(0.5 * sum), 12);
    expect(noiseLayerPeak({ bands: [] })).toBe(0);
  });

  it('packs and unpacks the noise layer, and interpolates it between anchors', () => {
    const base = measuredAnchorAt(DEFAULT_PIANO, 60, 80);
    const lo: MeasuredAnchor = { ...base, midi: 60, noise: LAYER };
    const hi: MeasuredAnchor = {
      ...base,
      midi: 62,
      noise: layerOf(LEVELS.map((v) => v * 2), 0.006, 0.16),
    };
    const model: MeasuredModel = { name: 't', source: 't', anchors: [lo, hi] };
    const packed = packMeasuredModel(model);
    expect(packed.anchors[0].noise).toHaveLength(21);
    const round = unpackMeasuredModel(packed);
    expect(round.anchors[0].noise).toBeDefined();
    for (let j = 0; j < NOISE_BANDS_HZ.length; j += 1) {
      expect(round.anchors[0].noise!.bands[j].level).toBeCloseTo(LEVELS[j], 4);
      expect(round.anchors[0].noise!.bands[j].attack).toBeCloseTo(0.003, 4);
      expect(round.anchors[0].noise!.bands[j].decay).toBeCloseTo(0.08, 4);
    }

    const mid = measuredAnchorAt(model, 61, 80).noise!;
    expect(mid.bands[0].level).toBeCloseTo(LEVELS[0] * 1.5, 5);
    expect(mid.bands[0].attack).toBeCloseTo(Math.sqrt(0.003 * 0.006), 5);
    expect(mid.bands[0].decay).toBeCloseTo(Math.sqrt(0.08 * 0.16), 5);

    // An old 9-number packed layer ([attack, decay, ...levels]) still reads as shared attack/decay.
    const old = { ...packed, anchors: packed.anchors.map((a) => ({ ...a, noise: [0.004, 0.1, ...LEVELS] })) };
    const legacy = unpackMeasuredModel(old);
    expect(legacy.anchors[0].noise!.bands[1].level).toBeCloseTo(LEVELS[1], 5);
    expect(legacy.anchors[0].noise!.bands[1].attack).toBe(0.004);
    expect(legacy.anchors[0].noise!.bands[1].decay).toBe(0.1);

    // One anchor without noise: the blend has none (the hammer knock is the fallback).
    const bare: MeasuredModel = { name: 't', source: 't', anchors: [lo, { ...base, midi: 62 }] };
    expect(measuredAnchorAt(bare, 61, 80).noise).toBeUndefined();
  });

  it('uses NOISE_BAND_Q apart from the coefficients', () => {
    expect(NOISE_BAND_Q).toBeCloseTo(Math.SQRT2, 12);
    expect(NOISE_MIN_ATTACK).toBe(0.0015);
  });
});

// ---- Measuring the noise layer (tools/measure/analyze.ts) ----
// A short noise burst holds very little energy, and the seven octave bands overlap (Q sqrt2), so a
// single note's per-band estimate has a large spread; the total energy and the decay are stable.
// The tests below hold the measurement to the accuracy a single note actually supports.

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
    const layer = layerOf(LEVELS, 0.003, 0.5);
    const samples = noiseLayerSamples(layer, RATE, 60, RATE * 2);
    const got = measureNoise(samples, RATE, 0, [], 1);
    expect(got).not.toBeNull();
    expect(Math.abs(meanDecay(got!) / 0.5 - 1)).toBeLessThan(0.25);
    expect(Math.abs(energyDb(levelsOf(got!), LEVELS))).toBeLessThan(4);
    // Quiet bands clipped by the overlapping-band solve are the documented single-burst limit.
    levelsOf(got!).forEach((v, j) => {
      expect(Math.abs(20 * Math.log10(v / LEVELS[j]))).toBeLessThan(15);
    });
  });

  it('measures the noise layer of a rendered modal note', async () => {
    const { analyzeNote } = await import('../tools/measure/analyze');
    const samples = measuredSamples(RATE, 60, 80, modelNoiseModal(), 2);
    const { anchor: off } = analyzeNote(samples, RATE, 60, 80, 'modal');
    expect(off.noise).toBeUndefined();
    const { anchor } = analyzeNote(samples, RATE, 60, 80, 'modal', true);
    expect(anchor.noise).toBeDefined();
    expect(Math.abs(meanDecay(anchor.noise!) / 0.08 - 1)).toBeLessThan(0.6);
    expect(Math.abs(energyDb(levelsOf(anchor.noise!), LEVELS))).toBeLessThan(4);
  });

  it('measures the noise layer of a rendered piano note', async () => {
    const { analyzeNote } = await import('../tools/measure/analyze');
    const base = measuredAnchorAt(DEFAULT_PIANO, 48, 80);
    // A measured piano model stores at most 32 partials (the analyzer's MAX_PARTIALS).
    const partials = base.partials.slice(0, 32);
    const model: MeasuredModel = { name: 'p', source: 'p', anchors: [{ ...base, midi: 48, velocity: 80, partials, noise: LAYER }] };
    const samples = measuredSamples(RATE, 48, 80, model, 2);
    const { anchor } = analyzeNote(samples, RATE, 48, 80, 'piano', true);
    expect(anchor.noise).toBeDefined();
    expect(Math.abs(meanDecay(anchor.noise!) / 0.08 - 1)).toBeLessThan(0.6);
    expect(Math.abs(energyDb(levelsOf(anchor.noise!), LEVELS))).toBeLessThan(5);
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
