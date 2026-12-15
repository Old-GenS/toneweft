// Measured noise layer: the hammer thump, mallet tap or pluck noise of a measured note, as
// octave-band levels plus a short attack and a decay. Shared by the analyzer, the rendered note,
// the AudioWorklet and the oscillator fallback.

/** Octave-band centre frequencies, in Hz. */
export const NOISE_BANDS_HZ = [125, 250, 500, 1000, 2000, 4000, 8000] as const;

/** Q of each octave band's band-pass filter (one octave wide). */
export const NOISE_BAND_Q = Math.SQRT2;

/** One note's noise layer: a level per band, the time to peak, and the fall to -60 dB. */
export interface NoiseLayer {
  /** Linear level per band in NOISE_BANDS_HZ: sine-equivalent amplitude relative to the loudest
   *  partial's starting amplitude. */
  levels: number[];
  /** Seconds from the strike to the noise's peak (at least 0.0015). */
  attack: number;
  /** Seconds to fall 60 dB after the peak. */
  decay: number;
}

/** One band-pass biquad, normalised by a0, with its output gain. */
export interface NoiseBand {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
  gain: number;
}

/** Fixed seed, so the hammer noise is the same every time; the same generator as noise.ts. */
export function seededNoise(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/** One RBJ band-pass biquad (constant 0 dB peak gain) for band j, or null when skipped. */
function bandAt(j: number, layer: NoiseLayer, sampleRate: number): NoiseBand | null {
  const fc = NOISE_BANDS_HZ[j];
  const level = layer.levels[j] ?? 0;
  if (level <= 0 || fc >= 0.45 * sampleRate) return null;
  const w0 = (2 * Math.PI * fc) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * NOISE_BAND_Q);
  const a0 = 1 + alpha;
  // Uniform white noise in [-1, 1] has power 1/3. The band's equivalent noise bandwidth is
  // pi/2 * fc/Q Hz; power out = (1/3) * ENBW / (sampleRate/2). Norm to sine amplitude 1 (power 0.5).
  const enbw = (Math.PI / 2) * (fc / NOISE_BAND_Q);
  const powerOut = (1 / 3) * (enbw / (sampleRate / 2));
  const norm = Math.sqrt(0.5 / powerOut);
  return {
    b0: alpha / a0,
    b1: 0,
    b2: -alpha / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
    gain: level * norm,
  };
}

/** One RBJ band-pass biquad (constant 0 dB peak gain) per audible, non-zero band. */
export function noiseBands(layer: NoiseLayer, sampleRate: number): NoiseBand[] {
  const bands: NoiseBand[] = [];
  for (let j = 0; j < NOISE_BANDS_HZ.length; j += 1) {
    const band = bandAt(j, layer, sampleRate);
    if (band) bands.push(band);
  }
  return bands;
}

/** Deterministic noise-layer samples: seeded white noise though each band, with the attack/decay. */
export function noiseLayerSamples(
  layer: NoiseLayer,
  sampleRate: number,
  seed: number,
  length: number,
): Float32Array {
  const active: { band: NoiseBand; random: () => number; x1: number; x2: number; y1: number; y2: number }[] = [];
  for (let j = 0; j < NOISE_BANDS_HZ.length; j += 1) {
    const band = bandAt(j, layer, sampleRate);
    if (band) active.push({ band, random: seededNoise(seed + j), x1: 0, x2: 0, y1: 0, y2: 0 });
  }
  const count = Math.min(length, Math.ceil((layer.attack + layer.decay * 1.2) * sampleRate));
  const out = new Float32Array(Math.max(0, count));
  if (count <= 0 || active.length === 0) return out;
  const attack = Math.max(0.0015, layer.attack);
  const decay = Math.max(0.001, layer.decay);
  for (let i = 0; i < count; i += 1) {
    const t = i / sampleRate;
    const env = t < attack ? t / attack : 10 ** ((-3 * (t - attack)) / decay);
    let sum = 0;
    for (const b of active) {
      const band = b.band;
      const x = b.random() * 2 - 1;
      const y = band.b0 * x + band.b1 * b.x1 + band.b2 * b.x2 - band.a1 * b.y1 - band.a2 * b.y2;
      b.x2 = b.x1;
      b.x1 = x;
      b.y2 = b.y1;
      b.y1 = y;
      sum += y * band.gain;
    }
    out[i] = sum * env;
  }
  return out;
}

/** Expected peak of a noise layer, used for level scaling: 3 × sqrt(0.5 × Σ levels²). */
export function noiseLayerPeak(layer: NoiseLayer): number {
  let sum = 0;
  for (const level of layer.levels) sum += level * level;
  return 3 * Math.sqrt(0.5 * sum);
}
