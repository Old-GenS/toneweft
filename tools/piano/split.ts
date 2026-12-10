// Splits one take (a long recording of the note list, low to high) into one segment per note.
// A strike is a sudden rise in loudness, even over the previous note's ring, so notes need no
// silence between them. The strongest `count` rises win, so a creak or a bump in the room is
// dropped as long as it is quieter than the real strikes. When the note list is known,
// `splitGuided` instead picks the strikes that match the notes' pitches, so a stray bump or an
// extra pluck with the wrong pitch cannot shift every later label.

import { nextPow2, peakIn, spectrum } from './dsp.ts';

export interface Segment {
  /** Index in the note list. */
  index: number;
  /** First sample of the note (a few ms before the strike). */
  start: number;
  /** One past the last sample (just before the next strike, or the end of the take). */
  end: number;
  /** How far loudness jumped at the strike, in dB. */
  rise: number;
}

const FRAME_SECONDS = 0.005;
const WINDOW_SECONDS = 0.01;
/** Strikes closer together than this are one strike. */
const MIN_GAP_SECONDS = 0.6;

/** Loudness of the take in dB, one value per 5 ms frame. */
export function loudnessFrames(samples: Float32Array, sampleRate: number): { db: Float64Array; hop: number } {
  const hop = Math.round(FRAME_SECONDS * sampleRate);
  const width = Math.round(WINDOW_SECONDS * sampleRate);
  const frames = Math.max(0, Math.floor((samples.length - width) / hop) + 1);
  const db = new Float64Array(frames);
  for (let f = 0; f < frames; f += 1) {
    let sum = 0;
    const start = f * hop;
    for (let i = start; i < start + width; i += 1) sum += samples[i] * samples[i];
    db[f] = 10 * Math.log10(sum / width + 1e-12);
  }
  return { db, hop };
}

/**
 * Finds `count` strikes in the take and returns them as segments, in time order. Throws when it
 * finds fewer clear strikes than notes, naming how many it did find.
 */
export function splitTake(samples: Float32Array, sampleRate: number, count: number): Segment[] {
  const { db, hop } = loudnessFrames(samples, sampleRate);
  const sorted = [...db].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.05)] ?? -120;
  // A strike reaches within 35 dB of the take's loud level (its 99th percentile): soft treble notes
  // are quiet, but a take is played at one strength, so nothing real is far below the loudest.
  const loud = sorted[Math.floor(sorted.length * 0.99)] ?? 0;
  const lookback = Math.round(0.08 / FRAME_SECONDS);
  const candidates: { frame: number; rise: number }[] = [];
  // Before the take starts counts as the noise floor, so a strike at the very start is found too.
  const at = (f: number): number => (f < 0 ? floor : db[f]);
  for (let f = 0; f < db.length; f += 1) {
    let low = Infinity;
    for (let g = f - lookback; g < f; g += 1) low = Math.min(low, at(g));
    // Measure the rise over the next 20 ms, so a strike that builds over a few frames counts once.
    let high = db[f];
    for (let g = f; g < Math.min(db.length, f + 4); g += 1) high = Math.max(high, db[g]);
    const rise = high - low;
    if (rise >= 6 && high > loud - 35 && db[f] - at(f - 1) > 1.5) candidates.push({ frame: f, rise });
  }
  // Keep the steepest rise in each cluster, then the strongest `count` clusters.
  const gap = Math.round(MIN_GAP_SECONDS / FRAME_SECONDS);
  candidates.sort((a, b) => b.rise - a.rise);
  const chosen: { frame: number; rise: number }[] = [];
  for (const candidate of candidates) {
    if (chosen.every((c) => Math.abs(c.frame - candidate.frame) >= gap)) chosen.push(candidate);
  }
  if (chosen.length < count) {
    throw new Error(`found ${chosen.length} strikes, expected ${count}: is a note missing from the take?`);
  }
  const strikes = chosen.slice(0, count).sort((a, b) => a.frame - b.frame);
  const pre = Math.round(0.005 * sampleRate);
  return strikes.map((strike, index) => {
    const start = Math.max(0, strike.frame * hop - pre);
    const next = strikes[index + 1];
    const end = next ? Math.max(start + 1, next.frame * hop - pre) : samples.length;
    return { index, start, end, rise: Number(strike.rise.toFixed(1)) };
  });
}

/** A strike's own pitch evidence against the other notes: positive when it matches `f`. */
function pitchScore(mags: Float64Array, binHz: number, f: number): number {
  const at = (hz: number): number => {
    const lo = hz * 2 ** (-35 / 1200);
    const hi = hz * 2 ** (35 / 1200);
    return peakIn(mags, lo / binHz, hi / binHz).mag;
  };
  const harmonics = (ratio: number): number => {
    let sum = 0;
    for (let h = 1; h <= 4; h += 1) sum += at(h * f * ratio);
    return sum;
  };
  const own = harmonics(1);
  const near = Math.max(harmonics(2 ** (-1 / 12)), harmonics(2 ** (1 / 12)));
  return Math.log((own + 1e-9) / (near + 1e-9));
}

/**
 * Finds the strikes that best match a known note list, in time order. Like `splitTake`, but it
 * keeps several times as many strike candidates and chooses the strictly increasing N of them
 * whose pitches fit the notes. The note list is known, so a stray bump or an extra pluck with the
 * wrong pitch loses to the real strike instead of shifting every later label.
 */
export function splitGuided(samples: Float32Array, sampleRate: number, midis: number[]): Segment[] {
  const { db, hop } = loudnessFrames(samples, sampleRate);
  const sorted = [...db].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.05)] ?? -120;
  const loud = sorted[Math.floor(sorted.length * 0.99)] ?? 0;
  const lookback = Math.round(0.08 / FRAME_SECONDS);
  const candidates: { frame: number; rise: number }[] = [];
  const at = (f: number): number => (f < 0 ? floor : db[f]);
  for (let f = 0; f < db.length; f += 1) {
    let low = Infinity;
    for (let g = f - lookback; g < f; g += 1) low = Math.min(low, at(g));
    let high = db[f];
    for (let g = f; g < Math.min(db.length, f + 4); g += 1) high = Math.max(high, db[g]);
    const rise = high - low;
    if (rise >= 6 && high > loud - 35 && db[f] - at(f - 1) > 1.5) candidates.push({ frame: f, rise });
  }
  const gap = Math.round(MIN_GAP_SECONDS / FRAME_SECONDS);
  candidates.sort((a, b) => b.rise - a.rise);
  const clustered: { frame: number; rise: number }[] = [];
  for (const candidate of candidates) {
    if (clustered.every((c) => Math.abs(c.frame - candidate.frame) >= gap)) clustered.push(candidate);
  }
  const count = Math.max(3 * midis.length, midis.length + 10);
  const strikes = clustered.slice(0, count).sort((a, b) => a.frame - b.frame);
  if (strikes.length < midis.length) {
    throw new Error(`found ${strikes.length} strikes, expected ${midis.length}: is a note missing from the take?`);
  }

  // Score every candidate against every note: how strongly its own harmonic series stands out
  // from the series a semitone either side, plus a small nudge for the strike being strong.
  const scores = strikes.map((strike) => {
    const start = strike.frame * hop + Math.round(0.03 * sampleRate);
    return midis.map((midi) => {
      const f = 440 * 2 ** ((midi - 69) / 12);
      // 64 cycles at f leaves several bins inside the ±35 cent window even in the low register:
      // with 8 cycles, adjacent semitones overlap in one bin and their pitch scores tie.
      const size = nextPow2(Math.max(4096, (64 * sampleRate) / f));
      return pitchScore(spectrum(samples, start, size), sampleRate / size, f) + 0.02 * strike.rise;
    });
  });

  // Longest-path dynamic programming: the best increasing sequence of N strikes for the notes.
  const notes = midis.length;
  const candidatesCount = strikes.length;
  const best: number[][] = Array.from({ length: notes }, () => new Array(candidatesCount).fill(-Infinity));
  const from: number[][] = Array.from({ length: notes }, () => new Array(candidatesCount).fill(-1));
  for (let i = 0; i < candidatesCount; i += 1) best[0][i] = scores[i][0];
  for (let k = 1; k < notes; k += 1) {
    for (let i = 0; i < candidatesCount; i += 1) {
      for (let j = 0; j < i; j += 1) {
        if (best[k - 1][j] === -Infinity) continue;
        const value = best[k - 1][j] + scores[i][k];
        if (value > best[k][i]) {
          best[k][i] = value;
          from[k][i] = j;
        }
      }
    }
  }
  let last = 0;
  for (let i = 1; i < candidatesCount; i += 1) if (best[notes - 1][i] > best[notes - 1][last]) last = i;
  const indices = new Array<number>(notes);
  indices[notes - 1] = last;
  for (let k = notes - 1; k > 0; k -= 1) indices[k - 1] = from[k][indices[k]];

  const pre = Math.round(0.005 * sampleRate);
  return indices.map((index, k) => {
    const strike = strikes[index];
    const start = Math.max(0, strike.frame * hop - pre);
    const next = k + 1 < notes ? strikes[indices[k + 1]] : undefined;
    const end = next ? Math.max(start + 1, next.frame * hop - pre) : samples.length;
    return { index: k, start, end, rise: Number(strike.rise.toFixed(1)) };
  });
}
