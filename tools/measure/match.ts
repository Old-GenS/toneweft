// How close a rebuilt note is to the recording: both are measured the same way (each partial's
// level around a few moments after the strike, averaged over beating) and compared in dB. Dev-only.

import { partialHz } from '../../src/audio/measured.ts';
import { trackWindow } from './analyze.ts';
import { nextPow2, peakIn, spectrum } from './dsp.ts';

/** Moments after the strike at which partial levels are compared, in seconds. */
export const MATCH_TIMES = [0.05, 0.1, 0.2, 0.3, 0.6, 1, 1.5, 2, 3, 4];
/** Moments when the recording has fallen this far below its first moment are past the note's life
 *  and are not compared: a short pluck is long gone by 2 s, and comparing silence with silence (or
 *  with a rebuilt tail) only measures room noise. */
const ALIVE_DB = 45;
/** Moments compared for a short pluck (one that falls 40 dB within 0.6 s). */
export const SHORT_MATCH_TIMES = [0.02, 0.04, 0.07, 0.1, 0.15, 0.2, 0.3, 0.45, 0.6];
/** Partials quieter than this, in dB below the loudest at that moment, do not count. */
const RANGE_DB = 40;

/** Each partial's level in dB at each time: rows are times, columns partials 1, 2, 3, …. */
export function partialLevels(samples: Float32Array, sampleRate: number, f0: number, b: number, times = MATCH_TIMES, count = 24, ratios?: number[], windowSize?: number): number[][] {
  const size = windowSize ?? Math.min(65536, nextPow2(Math.max(4096, (8 * sampleRate) / f0)));
  const binHz = sampleRate / size;
  const partialCount = ratios ? Math.min(count, ratios.length) : count;
  const rows: number[][] = [];
  for (const t of times) {
    // Power-average three frames around t (±15% of t, up to ±0.2 s), so the comparison follows a
    // partial's overall level rather than where it happens to be in a beating dip.
    const spread = Math.min(0.2, 0.15 * t);
    const centres = [t - spread, t, t + spread].map((c) => Math.round(c * sampleRate) - size / 2);
    if (centres[2] + size > samples.length) break;
    // A window reaching before the note reads silence there (spectrum pads with zeros), so each
    // frame stays centred on its moment.
    const spectra = centres.map((start) => spectrum(samples, start, size));
    const row: number[] = [];
    for (let n = 1; n <= partialCount; n += 1) {
      const hz = ratios ? f0 * ratios[n - 1] : partialHz(f0, n, b);
      if (hz > Math.min(12000, sampleRate * 0.45)) break;
      let power = 0;
      for (const mags of spectra) power += peakIn(mags, (hz - 0.08 * f0) / binHz - 1, (hz + 0.08 * f0) / binHz + 1).mag ** 2;
      row.push(10 * Math.log10(power / spectra.length + 1e-18));
    }
    rows.push(row);
  }
  return rows;
}

/**
 * Mean absolute difference in dB between two notes' partial levels, after lining up their overall
 * level at the first moment, over partials within 40 dB of the loudest. Lower is closer; under about
 * 3 dB is close, over 8 dB clearly different. Only the moments while the recording is still
 * sounding count (see ALIVE_DB). Also returns the error at each moment compared.
 */
export function matchError(original: Float32Array, rebuilt: Float32Array, sampleRate: number, f0: number, b: number, ratios?: number[]): { mean: number; byTime: number[] } {
  // A short pluck is compared through windows and at moments sized to it, as it is tracked.
  const longSize = Math.min(65536, nextPow2(Math.max(4096, (8 * sampleRate) / f0)));
  const track = trackWindow(original, sampleRate, f0, longSize);
  const short = track.size < longSize;
  const times = short ? SHORT_MATCH_TIMES : MATCH_TIMES;
  const a = partialLevels(original, sampleRate, f0, b, times, 24, ratios, track.size);
  const c = partialLevels(rebuilt, sampleRate, f0, b, times, 24, ratios, track.size);
  let rows = Math.min(a.length, c.length);
  if (rows === 0) return { mean: NaN, byTime: [] };
  const start = Math.max(...a[0]);
  for (let r = 1; r < rows; r += 1) {
    if (Math.max(...a[r]) < start - ALIVE_DB) {
      rows = Math.max(2, r);
      break;
    }
  }
  const peakA = Math.max(...a[0]);
  const peakC = Math.max(...c[0]);
  const offset = peakA - peakC;
  const byTime: number[] = [];
  let total = 0;
  let count = 0;
  for (let r = 0; r < rows; r += 1) {
    const top = Math.max(...a[r]);
    let sum = 0;
    let n = 0;
    for (let p = 0; p < Math.min(a[r].length, c[r].length); p += 1) {
      if (a[r][p] < top - RANGE_DB && c[r][p] + offset < top - RANGE_DB) continue;
      // Below the range either side, a partial only counts down to the range's floor.
      const x = Math.max(a[r][p], top - RANGE_DB);
      const y = Math.max(c[r][p] + offset, top - RANGE_DB);
      sum += Math.abs(x - y);
      n += 1;
    }
    byTime.push(n ? sum / n : 0);
    total += sum;
    count += n;
  }
  return { mean: count ? total / count : NaN, byTime };
}
