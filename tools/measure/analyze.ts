// Measures one recorded note (piano, plucked string, bar or bell) into the numbers a MeasuredAnchor
// holds: tuning, string stiffness (inharmonicity) or measured mode ratios, each partial's starting
// level and two-stage decay, and the beating between unison strings. The hammer knock comes from
// the hand-set model. Dev-only; nothing here ships in the package.

import type { MeasuredAnchor, MeasuredPartial } from '../../src/audio/measured.ts';
import { DEFAULT_PIANO, partialHz, measuredAnchorAt, pianoStrings, stringShare } from '../../src/audio/measured.ts';
import { NOISE_BANDS_HZ, NOISE_MAX_DECAY, NOISE_MIN_ATTACK, NOISE_MIN_DECAY, noiseBands, noiseLayerSamples, type NoiseBandLayer, type NoiseLayer } from '../../src/audio/noise-layer.ts';
import { fft, fitLine, hann, median, nextPow2, peakIn, spectrum } from './dsp.ts';
import { noteHz, noteName } from './notes.ts';

/** Partials above this frequency are not measured. */
const TOP_HZ = 12000;
const MAX_PARTIALS = 32;
/** Only this much of a note is tracked; the rest of a long bass ring adds little. */
const TRACK_SECONDS = 6;

export interface NoteReport {
  midi: number;
  note: string;
  /** Measured tuning against equal temperament at A440, before the global offset is removed. */
  cents: number;
  inharmonicity: number;
  /** How many partials had a clear decay to fit. */
  partials: number;
  /** Seconds the loudest partial takes to fall 60 dB in its early stage. */
  decay: number;
  warnings: string[];
}

export interface NoteAnalysis {
  anchor: MeasuredAnchor;
  report: NoteReport;
}

/** Partial frequencies found in one spectrum, given a guess at f0 and B. */
export function findPartials(mags: Float64Array, binHz: number, f0: number, b: number, count: number, width: number) {
  const found: { n: number; hz: number; mag: number }[] = [];
  const loudest = Math.max(...mags);
  for (let n = 1; n <= count; n += 1) {
    const hz = partialHz(f0, n, b);
    if (hz > TOP_HZ) break;
    const lo = (hz - width * f0) / binHz;
    const hi = (hz + width * f0) / binHz;
    const peak = peakIn(mags, lo, hi);
    // A real partial stands well clear of the bins between it and its neighbours, and of the room noise.
    const around: number[] = [];
    const from = Math.max(1, Math.floor((hz - 0.45 * f0) / binHz));
    const to = Math.min(mags.length - 1, Math.ceil((hz + 0.45 * f0) / binHz));
    for (let k = from; k <= to; k += 1) around.push(mags[k]);
    if (peak.mag > loudest * 1e-3 && peak.mag > 4 * median(around)) found.push({ n, hz: peak.bin * binHz, mag: peak.mag });
  }
  return found;
}

/** How many partials a modal (struck bar) note is measured at, including the fundamental. */
export const MODAL_PARTIALS = 12;

/**
 * Struck bars put their modes wherever the shape says, not near whole multiples, so find them by
 * peak-picking instead of following the string formula. Returns up to MODAL_PARTIALS frequencies,
 * ascending and always starting with f0 when `includeF0` is true. With `includeF0` false the
 * candidates start just below f0 and f0 is not added, for tubes and bells whose written note has
 * almost no energy of its own.
 */
export function findModes(mags: Float64Array, binHz: number, f0: number, maxHz: number, includeF0 = true): number[] {
  const loudest = Math.max(...mags);
  const floor = loudest * 10 ** (-50 / 20);
  const from = Math.max(2, Math.ceil(((includeF0 ? 1.15 : 0.9) * f0) / binHz));
  const to = Math.min(mags.length - 2, Math.floor(maxHz / binHz));
  const candidates: { hz: number; mag: number }[] = [];
  for (let k = from; k <= to; k += 1) {
    if (!(mags[k] > mags[k - 1] && mags[k] > mags[k + 1])) continue;
    if (mags[k] < floor) continue;
    const around: number[] = [];
    const near = Math.max(1, Math.floor(k - (0.25 * f0) / binHz));
    const far = Math.min(mags.length - 1, Math.ceil(k + 0.25 * f0 / binHz));
    for (let j = near; j <= far; j += 1) around.push(mags[j]);
    if (mags[k] < 4 * median(around)) continue;
    const peak = peakIn(mags, k - 1, k + 1);
    candidates.push({ hz: peak.bin * binHz, mag: peak.mag });
  }
  // A strong mode can own more than one local maximum; keep the stronger one.
  candidates.sort((a, b) => b.mag - a.mag);
  const kept: { hz: number; mag: number }[] = [];
  for (const candidate of candidates) {
    if (kept.some((k) => Math.abs(k.hz - candidate.hz) < 0.2 * f0)) continue;
    kept.push(candidate);
  }
  if (!includeF0) return kept.slice(0, MODAL_PARTIALS).map((c) => c.hz).sort((a, b) => a - b);
  const strongest = kept.slice(0, MODAL_PARTIALS - 1);
  return [f0, ...strongest.map((c) => c.hz)].sort((a, b) => a - b);
}

/**
 * f0 and B from partial frequencies: (f_n / n)² = f0² + f0²·B·n² is a straight line in n², so a
 * least-squares line gives f0² as its intercept and f0²·B as its slope.
 */
export function fitStiffness(found: { n: number; hz: number }[]): { f0: number; b: number } | null {
  if (found.length < 3) return null;
  const xs = found.map((p) => p.n * p.n);
  const ys = found.map((p) => (p.hz / p.n) ** 2);
  const { a, b } = fitLine(xs, ys);
  if (a <= 0) return null;
  return { f0: Math.sqrt(a), b: Math.min(0.05, Math.max(1e-6, b / a)) };
}

interface DecayFit {
  amp: number;
  decay1: number;
  decay2: number;
  mix: number;
  /** dB left after the fit, per frame, for the beat estimate. */
  residual: number[];
  times: number[];
}

function t60(slopeDbPerSecond: number): number {
  if (slopeDbPerSecond >= -1) return 60;
  return Math.min(60, Math.max(0.05, -60 / slopeDbPerSecond));
}

/**
 * Fits a partial's level curve (dB against seconds) with two straight lines, fast then slow, at
 * the knee that fits best; one line when two lines are not clearly better.
 */
export function fitDecay(times: number[], db: number[]): DecayFit | null {
  const n = times.length;
  if (n < 4) return null;
  const single = fitLine(times, db);
  let best = { k: -1, err: single.mse * n, l1: single, l2: single };
  for (let k = 3; k <= n - 3; k += 1) {
    const l1 = fitLine(times, db, 0, k);
    const l2 = fitLine(times, db, k, n);
    // The early stage must fall faster than the late one, and the late line must start below the early one.
    if (!(l1.b < l2.b && l2.a < l1.a)) continue;
    const err = l1.mse * k + l2.mse * (n - k);
    if (err < best.err) best = { k, err, l1, l2 };
  }
  const twoStage = best.k > 0 && best.err < 0.85 * single.mse * n;
  let l1 = twoStage ? best.l1 : single;
  const l2 = twoStage ? best.l2 : single;
  let late = 0;
  if (twoStage) {
    // Peel: the early points hold both stages, so take the late stage out (in linear level) and
    // refit the early line on what is left, where the early stage still dominates.
    const ts: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < best.k; i += 1) {
      const total = 10 ** (db[i] / 20);
      const slow = 10 ** ((l2.a + l2.b * times[i]) / 20);
      if (total > slow * 1.5) {
        ts.push(times[i]);
        ys.push(20 * Math.log10(total - slow));
      }
    }
    if (ts.length >= 2) {
      const peeled = fitLine(ts, ys);
      if (peeled.b < l2.b) l1 = peeled;
    }
    late = 10 ** (l2.a / 20);
  }
  const amp = 10 ** (l1.a / 20) + late;
  const residual = db.map((value, i) => {
    const t = times[i];
    const model = 10 ** ((l1.a + l1.b * t) / 20) + (twoStage ? 10 ** ((l2.a + l2.b * t) / 20) : 0);
    return value - 20 * Math.log10(model);
  });
  return {
    amp,
    decay1: t60(l1.b),
    decay2: twoStage ? t60(l2.b) : t60(l1.b),
    mix: twoStage ? Math.min(0.9, late / amp) : 0,
    residual,
    times,
  };
}

/**
 * The dominant period of a residual level curve, by autocorrelation, as a frequency in Hz; null
 * when nothing repeats clearly.
 */
function beatHz(times: number[], residual: number[]): number | null {
  if (times.length < 20) return null;
  const hop = (times[times.length - 1] - times[0]) / (times.length - 1);
  const mean = residual.reduce((s, v) => s + v, 0) / residual.length;
  const r = residual.map((v) => v - mean);
  const energy = r.reduce((s, v) => s + v * v, 0);
  if (energy <= 0) return null;
  const minLag = Math.max(2, Math.round(0.15 / hop));
  const maxLag = Math.min(r.length >> 1, Math.round(4 / hop));
  let bestLag = 0;
  let bestScore = 0.3;
  let previous = 1;
  let falling = true;
  for (let lag = 1; lag <= maxLag; lag += 1) {
    let sum = 0;
    for (let i = 0; i + lag < r.length; i += 1) sum += r[i] * r[i + lag];
    const score = sum / energy;
    // Only peaks after the first dip count, so the slope at lag 0 is not mistaken for a period.
    if (falling && score > previous) falling = false;
    if (!falling && lag >= minLag && score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
    previous = score;
  }
  return bestLag ? 1 / (bestLag * hop) : null;
}

/**
 * How much in-phase unison strings, spread `beat` cents apart (outer to outer), cancel at time `t`
 * on a partial at `hz`: 1 when they line up, toward 0 at a beating dip. measuredSamples() detunes them
 * the same way.
 */
export function beatDepth(hz: number, beat: number, strings: number, t: number): number {
  if (strings <= 1) return 1; // one string has nothing to beat against
  let re = 0;
  let im = 0;
  for (let s = 0; s < strings; s += 1) {
    const offset = (s / (strings - 1) - 0.5) * beat;
    const phase = 2 * Math.PI * hz * (2 ** (offset / 1200) - 1) * t;
    const share = stringShare(strings, s);
    re += share * Math.cos(phase);
    im += share * Math.sin(phase);
  }
  return Math.hypot(re, im);
}

/** A partial's fitted level at `t`, linear. */
export function decayLevel(fit: { amp: number; decay1: number; decay2: number; mix: number }, t: number): number {
  return fit.amp * ((1 - fit.mix) * 10 ** ((-3 * t) / fit.decay1) + fit.mix * 10 ** ((-3 * t) / fit.decay2));
}

/**
 * Distance in dB between a raw level curve and a fit (times a beating depth per point), averaged
 * with louder points counting more: the loud start is what is heard, not the long quiet tail.
 */
function curveError(ts: number[], db: number[], fit: DecayFit, depth: (i: number) => number): number {
  let sum = 0;
  let weights = 0;
  ts.forEach((t, i) => {
    const w = 10 ** (db[i] / 40);
    sum += w * Math.abs(db[i] - 20 * Math.log10(Math.max(1e-12, decayLevel(fit, t) * depth(i))));
    weights += w;
  });
  return sum / Math.max(1e-12, weights);
}

/**
 * A level curve averaged (in power) over a window that widens with time: 20 ms at the strike, up to
 * 0.4 s later. Beating dips average out of the slow tail without blurring the fast early fall.
 */
export function smoothCurve(ts: number[], db: number[]): number[] {
  return ts.map((t) => {
    const half = Math.min(0.4, 0.02 + 0.25 * t) / 2;
    let sum = 0;
    let count = 0;
    ts.forEach((u, j) => {
      if (Math.abs(u - t) <= half) {
        sum += 10 ** (db[j] / 10);
        count += 1;
      }
    });
    return 10 * Math.log10(sum / count);
  });
}

/** Notes that fall 40 dB within this many seconds are tracked with windows sized to them. */
const SHORT_NOTE_SECONDS = 0.6;

/** Seconds from a note's loudest moment until it has fallen 40 dB (or the segment ends). */
export function noteLength(samples: Float32Array, sampleRate: number): number {
  const hop = Math.round(0.005 * sampleRate);
  const db: number[] = [];
  for (let start = 0; start + hop <= samples.length; start += hop) {
    let sum = 0;
    for (let i = start; i < start + hop; i += 1) sum += samples[i] * samples[i];
    db.push(10 * Math.log10(sum / hop + 1e-20));
  }
  if (db.length === 0) return 0;
  const peakAt = db.reduce((best, v, i) => (v > db[best] ? i : best), 0);
  for (let i = peakAt; i < db.length; i += 1) if (db[i] < db[peakAt] - 40) return ((i - peakAt) * hop) / sampleRate;
  return ((db.length - peakAt) * hop) / sampleRate;
}

/**
 * The window and hop that partials are tracked with. A ringing note keeps the long window the pitch
 * was read with (eight cycles, at least 4096 samples) and 20 ms hops. A short pluck (gone within
 * SHORT_NOTE_SECONDS) gets a window of about a third of its length, but at least three cycles of the
 * pitch, and 5 ms hops: a violin pizzicato lasting 0.1 s otherwise gives three or four usable frames.
 */
export function trackWindow(samples: Float32Array, sampleRate: number, nominal: number, pitchSize: number): { size: number; hop: number } {
  const length = noteLength(samples, sampleRate);
  if (length >= SHORT_NOTE_SECONDS) return { size: pitchSize, hop: Math.max(Math.round(0.02 * sampleRate), pitchSize >> 3) };
  const size = Math.min(pitchSize, nextPow2(Math.max(512, (3 * sampleRate) / nominal, (length * sampleRate) / 3)));
  return { size, hop: Math.max(Math.round(0.005 * sampleRate), size >> 3) };
}

/** A note's tuning, read from a long spectrum just after the strike (see `analyzeNote`). */
interface Pitch {
  nominal: number;
  size: number;
  binHz: number;
  steady: Float64Array;
  f0: number;
  b: number;
  stiffnessFound: boolean;
  modalPeak: { bin: number; mag: number } | null;
  noFundamental: boolean;
}

function readPitch(samples: Float32Array, sampleRate: number, midi: number, mode: 'piano' | 'modal' | 'string'): Pitch {
  const nominal = noteHz(midi);
  const size = Math.min(65536, nextPow2(Math.max(4096, (8 * sampleRate) / nominal)));
  const binHz = sampleRate / size;

  // Tuning from a long window just after the hammer, then string stiffness for a piano. A struck bar
  // has no stiff-string series to fit, so it takes its f0 from the peak and its modes by peak-picking.
  const steady = spectrum(samples, Math.round(0.03 * sampleRate), size);
  let f0 = nominal;
  let b = 3e-4;
  let stiffnessFound = false;
  let modalPeak: { bin: number; mag: number } | null = null;
  let noFundamental = false;
  if (mode === 'modal') {
    modalPeak = peakIn(steady, (nominal * 2 ** (-60 / 1200)) / binHz, (nominal * 2 ** (60 / 1200)) / binHz);
    f0 = modalPeak.bin * binHz;
    b = 0;
    // Struck tubes and bells sound a virtual pitch made by their upper partials, not by a
    // fundamental at the written note. When the peak near the written note is that weak, measure
    // the modes against the written note instead of pretending the peak is f0.
    const loudest = Math.max(...steady);
    if (modalPeak.mag < loudest * 10 ** (-30 / 20)) {
      noFundamental = true;
      f0 = nominal;
    }
  } else {
    for (const [count, width] of [[6, 0.3], [12, 0.15], [MAX_PARTIALS, 0.1]] as const) {
      const fit = fitStiffness(findPartials(steady, binHz, f0, b, count, width));
      if (fit) {
        ({ f0, b } = fit);
        stiffnessFound = true;
      }
    }
    if (!stiffnessFound) {
      // The top notes have too few partials below 12 kHz to fit stiffness: tune from the fundamental
      // alone and leave stiffness to the neighbouring notes (NaN is filled in when the model is built).
      const peak = peakIn(steady, (nominal * 2 ** (-60 / 1200)) / binHz, (nominal * 2 ** (60 / 1200)) / binHz);
      f0 = peak.bin * binHz;
      b = 10 ** (-3.3 + (midi - 60) * 0.035);
    }
  }
  return { nominal, size, binHz, steady, f0, b, stiffnessFound, modalPeak, noFundamental };
}

/** How far a note's measured pitch is from the written note, in cents (the analysis's own reading). */
export function pitchCents(samples: Float32Array, sampleRate: number, midi: number, mode: 'piano' | 'modal' | 'string' = 'piano'): number {
  const { f0, nominal } = readPitch(samples, sampleRate, midi, mode);
  return 1200 * Math.log2(f0 / nominal);
}


// ---------------------------------------------------------------------------------------------
// Measured noise layer: the part of a note's attack that is not its partials. Each partial's
// complex amplitude is tracked in short frames (with its frequency refined from the track's phase
// slope), smoothed over time and subtracted from the recording; what is left is filtered through
// the synth's own band filters, and each band's level and envelope (attack, decay) is fitted to
// that. Per band, because a mallet tap dies away in the high bands while a low thump rings longer.

/** A partial of the note to remove before measuring its noise, in the recording's amplitude units. */
export interface NoisePartial {
  hz: number;
  amp: number;
}

/** One band-pass biquad for the analysis filterbank, with its level-1 normalisation. */
interface MeasureBand {
  hz: number;
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
  norm: number;
}

const measureCache = new Map<number, (MeasureBand | null)[]>();

/** The synth's band filters (unit levels), cached per sample rate; null above Nyquist. */
function measureFilters(sampleRate: number): (MeasureBand | null)[] {
  const cached = measureCache.get(sampleRate);
  if (cached) return cached;
  const levelOne: NoiseLayer = {
    bands: NOISE_BANDS_HZ.map(() => ({ level: 1, attack: 0.0015, decay: 1e6 })),
  };
  const built = noiseBands(levelOne, sampleRate);
  const out: (MeasureBand | null)[] = NOISE_BANDS_HZ.map(() => null);
  for (const band of built) {
    const j = NOISE_BANDS_HZ.indexOf(band.hz as (typeof NOISE_BANDS_HZ)[number]);
    if (j >= 0) out[j] = { hz: band.hz, b0: band.b0, b1: band.b1, b2: band.b2, a1: band.a1, a2: band.a2, norm: band.gain };
  }
  measureCache.set(sampleRate, out);
  return out;
}

const couplingCache = new Map<number, number[][]>();

/**
 * C[i][j] is the steady power in measure band i from noise band j alone at level 1. The noise bands
 * are independent streams, so a mix at levels L_k has band-i power Σ_k C[i][k]·L_k².
 */
function noiseCoupling(sampleRate: number): number[][] {
  const cached = couplingCache.get(sampleRate);
  if (cached) return cached;
  const filters = measureFilters(sampleRate);
  const bands = NOISE_BANDS_HZ.length;
  const length = Math.round(sampleRate);
  const from = Math.round(0.2 * sampleRate);
  const matrix: number[][] = Array.from({ length: bands }, () => Array(bands).fill(0));
  for (let j = 0; j < bands; j += 1) {
    const layer: NoiseLayer = {
      bands: NOISE_BANDS_HZ.map((_, k) => ({ level: k === j ? 1 : 0, attack: 0.0015, decay: 1e6 })),
    };
    const signal = noiseLayerSamples(layer, sampleRate, 1 + j, length);
    for (let i = 0; i < bands; i += 1) {
      const band = filters[i];
      if (!band) continue;
      let x1 = 0;
      let x2 = 0;
      let y1 = 0;
      let y2 = 0;
      let power = 0;
      for (let n = 0; n < signal.length; n += 1) {
        const x = signal[n];
        const y = band.b0 * x + band.b1 * x1 + band.b2 * x2 - band.a1 * y1 - band.a2 * y2;
        x2 = x1;
        x1 = x;
        y2 = y1;
        y1 = y;
        if (n >= from) power += (y * band.norm) ** 2;
      }
      matrix[i][j] = power / Math.max(1, signal.length - from);
    }
  }
  couplingCache.set(sampleRate, matrix);
  return matrix;
}

function solveLinear(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row) => [...row]);
  const x = [...b];
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
    if (Math.abs(m[pivot][col]) < 1e-18) continue;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    [x[col], x[pivot]] = [x[pivot], x[col]];
    const d = m[col][col];
    for (let j = col; j < n; j += 1) m[col][j] /= d;
    x[col] /= d;
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const f = m[row][col];
      if (f === 0) continue;
      for (let j = col; j < n; j += 1) m[row][j] -= f * m[col][j];
      x[row] -= f * x[col];
    }
  }
  return x;
}

/** Non-negative least squares from the normal equations: min ½ xᵀg x − cᵀx, x ≥ 0. */
function nnlsSolve(g: number[][], c: number[]): number[] {
  const size = c.length;
  const x = Array(size).fill(0);
  const passive = Array(size).fill(false);
  for (let outer = 0; outer < 50; outer += 1) {
    let best = -1;
    let bestW = 1e-14;
    for (let j = 0; j < size; j += 1) {
      if (passive[j]) continue;
      let w = c[j];
      for (let k = 0; k < size; k += 1) w -= g[j][k] * x[k];
      if (w > bestW) {
        bestW = w;
        best = j;
      }
    }
    if (best < 0) break;
    passive[best] = true;
    for (let inner = 0; inner < 50; inner += 1) {
      const idx: number[] = [];
      for (let j = 0; j < size; j += 1) if (passive[j]) idx.push(j);
      const subG = idx.map((i) => idx.map((j) => g[i][j]));
      const subC = idx.map((i) => c[i]);
      const z = solveLinear(subG, subC);
      if (z.every((v) => v > 0)) {
        for (let j = 0; j < size; j += 1) x[j] = 0;
        idx.forEach((j, k) => { x[j] = z[k]; });
        break;
      }
      let alpha = 1;
      idx.forEach((j, k) => {
        if (z[k] <= 0) alpha = Math.min(alpha, x[j] / (x[j] - z[k]));
      });
      for (let j = 0; j < size; j += 1) x[j] *= 1 - alpha;
      idx.forEach((j, k) => { x[j] += alpha * z[k]; });
      for (let j = 0; j < size; j += 1) {
        if (passive[j] && x[j] <= 1e-14) {
          passive[j] = false;
          x[j] = 0;
        }
      }
    }
  }
  return x.map((v) => Math.max(0, v));
}

/** Non-negative least squares (Lawson-Hanson): min ||M x − p||, x ≥ 0. */
function nnlsMatrix(m: number[][], g: number[][], p: number[]): number[] {
  const size = m.length;
  const c = Array(size).fill(0);
  for (let j = 0; j < size; j += 1) {
    let sum = 0;
    for (let i = 0; i < size; i += 1) sum += m[i][j] * p[i];
    c[j] = sum;
  }
  return nnlsSolve(g, c);
}

const gramCache = new Map<number, number[][]>();

function noiseGram(sampleRate: number): number[][] {
  const cached = gramCache.get(sampleRate);
  if (cached) return cached;
  const m = noiseCoupling(sampleRate);
  const size = m.length;
  const g: number[][] = Array.from({ length: size }, () => Array(size).fill(0));
  for (let i = 0; i < size; i += 1) {
    for (let j = 0; j < size; j += 1) {
      let sum = 0;
      for (let k = 0; k < size; k += 1) sum += m[k][i] * m[k][j];
      g[i][j] = sum;
    }
  }
  for (let i = 0; i < size; i += 1) g[i][i] += 1e-12;
  gramCache.set(sampleRate, g);
  return g;
}

/** Inverse of a small real matrix (Gauss-Jordan with partial pivoting). */
function invMatrix(a: number[][]): number[][] {
  const n = a.length;
  const inv: number[][] = a.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let col = 0; col < n; col += 1) {
    let piv = col;
    for (let r = col + 1; r < n; r += 1) if (Math.abs(inv[r][col]) > Math.abs(inv[piv][col])) piv = r;
    [inv[col], inv[piv]] = [inv[piv], inv[col]];
    const d = inv[col][col] || 1e-18;
    for (let j = 0; j < 2 * n; j += 1) inv[col][j] /= d;
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const f = inv[r][col];
      if (f === 0) continue;
      for (let j = 0; j < 2 * n; j += 1) inv[r][j] -= f * inv[col][j];
    }
  }
  return inv.map((row) => row.slice(n));
}

const TRACK_FRAME_SECONDS = 0.0213;
const TRACK_SMOOTH_NODES = 24;
const NOISE_SECONDS = 1.2;
const NOISE_FRAME_SECONDS = 0.0107;
const ENV_SUBS = 16;

/** Index of the strike in a note segment, which starts a few ms before it (0 when unsure). */
function estimateStrike(samples: Float32Array, sampleRate: number): number {
  const win = Math.max(1, Math.round(0.002 * sampleRate));
  const first = Math.max(1, Math.round(0.001 * sampleRate));
  let maxHead = 0;
  let maxAll = 0;
  for (let i = 0; i < Math.min(samples.length, Math.round(0.05 * sampleRate)); i += 1) {
    const a = Math.abs(samples[i]);
    if (a > maxAll) maxAll = a;
    if (i < first && a > maxHead) maxHead = a;
  }
  if (!(maxAll > 0)) return 0;
  // No quiet lead-in: the note starts at the segment head (as the synthetic test renders do).
  if (maxHead > maxAll * 0.02) return 0;
  const threshold = maxAll * 0.02;
  for (let i = 0; i < samples.length; i += 1) if (Math.abs(samples[i]) > threshold) return i;
  return 0;
}

/**
 * Subtracts every partial from the start of a note that begins at its strike (up to NOISE_SECONDS):
 * a per-frame complex fit tracks each partial's amplitude and phase, refines its frequency from the
 * slope of that phase, smooths the track with a local cubic (suppressing absorbed noise and
 * following slow beating) and rebuilds the partial with cubic Hermite interpolation. Returns the
 * residual.
 */
function subtractPartials(
  samples: Float32Array,
  sampleRate: number,
  partials: NoisePartial[],
  seconds: number,
): Float64Array {
  const total = Math.min(samples.length, Math.ceil(seconds * sampleRate));
  const residual = Float64Array.from(samples.subarray(0, total));
  const audible = partials.filter((p) => p.amp > 1e-6 && p.hz > 0 && p.hz < 0.45 * sampleRate);
  const loudest = audible.reduce((m, p) => Math.max(m, p.amp), 0);
  // Partials more than ~54 dB under the loudest move the residual far too little to matter.
  const live = audible.filter((p) => p.amp > loudest * 0.002);
  const P = live.length;
  if (P === 0) return residual;
  // The frame has to resolve the partials from each other: for a very low note (partials a few tens
  // of Hz apart) the default ~21 ms frame is too short and the basis becomes ill-conditioned.
  const sortedHz = live.map((p) => p.hz).sort((a, b) => a - b);
  let minGap = Infinity;
  for (let i = 1; i < sortedHz.length; i += 1) minGap = Math.min(minGap, sortedHz[i] - sortedHz[i - 1]);
  let n = Math.pow(2, Math.round(Math.log2(TRACK_FRAME_SECONDS * sampleRate)));
  while (Number.isFinite(minGap) && sampleRate / n > minGap / 2 && n < 8192) n *= 2;
  const hop = Math.max(1, Math.round(n / 4));
  if (total < n * 2) return residual;
  const w = hann(n);
  const u = new Float64Array(n);
  for (let i = 0; i < n; i += 1) u[i] = (i - (n - 1) / 2) / (n / 2);
  const dim = P * 4;
  const cols: Float64Array[][] = live.map((p) => {
    const c = [new Float64Array(n), new Float64Array(n), new Float64Array(n), new Float64Array(n)];
    const om = (2 * Math.PI * p.hz) / sampleRate;
    for (let i = 0; i < n; i += 1) {
      const cs = Math.cos(om * i);
      const sn = Math.sin(om * i);
      c[0][i] = w[i] * cs;
      c[1][i] = w[i] * sn;
      c[2][i] = w[i] * u[i] * cs;
      c[3][i] = w[i] * u[i] * sn;
    }
    return c;
  });
  const gram: number[][] = Array.from({ length: dim }, () => Array(dim).fill(0));
  for (let a = 0; a < dim; a += 1) {
    for (let b = a; b < dim; b += 1) {
      const ca = cols[Math.floor(a / 4)][a % 4];
      const cb = cols[Math.floor(b / 4)][b % 4];
      let sum = 0;
      for (let i = 0; i < n; i += 1) sum += ca[i] * cb[i];
      gram[a][b] = sum;
      gram[b][a] = sum;
    }
    gram[a][a] += 1e-9;
  }
  const inverse = invMatrix(gram);
  const frames: number[] = [];
  for (let s = 0; s + n <= total; s += hop) frames.push(s);
  const frameCount = frames.length;
  if (frameCount < 2) return residual;
  const trackRe: Float64Array[] = live.map(() => new Float64Array(frameCount));
  const trackIm: Float64Array[] = live.map(() => new Float64Array(frameCount));
  for (let fi = 0; fi < frameCount; fi += 1) {
    const s = frames[fi];
    const y = new Float64Array(n);
    for (let i = 0; i < n; i += 1) y[i] = samples[s + i] * w[i];
    const rhs = new Float64Array(dim);
    for (let p = 0; p < P; p += 1) {
      for (let r = 0; r < 4; r += 1) {
        let sum = 0;
        const c = cols[p][r];
        for (let i = 0; i < n; i += 1) sum += y[i] * c[i];
        rhs[p * 4 + r] = sum;
      }
    }
    const out = new Float64Array(dim);
    for (let a = 0; a < dim; a += 1) {
      let sum = 0;
      for (let b = 0; b < dim; b += 1) sum += inverse[a][b] * rhs[b];
      out[a] = sum;
    }
    for (let p = 0; p < P; p += 1) {
      const ac = out[p * 4];
      const as = out[p * 4 + 1];
      const ph = ((2 * Math.PI * live[p].hz) / sampleRate) * s;
      const cs = Math.cos(ph);
      const sn = Math.sin(ph);
      // Z = (ac - i as) e^{-i w s}: the coefficient of e^{i w n}.
      trackRe[p][fi] = ac * cs - as * sn;
      trackIm[p][fi] = -(ac * sn + as * cs);
    }
  }

  // Refine each partial's frequency from the slope of its track's phase (the analyzer's modal
  // frequencies can be a hertz off, and at that error the phase rotates too fast for the smoothing
  // below to follow the envelope), then de-rotate the track by the phase drift.
  const refinedOm: number[] = [];
  for (let p = 0; p < P; p += 1) {
    const zr = trackRe[p];
    const zi = trackIm[p];
    let sw = 0, st = 0, sp = 0, stt = 0, stp = 0;
    let prev = 0;
    let hasPrev = false;
    for (let f = 0; f < frameCount; f += 1) {
      const amp2 = zr[f] * zr[f] + zi[f] * zi[f];
      if (amp2 < 1e-14) continue;
      let ph = Math.atan2(zi[f], zr[f]);
      if (!hasPrev) {
        hasPrev = true;
        prev = ph;
      } else {
        while (ph - prev > Math.PI) ph -= 2 * Math.PI;
        while (ph - prev < -Math.PI) ph += 2 * Math.PI;
      }
      prev = ph;
      const t = (frames[f] + (n - 1) / 2) / sampleRate;
      sw += amp2;
      st += amp2 * t;
      sp += amp2 * ph;
      stt += amp2 * t * t;
      stp += amp2 * t * ph;
    }
    const slope = (sw * stp - st * sp) / Math.max(1e-30, sw * stt - st * st);
    refinedOm.push(((2 * Math.PI * live[p].hz) / sampleRate) + slope / sampleRate);
    for (let f = 0; f < frameCount; f += 1) {
      const t = (frames[f] + (n - 1) / 2) / sampleRate;
      const ph = slope * t;
      const cs = Math.cos(ph);
      const sn = Math.sin(ph);
      const a = zr[f];
      const b = zi[f];
      zr[f] = a * cs + b * sn;
      zi[f] = b * cs - a * sn;
    }
  }

  // Smooth each complex track with a local cubic (tricube weights) and take its derivative.
  const W = TRACK_SMOOTH_NODES;
  const nodeValRe: Float64Array[] = [];
  const nodeValIm: Float64Array[] = [];
  const nodeDerRe: Float64Array[] = [];
  const nodeDerIm: Float64Array[] = [];
  for (let p = 0; p < P; p += 1) {
    const vRe = new Float64Array(frameCount);
    const vIm = new Float64Array(frameCount);
    const dRe = new Float64Array(frameCount);
    const dIm = new Float64Array(frameCount);
    for (let f = 0; f < frameCount; f += 1) {
      const lo = Math.max(0, f - W);
      const hi = Math.min(frameCount - 1, f + W);
      let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, s5 = 0, s6 = 0;
      let br = 0, br1 = 0, br2 = 0, br3 = 0;
      let bi = 0, bi1 = 0, bi2 = 0, bi3 = 0;
      for (let k = lo; k <= hi; k += 1) {
        const x = k - f;
        const ww = (1 - Math.abs(x / (W + 1)) ** 3) ** 3;
        const zr = trackRe[p][k];
        const zi = trackIm[p][k];
        const x2 = x * x;
        s0 += ww;
        s1 += ww * x;
        s2 += ww * x2;
        s3 += ww * x2 * x;
        s4 += ww * x2 * x2;
        s5 += ww * x2 * x2 * x;
        s6 += ww * x2 * x2 * x2;
        br += ww * zr;
        br1 += ww * x * zr;
        br2 += ww * x2 * zr;
        br3 += ww * x2 * x * zr;
        bi += ww * zi;
        bi1 += ww * x * zi;
        bi2 += ww * x2 * zi;
        bi3 += ww * x2 * x * zi;
      }
      const m = [
        [s0, s1, s2, s3],
        [s1, s2, s3, s4],
        [s2, s3, s4, s5],
        [s3, s4, s5, s6],
      ];
      const a = solveLinear(m, [br, br1, br2, br3]);
      const b = solveLinear(m, [bi, bi1, bi2, bi3]);
      vRe[f] = a[0];
      vIm[f] = b[0];
      dRe[f] = a[1] / (hop / sampleRate);
      dIm[f] = b[1] / (hop / sampleRate);
    }
    nodeValRe.push(vRe);
    nodeValIm.push(vIm);
    nodeDerRe.push(dRe);
    nodeDerIm.push(dIm);
  }

  const dt = hop / sampleRate;
  const rise = Math.max(1, Math.round(0.002 * sampleRate));
  for (let nn = 0; nn < total; nn += 1) {
    const tc = (nn - (n - 1) / 2) / hop;
    let f0 = Math.floor(tc);
    if (f0 < 0) f0 = 0;
    if (f0 > frameCount - 2) f0 = frameCount - 2;
    const s = tc - f0;
    const h00 = 2 * s ** 3 - 3 * s ** 2 + 1;
    const h10 = s ** 3 - 2 * s ** 2 + s;
    const h01 = -2 * s ** 3 + 3 * s ** 2;
    const h11 = s ** 3 - s ** 2;
    const ramp = nn < rise ? nn / rise : 1;
    let model = 0;
    for (let p = 0; p < P; p += 1) {
      const zr = h00 * nodeValRe[p][f0] + h10 * dt * nodeDerRe[p][f0] + h01 * nodeValRe[p][f0 + 1] + h11 * dt * nodeDerRe[p][f0 + 1];
      const zi = h00 * nodeValIm[p][f0] + h10 * dt * nodeDerIm[p][f0] + h01 * nodeValIm[p][f0 + 1] + h11 * dt * nodeDerIm[p][f0 + 1];
      const ph = refinedOm[p] * nn;
      model += zr * Math.cos(ph) - zi * Math.sin(ph);
    }
    residual[nn] -= model * ramp;
  }
  return residual;
}

/**
 * Measures a note's noise layer: partials are subtracted from the recording, the residual is run
 * through the synth's own band filters, and each band's level and envelope (attack, decay) are
 * fitted to it. Returns null when there is too little noise above the floor or it is more than
 * 70 dB under the loudest partial.
 */
export function measureNoise(
  samples: Float32Array,
  sampleRate: number,
  strike: number,
  partials: NoisePartial[],
  referenceAmp: number,
): NoiseLayer | null {
  if (!(referenceAmp > 0)) return null;
  const start = strike > 0 ? Math.min(samples.length - 1, Math.round(strike)) : estimateStrike(samples, sampleRate);
  const source = samples.subarray(start);
  const residual = subtractPartials(source, sampleRate, partials, NOISE_SECONDS);
  let sourceEnergy = 0;
  let residualEnergy = 0;
  for (let i = 0; i < residual.length; i += 1) {
    sourceEnergy += source[i] * source[i];
    residualEnergy += residual[i] * residual[i];
  }
  if (partials.length > 0 && (!Number.isFinite(residualEnergy) || residualEnergy > sourceEnergy * 0.5)) return null;
  const total = residual.length;
  const bands = NOISE_BANDS_HZ.length;
  const filters = measureFilters(sampleRate);
  const coupling = noiseCoupling(sampleRate);
  const gram = noiseGram(sampleRate);
  const n = Math.pow(2, Math.round(Math.log2(NOISE_FRAME_SECONDS * sampleRate)));
  const hop = Math.max(1, Math.round(n / 4));
  if (total < n * 2) return null;

  const filtered: (Float64Array | null)[] = filters.map((band) => {
    if (!band) return null;
    const y = new Float64Array(total);
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < total; i += 1) {
      const x = residual[i];
      const out = band.b0 * x + band.b1 * x1 + band.b2 * x2 - band.a1 * y1 - band.a2 * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = out;
      y[i] = out * band.norm;
    }
    return y;
  });

  const window = hann(n);
  const window2 = Array.from(window, (t) => t * t);
  let sumW2 = 0;
  for (const v of window2) sumW2 += v;
  const frameStarts: number[] = [];
  for (let s = 0; s + n <= total; s += hop) frameStarts.push(s);
  const frameCount = frameStarts.length;
  if (frameCount < 4) return null;
  const frameTimes = frameStarts.map((s) => (s + n / 2) / sampleRate);

  const framePower: number[][] = [];
  for (let f = 0; f < frameCount; f += 1) {
    const s = frameStarts[f];
    const p = Array(bands).fill(0);
    for (let j = 0; j < bands; j += 1) {
      const y = filtered[j];
      if (!y) continue;
      let sum = 0;
      for (let i = 0; i < n; i += 1) sum += window2[i] * y[s + i] * y[s + i];
      p[j] = sum / sumW2;
    }
    framePower.push(p);
  }

  // Floor: the median band power over the last 0.25 s of the window (after the burst).
  const floorFrom = Math.max(0.25, total / sampleRate - 0.25);
  const floorFrames = frameTimes.map((t, i) => (t >= floorFrom ? i : -1)).filter((i) => i >= 0);
  const floorUse = floorFrames.length >= 3 ? floorFrames : frameTimes.map((_, i) => i).slice(-4);
  const floorP = Array.from({ length: bands }, (_, j) => Math.max(0, median(floorUse.map((i) => framePower[i][j]))));
  const floorTotal = floorP.reduce((s, v) => s + v, 0);
  const clean = framePower.map((row) => row.map((v, j) => Math.max(0, v - floorP[j])));
  const cleanTotal = clean.map((row) => row.reduce((s, v) => s + v, 0));
  const rawTotal = framePower.map((row) => row.reduce((s, v) => s + v, 0));
  const peakRaw = Math.max(...rawTotal);
  if (!(peakRaw > 0) || peakRaw <= floorTotal * 10 ** (6 / 10)) return null;

  const xFrames = clean.map((row) => nnlsMatrix(coupling, gram, row));
  let peakFrame = 0;
  for (let i = 1; i < frameCount; i += 1) if (cleanTotal[i] > cleanTotal[peakFrame]) peakFrame = i;
  const peakX = xFrames[peakFrame].reduce((s, v) => s + v, 0);
  if (!(peakX > 0) || 10 * Math.log10(peakX / (referenceAmp * referenceAmp) + 1e-30) < -70) return null;

  // Envelope model shared by the fit: mean of e(t)² over a frame window, at sub-samples across it.
  const subTimes: Float64Array[] = frameStarts.map((s) => {
    const times = new Float64Array(ENV_SUBS);
    for (let k = 0; k < ENV_SUBS; k += 1) times[k] = (s + ((k + 0.5) * n) / ENV_SUBS) / sampleRate;
    return times;
  });
  const subWeights: Float64Array[] = frameStarts.map(() => {
    const wts = new Float64Array(ENV_SUBS);
    const span = n / ENV_SUBS;
    for (let k = 0; k < ENV_SUBS; k += 1) {
      const pos = ((k + 0.5) * n) / ENV_SUBS - 0.5;
      const i0 = Math.min(n - 2, Math.max(0, Math.floor(pos)));
      const frac = pos - i0;
      wts[k] = span * (window2[i0] * (1 - frac) + window2[i0 + 1] * frac);
    }
    return wts;
  });
  const env2Mean = (A: number, D: number, f: number): number => {
    const times = subTimes[f];
    const wts = subWeights[f];
    const lambda = (3 * Math.LN10) / D;
    let sum = 0;
    for (let k = 0; k < ENV_SUBS; k += 1) {
      const t = times[k];
      let e: number;
      if (t <= 0) e = 0;
      else if (t < A) e = t / A;
      else e = Math.exp(-lambda * (t - A));
      sum += wts[k] * e * e;
    }
    return sum / sumW2;
  };
  const attackGrid = [0.0015, 0.002, 0.0025, 0.003, 0.004, 0.005, 0.006, 0.007, 0.008, 0.01, 0.012, 0.015, 0.02, 0.03];
  const decayGrid = Array.from({ length: 40 }, (_, kd) => 0.005 * 10 ** ((kd / 39) * Math.log10(1 / 0.005)));
  // Cache the envelope shape for every grid point on every frame once (shared by all bands).
  const hGrid: Float64Array[] = [];
  for (const A of attackGrid) {
    for (const D of decayGrid) {
      const h = new Float64Array(frameCount);
      for (let f = 0; f < frameCount; f += 1) h[f] = env2Mean(A, D, f);
      hGrid.push(h);
    }
  }

  // Per-frame NNLS is noisy; a short [1, 2, 1]/4 smoothing over time stabilises each band's level
  // curve before its envelope is fitted (the fitted h is used for the pooled level solve below).
  const smoothX: number[][] = frameStarts.map((_, f) =>
    Array.from({ length: bands }, (_, j) => {
      const prev = xFrames[Math.max(0, f - 1)][j];
      const next = xFrames[Math.min(frameCount - 1, f + 1)][j];
      return (prev + 2 * xFrames[f][j] + next) / 4;
    }),
  );
  // Level and envelope estimation is an alternating fit on the measured band powers themselves
  // (not on per-frame NNLS solutions, which are too noisy to fit an envelope to):
  //   p_i(f) = Σ_k C[i][k] · L_k² · h_k(f),   h_k = env2Mean(attack_k, decay_k).
  // Start with one shared envelope for all bands, then refit each band against the others'
  // modelled contribution and solve the levels jointly; two rounds suffice.
  const fitEnvelope = (series: number[], allowed: (idx: number) => boolean): { idx: number; err: number } | null => {
    let peak = 0;
    for (const v of series) peak = Math.max(peak, v);
    if (!(peak > 0)) return null;
    const fitFrames: number[] = [];
    for (let f = 0; f < frameCount; f += 1) if (series[f] > peak * 1e-2) fitFrames.push(f);
    if (fitFrames.length < 3) return null;
    const logY = fitFrames.map((f) => Math.log(series[f]));
    let bestIdx = -1;
    let bestErr = Infinity;
    for (let gi = 0; gi < hGrid.length; gi += 1) {
      if (!allowed(gi)) continue;
      const h = hGrid[gi];
      let wsum = 0;
      let mean = 0;
      for (let q = 0; q < fitFrames.length; q += 1) {
        const hv = h[fitFrames[q]];
        if (!(hv > 0)) continue;
        const v = logY[q] - Math.log(hv);
        const ww = series[fitFrames[q]];
        wsum += ww;
        mean += ww * v;
      }
      if (!(wsum > 0)) continue;
      mean /= wsum;
      let err = 0;
      for (let q = 0; q < fitFrames.length; q += 1) {
        const hv = h[fitFrames[q]];
        if (!(hv > 0)) continue;
        const v = logY[q] - Math.log(hv);
        const ww = series[fitFrames[q]];
        err += ww * (v - mean) ** 2;
      }
      if (err < bestErr) {
        bestErr = err;
        bestIdx = gi;
      }
    }
    return bestIdx >= 0 ? { idx: bestIdx, err: bestErr } : null;
  };
  const attackOf = (idx: number): number => attackGrid[Math.floor(idx / decayGrid.length)];
  const decayOf = (idx: number): number => decayGrid[idx % decayGrid.length];

  const sharedFit = fitEnvelope(cleanTotal, () => true);
  if (!sharedFit) return null;
  const sharedDecay = decayOf(sharedFit.idx);
  // Per band, the decay is kept within 2.5 x of the shared fit's: a single short burst does not
  // hold enough independent samples to tell an octave band's decay to better than that.
  const allowedDecay = (idx: number): boolean => {
    const d = decayOf(idx);
    return d >= sharedDecay / 2.5 && d <= sharedDecay * 2.5;
  };
  const hCur: Float64Array[] = Array.from({ length: bands }, () => hGrid[sharedFit.idx]);
  const attCur: number[] = Array.from({ length: bands }, () => attackOf(sharedFit.idx));
  const decCur: number[] = Array.from({ length: bands }, () => decayOf(sharedFit.idx));
  const bandValid: boolean[] = Array(bands).fill(true);

  const solveLevels = (): number[] => {
    const active = bandValid.map((v, j) => (v ? j : -1)).filter((j) => j >= 0);
    const hh: number[][] = active.map((j) => active.map((k) => {
      let sum = 0;
      const hj = hCur[j];
      const hk = hCur[k];
      for (let f = 0; f < frameCount; f += 1) sum += hj[f] * hk[f];
      return sum;
    }));
    const cVec = active.map((j) => {
      const hj = hCur[j];
      let sum = 0;
      for (let f = 0; f < frameCount; f += 1) {
        if (!(hj[f] > 0)) continue;
        let pj = 0;
        for (let i = 0; i < bands; i += 1) pj += coupling[i][j] * clean[f][i];
        sum += hj[f] * pj;
      }
      return sum;
    });
    const gReg = active.map((j, a2) => active.map((k, b2) => gram[j][k] * hh[a2][b2]));
    // A light smoothness prior on the band levels (adjacent octave bands should not jump wildly)
    // keeps the ill-conditioned overlap matrix from clipping a quiet band to zero.
    let scale = 0;
    for (let a2 = 0; a2 < active.length; a2 += 1) scale += gReg[a2][a2];
    scale /= Math.max(1, active.length);
    const lambda = scale * 0.02;
    for (let a2 = 0; a2 < active.length; a2 += 1) {
      const j = active[a2];
      gReg[a2][a2] += 2 * lambda;
      if (a2 > 0) {
        gReg[a2][a2 - 1] -= lambda;
        gReg[a2 - 1][a2] -= lambda;
      }
      if (a2 < active.length - 1) {
        gReg[a2][a2 + 1] -= lambda;
        gReg[a2 + 1][a2] -= lambda;
        gReg[a2][a2] += 2 * lambda;
      }
      void j;
    }
    const xUsed = nnlsSolve(gReg, cVec);
    const x: number[] = Array(bands).fill(0);
    active.forEach((j, idx) => { x[j] = Math.max(0, xUsed[idx]); });
    return x;
  };

  let x = solveLevels();
  for (let round = 0; round < 2; round += 1) {
    for (let k = 0; k < bands; k += 1) {
      let cjj = 0;
      for (let i = 0; i < bands; i += 1) cjj += coupling[i][k] * coupling[i][k];
      if (!(cjj > 0)) continue;
      const series: number[] = [];
      for (let f = 0; f < frameCount; f += 1) {
        let dot = 0;
        for (let i = 0; i < bands; i += 1) {
          let other = 0;
          for (let m = 0; m < bands; m += 1) {
            if (m === k || !bandValid[m]) continue;
            other += coupling[i][m] * x[m] * hCur[m][f];
          }
          dot += coupling[i][k] * (clean[f][i] - other);
        }
        series.push(Math.max(0, dot / cjj));
      }
      const fit = fitEnvelope(series, allowedDecay);
      if (fit) {
        hCur[k] = hGrid[fit.idx];
        attCur[k] = attackOf(fit.idx);
        decCur[k] = decayOf(fit.idx);
        bandValid[k] = true;
      } else {
        bandValid[k] = false;
      }
    }
    x = solveLevels();
  }
  const valid = x.filter((v) => v > 0).length;
  if (valid < 2) return null;
  const out: NoiseBandLayer[] = x.map((v, j) => {
    if (!bandValid[j] || !(v > 0)) return { level: 0, attack: NOISE_MIN_ATTACK, decay: 0.05 };
    return {
      level: Math.sqrt(v) / referenceAmp,
      attack: Math.max(NOISE_MIN_ATTACK, attCur[j]),
      decay: Math.min(NOISE_MAX_DECAY, Math.max(NOISE_MIN_DECAY, Math.min(sharedDecay * 2.5, Math.max(sharedDecay / 2.5, decCur[j])))),
    };
  });
  // Bands clipped to zero by the NNLS solve take their level from the nearest measured neighbours
  // (in dB); fewer than two measured bands is no measurement at all.
  const isKnown = (j: number): boolean => out[j].level > 0;
  for (let j = 0; j < bands; j += 1) {
    if (isKnown(j)) continue;
    let lo = j - 1;
    while (lo >= 0 && !isKnown(lo)) lo -= 1;
    let hi = j + 1;
    while (hi < bands && !isKnown(hi)) hi += 1;
    if (lo >= 0 && hi < bands) {
      const t = (j - lo) / (hi - lo);
      out[j].level = out[lo].level ** (1 - t) * out[hi].level ** t;
      out[j].attack = out[lo].attack + (out[hi].attack - out[lo].attack) * t;
      out[j].decay = Math.sqrt(out[lo].decay * out[hi].decay);
    } else if (lo >= 0) {
      out[j] = { ...out[lo] };
    } else if (hi < bands) {
      out[j] = { ...out[hi] };
    }
  }
  return { bands: out };
}

/**
 * Measures one note. `samples` starts a few ms before the strike and ends before the next one.
 * `velocity` is the take's velocity, stored on the anchor. `piano` fits a stiff string; `string`
 * does the same for one string per note (no unison beating); `modal` peak-picks the modes of a
 * struck bar and stores their measured ratios.
 */
export function analyzeNote(samples: Float32Array, sampleRate: number, midi: number, velocity: number, mode: 'piano' | 'modal' | 'string' = 'piano', withNoise = false): NoteAnalysis {
  const warnings: string[] = [];
  const { nominal, size, binHz, steady, f0, b, stiffnessFound, modalPeak, noFundamental } = readPitch(samples, sampleRate, midi, mode);
  const cents = 1200 * Math.log2(f0 / nominal);
  if (mode === 'modal') {
    const around: number[] = [];
    const from = Math.max(1, Math.floor((0.75 * f0) / binHz));
    const to = Math.min(steady.length - 1, Math.ceil((1.25 * f0) / binHz));
    for (let k = from; k <= to; k += 1) around.push(steady[k]);
    if (!noFundamental && modalPeak!.mag < 4 * median(around)) warnings.push(`no clear fundamental near ${noteName(midi)}`);
  } else if (Math.abs(cents) > 60) {
    const heard = Math.round(69 + 12 * Math.log2(f0 / 440));
    warnings.push(`sounds like ${noteName(heard)}, not ${noteName(midi)} (${cents.toFixed(0)} cents): a skipped or extra note in the take?`);
  }

  // Track each partial's level over time, with windows sized to the note (see trackWindow).
  const track = trackWindow(samples, sampleRate, nominal, size);
  const trackBinHz = sampleRate / track.size;
  const hop = track.hop;
  const lastStart = Math.min(samples.length, Math.round(TRACK_SECONDS * sampleRate)) - track.size;
  const frames: Float64Array[] = [];
  const times: number[] = [];
  for (let start = 0; start <= lastStart; start += hop) {
    frames.push(spectrum(samples, start, track.size));
    times.push((start + track.size / 2) / sampleRate);
  }
  if (frames.length < 4) {
    warnings.push('too short to measure its decay; let each note ring for at least two seconds');
  }
  // Room noise: the quiet half of the last frame's bins.
  const last = frames[frames.length - 1] ?? steady;
  const measuredNoise = median(Array.from(last));

  // Each partial's level curve, from its loudest frame on. A beating dip can sink below the room
  // noise for a moment, so a quiet frame is skipped and the curve ends only after half a second of them.
  const curves: { n: number; hz: number; ts: number[]; db: number[]; peakMag: number }[] = [];
  const quietLimit = Math.max(2, Math.round((0.5 * sampleRate) / hop));
  const targets: { n: number; hz: number; lo: number; hi: number }[] = [];
  if (mode === 'modal') {
    for (const hz of findModes(steady, binHz, f0, Math.min(TOP_HZ, sampleRate * 0.45), !noFundamental)) {
      const half = Math.max(2 * trackBinHz, 0.03 * hz);
      targets.push({ n: targets.length + 1, hz, lo: (hz - half) / trackBinHz, hi: (hz + half) / trackBinHz });
    }
  } else {
    for (let n = 1; n <= MAX_PARTIALS; n += 1) {
      const hz = partialHz(f0, n, b);
      if (hz > Math.min(TOP_HZ, sampleRate * 0.45)) break;
      targets.push({ n, hz, lo: (hz - 0.08 * f0) / trackBinHz - 1, hi: (hz + 0.08 * f0) / trackBinHz + 1 });
    }
  }
  const targetMags = targets.map(({ lo, hi }) => frames.map((frame) => peakIn(frame, lo, hi).mag));
  const loudestPeak = Math.max(0, ...targetMags.map((mags) => Math.max(0, ...mags)));
  // Digital silence makes the measured floor zero, so never trust a floor more than 80 dB under the note.
  const noise = Math.max(measuredNoise, loudestPeak * 1e-4);
  const levelCurve = (mags: number[], gate: number): { ts: number[]; db: number[] } => {
    const peakIndex = mags.reduce((best, mag, i) => (mag > mags[best] ? i : best), 0);
    const ts: number[] = [];
    const db: number[] = [];
    let quiet = 0;
    for (let i = peakIndex; i < frames.length && quiet < quietLimit; i += 1) {
      if (mags[i] < gate * 4) {
        quiet += 1;
        continue;
      }
      quiet = 0;
      ts.push(times[i]);
      db.push(20 * Math.log10(mags[i]));
    }
    return { ts, db };
  };
  const beatCurves: { n: number; hz: number; ts: number[]; db: number[] }[] = [];
  targets.forEach(({ n, hz }, targetIndex) => {
    const mags = targetMags[targetIndex];
    const peakIndex = mags.reduce((best, mag, i) => (mag > mags[best] ? i : best), 0);
    const peakMag = mags[peakIndex];
    curves.push({ n, hz, ...levelCurve(mags, noise), peakMag });
    // The noise floor is for stored levels; keep the pre-floor curves as a fallback for beating.
    if (mode === 'piano') beatCurves.push({ n, hz, ...levelCurve(mags, measuredNoise) });
  });

  // Pass 1: plain fits, and the beat rate from what they leave over. A struck bar or a single
  // string is one body, so it has no unison beating to estimate.
  const estimateBeat = (candidates: { n: number; hz: number; ts: number[]; db: number[] }[]): number => {
    const beats: number[] = [];
    for (const curve of candidates) {
      if (curve.n > 12 || curve.ts.length < 20) continue;
      const fit = fitDecay(curve.ts, curve.db);
      const rate = fit && beatHz(fit.times, fit.residual);
      // A beat of `rate` Hz between strings `c` cents apart: rate = hz · (2^(c/1200) − 1). With
      // three strings the strongest beat is between neighbours, half the outer spread.
      if (rate) beats.push(1200 * Math.log2(1 + rate / curve.hz) * Math.max(1, pianoStrings(midi) - 1));
    }
    return beats.length ? Math.min(2, Math.max(0.2, median(beats))) : NaN;
  };
  let beat = mode === 'piano' ? estimateBeat(curves) : 0;
  // A high floor can hide the quiet tail the beat is read from; fall back to the pre-floor curves then.
  if (mode === 'piano' && !Number.isFinite(beat)) beat = estimateBeat(beatCurves);

  // Pass 2: fit each partial's smoothed curve two ways, as it is and with the beating pattern that
  // `beat` predicts divided out, and keep whichever explains the raw curve better. Real strings do
  // not beat as cleanly as the model, so the correction only wins where it really fits.
  const strings = pianoStrings(midi);
  const partials: (MeasuredPartial | null)[] = [];
  let fitted = 0;
  for (const curve of curves) {
    const plain = fitDecay(curve.ts, smoothCurve(curve.ts, curve.db));
    let fit = plain;
    if (mode === 'piano' && plain && strings > 1 && Number.isFinite(beat)) {
      const depths = curve.ts.map((t) => beatDepth(curve.hz, beat, strings, t));
      const ts: number[] = [];
      const db: number[] = [];
      curve.ts.forEach((t, i) => {
        if (depths[i] > 0.4) {
          ts.push(t);
          db.push(curve.db[i] - 20 * Math.log10(depths[i]));
        }
      });
      const corrected = fitDecay(ts, smoothCurve(ts, db));
      if (corrected) {
        const plainError = curveError(curve.ts, curve.db, plain, () => 1);
        const correctedError = curveError(curve.ts, curve.db, corrected, (i) => depths[i]);
        if (correctedError < plainError) fit = corrected;
      }
    }
    if (!fit) {
      partials.push(null);
      continue;
    }
    fitted += 1;
    // The fitted line is extrapolated back to t = 0; never let it claim a level the recording did not have.
    const amp = fit.amp > curve.peakMag ? curve.peakMag : fit.amp;
    partials.push({ amp, decay1: fit.decay1, decay2: fit.decay2, mix: fit.mix });
  }
  if (fitted < 3) warnings.push(`only ${fitted} partials measured: too quiet, too short, or a noisy room?`);

  // Fill unmeasured partials with silence, borrowing decays from their measured neighbours.
  const loudest = Math.max(1e-12, ...partials.map((p) => p?.amp ?? 0));
  const filled: MeasuredPartial[] = partials.map((p, i) => {
    if (p) return { ...p, amp: p.amp / loudest };
    const near = partials.slice(Math.max(0, i - 3), i + 4).filter((q): q is MeasuredPartial => q !== null);
    const decay1 = near.length ? median(near.map((q) => q.decay1)) : 1;
    const decay2 = near.length ? median(near.map((q) => q.decay2)) : 1;
    return { amp: 0, decay1, decay2, mix: 0 };
  });
  // A struck bar keeps its measured modes, quiet tail and all, so ratios and partials stay aligned.
  if (mode !== 'modal') {
    while (filled.length > 0 && filled[filled.length - 1].amp < 0.001) filled.pop();
  }

  const anchor: MeasuredAnchor = {
    midi,
    velocity,
    inharmonicity: mode === 'modal' ? 0 : stiffnessFound ? b : NaN,
    ...(mode === 'modal' ? { ratios: targets.map((target) => target.hz / f0) } : {}),
    cents,
    partials: filled,
    beat,
    hammer: { level: 0, hz: 2000, decay: 0.03 },
  };
  // The knock is the fallback when the noise cannot be measured.
  anchor.hammer = { ...measuredAnchorAt(DEFAULT_PIANO, midi, velocity).hammer };
  // Every partial that was fitted (before the trailing-quiet ones are dropped from `filled`) has to
  // be removed, or its un-subtracted tail reads as noise in its band.
  const partialModels: NoisePartial[] = [];
  for (let i = 0; i < partials.length && i < targets.length; i += 1) {
    const p = partials[i];
    if (!p || p.amp <= 0) continue;
    partialModels.push({ hz: targets[i].hz, amp: p.amp });
  }
  // Noise measurement is opt-in until partial subtraction works on real recordings
  // (docs/noise-layer.md); attaching an unreliable layer to every anchor would silently ship it
  // in place of the hand-set knock on the next re-measure.
  if (withNoise) {
    const measuredNoiseLayer = measureNoise(samples, sampleRate, 0, partialModels, loudest);
    if (measuredNoiseLayer) anchor.noise = measuredNoiseLayer;
    else warnings.push('noise not measured');
  }
  const main = filled.reduce((best, p) => (p.amp > best.amp ? p : best), filled[0] ?? { amp: 0, decay1: 0, decay2: 0, mix: 0 });

  return {
    anchor,
    report: {
      midi,
      note: noteName(midi),
      cents: Number(cents.toFixed(1)),
      inharmonicity: mode === 'modal' ? NaN : stiffnessFound ? Number(b.toPrecision(3)) : NaN,
      partials: fitted,
      decay: Number(main.decay1.toFixed(2)),
      warnings,
    },
  };
}
