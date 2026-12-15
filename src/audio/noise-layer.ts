// Measured noise layer: the hammer thump, mallet tap or pluck noise of a measured note, as
// octave-band levels each with its own attack and decay (a mallet tap dies fast in the high bands
// while a low thump rings longer). Shared by the analyzer, the rendered note, the AudioWorklet and
// the oscillator fallback.

/** Octave-band centre frequencies, in Hz. */
export const NOISE_BANDS_HZ = [125, 250, 500, 1000, 2000, 4000, 8000] as const;

/** Q of each octave band's band-pass filter (one octave wide). */
export const NOISE_BAND_Q = Math.SQRT2;

/** Shortest attack a band can have: a struck noise starting at full level would click. */
export const NOISE_MIN_ATTACK = 0.0015;
/** Shortest decay a band can have (seconds to -60 dB); keeps the band's length finite. */
export const NOISE_MIN_DECAY = 0.001;
/** Longest decay stored for a band. */
export const NOISE_MAX_DECAY = 1;

/** One octave band of a note's noise layer. */
export interface NoiseBandLayer {
  /** Sine-equivalent amplitude relative to the loudest partial's starting amplitude. */
  level: number;
  /** Seconds from the strike to this band's peak (at least NOISE_MIN_ATTACK). */
  attack: number;
  /** Seconds to fall 60 dB after its peak. */
  decay: number;
}

/** One note's noise layer: one entry per NOISE_BANDS_HZ band. */
export interface NoiseLayer {
  bands: NoiseBandLayer[];
}

/** One band-pass biquad, normalised by a0, with its output gain and envelope. */
export interface NoiseBand {
  /** Index in NOISE_BANDS_HZ (its seeded stream is seed + index). */
  index: number;
  /** Band centre, in Hz. */
  hz: number;
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
  gain: number;
  /** Seconds from the strike to the band's peak. */
  attack: number;
  /** Seconds to fall 60 dB after the peak. */
  decay: number;
}

/** Fixed seed, so the hammer noise is the same every time; the same generator as noise.ts. */
export function seededNoise(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/** Noise power gain of a biquad: Σ h[n]², the power a unit-variance white input puts through it. */
function noiseGain(b0: number, b1: number, b2: number, a1: number, a2: number): number {
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  let sum = 0;
  for (let n = 0; n < 20000; n += 1) {
    const x = n === 0 ? 1 : 0;
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    sum += y * y;
    if (n > 20 && Math.abs(y) < 1e-12) break;
  }
  return sum;
}

/** Cached level-1 normalisation per sample rate and band. */
const normCache = new Map<string, number>();

/** One RBJ band-pass biquad (constant 0 dB peak gain) for band j, or null when skipped. */
function bandAt(j: number, layer: NoiseLayer, sampleRate: number): NoiseBand | null {
  const fc = NOISE_BANDS_HZ[j];
  const spec = layer.bands?.[j];
  const level = spec?.level ?? 0;
  if (!spec || level <= 0 || fc >= 0.45 * sampleRate) return null;
  const attack = Math.max(NOISE_MIN_ATTACK, spec.attack);
  const decay = Math.min(1e6, Math.max(NOISE_MIN_DECAY, spec.decay));
  const w0 = (2 * Math.PI * fc) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * NOISE_BAND_Q);
  const a0 = 1 + alpha;
  const b0 = alpha / a0;
  const b2 = -alpha / a0;
  const a1 = (-2 * cos) / a0;
  const a2 = (1 - alpha) / a0;
  // Uniform white noise in [-1, 1] has variance 1/3. Norm to sine amplitude 1 (power 0.5) using the
  // filter's exact noise gain (the closed-form ENBW ignores the bilinear warp of the high bands).
  let norm = normCache.get(`${sampleRate}:${j}`);
  if (norm === undefined) {
    norm = Math.sqrt(0.5 / (noiseGain(b0, 0, b2, a1, a2) / 3));
    normCache.set(`${sampleRate}:${j}`, norm);
  }
  return {
    index: j,
    hz: fc,
    b0,
    b1: 0,
    b2,
    a1,
    a2,
    gain: level * norm,
    attack,
    decay,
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

/** Seconds a noise layer lasts: the longest band's attack + 1.2 x decay (0 when silent). */
export function noiseLayerSeconds(layer: NoiseLayer): number {
  let longest = 0;
  for (const spec of layer.bands ?? []) {
    if (!(spec.level > 0)) continue;
    const attack = Math.max(NOISE_MIN_ATTACK, spec.attack);
    const decay = Math.min(1e6, Math.max(NOISE_MIN_DECAY, spec.decay));
    longest = Math.max(longest, attack + decay * 1.2);
  }
  return longest;
}

/** A band's discrete envelope step: the attack ramp and the per-sample decay factor. */
interface BandState {
  band: NoiseBand;
  random: () => number;
  x1: number;
  x2: number;
  y1: number;
  y2: number;
  attackSamples: number;
  env: number;
  k: number;
  left: number;
}

/**
 * Deterministic noise-layer samples: seeded white noise through each band's filter, with that
 * band's own attack and decay. The worklet and the offline render use the same discrete envelope
 * (a ramp of attackSamples, then a multiplicative fall of k per sample), so they match sample for
 * sample.
 */
export function noiseLayerSamples(
  layer: NoiseLayer,
  sampleRate: number,
  seed: number,
  length: number,
): Float32Array {
  const active: BandState[] = [];
  let longest = 0;
  for (let j = 0; j < NOISE_BANDS_HZ.length; j += 1) {
    const band = bandAt(j, layer, sampleRate);
    if (!band) continue;
    const attackSamples = Math.max(1, Math.round(band.attack * sampleRate));
    const k = Math.exp(-Math.log(1000) / (band.decay * sampleRate));
    const left = Math.ceil((band.attack + band.decay * 1.2) * sampleRate);
    if (left <= 0) continue;
    longest = Math.max(longest, left);
    active.push({ band, random: seededNoise(seed + j), x1: 0, x2: 0, y1: 0, y2: 0, attackSamples, env: 1, k, left });
  }
  const count = Math.max(0, Math.min(length, longest));
  const out = new Float32Array(count);
  if (count <= 0 || active.length === 0) return out;
  for (let i = 0; i < count; i += 1) {
    let sum = 0;
    for (const b of active) {
      if (i >= b.left) continue;
      const band = b.band;
      const x = b.random() * 2 - 1;
      const y = band.b0 * x + band.b1 * b.x1 + band.b2 * b.x2 - band.a1 * b.y1 - band.a2 * b.y2;
      b.x2 = b.x1;
      b.x1 = x;
      b.y2 = b.y1;
      b.y1 = y;
      let env: number;
      if (i < b.attackSamples) env = i / b.attackSamples;
      else {
        env = b.env;
        b.env *= b.k;
      }
      sum += y * band.gain * env;
    }
    out[i] = sum;
  }
  return out;
}

/** Expected peak of a noise layer, used for level scaling: 3 × sqrt(0.5 × Σ levels²). */
export function noiseLayerPeak(layer: NoiseLayer): number {
  let sum = 0;
  for (const band of layer.bands ?? []) sum += band.level * band.level;
  return 3 * Math.sqrt(0.5 * sum);
}
