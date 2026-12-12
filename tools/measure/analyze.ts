// Measures one recorded note (piano, plucked string, bar or bell) into the numbers a MeasuredAnchor
// holds: tuning, string stiffness (inharmonicity) or measured mode ratios, each partial's starting
// level and two-stage decay, and the beating between unison strings. The hammer knock comes from
// the hand-set model. Dev-only; nothing here ships in the package.

import type { MeasuredAnchor, MeasuredPartial } from '../../src/audio/measured.ts';
import { DEFAULT_PIANO, partialHz, measuredAnchorAt, pianoStrings, stringShare } from '../../src/audio/measured.ts';
import { fitLine, median, nextPow2, peakIn, spectrum } from './dsp.ts';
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

/**
 * Measures one note. `samples` starts a few ms before the strike and ends before the next one.
 * `velocity` is the take's velocity, stored on the anchor. `piano` fits a stiff string; `string`
 * does the same for one string per note (no unison beating); `modal` peak-picks the modes of a
 * struck bar and stores their measured ratios.
 */
export function analyzeNote(samples: Float32Array, sampleRate: number, midi: number, velocity: number, mode: 'piano' | 'modal' | 'string' = 'piano'): NoteAnalysis {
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
  // The knock is not measured: separating it from the partials at the strike proved unreliable, so
  // it comes from the hand-set model, to tune by ear on the comparison page.
  anchor.hammer = { ...measuredAnchorAt(DEFAULT_PIANO, midi, velocity).hammer };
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
