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

/** Overall tuning offsets, in cents, at which `splitGuided` tries to align a take. */
const TUNING_OFFSETS = [0, -25, 25, -50, 50];

/** What skipping a strong strike costs the alignment, in pitch-score units (natural log ratio). */
const SKIP_STRONG = 3;

/**
 * Longest-path dynamic programming: the best strictly increasing sequence of `notes` candidates
 * (candidate indices[k] for note k) under the score table, and its total. Every strong candidate the
 * sequence skips costs SKIP_STRONG: real notes are the strong strikes, and a player's intonation can
 * be far enough off (a cellist's pizzicato varies by ±50 cents) that pitch alone cannot tell
 * neighbouring notes apart.
 */
function alignStrikes(scores: number[][], notes: number, strong: boolean[]): { indices: number[]; total: number } {
  const candidatesCount = scores.length;
  // strongUpTo[i] = strong candidates among 0..i-1.
  const strongUpTo = [0];
  for (let i = 0; i < candidatesCount; i += 1) strongUpTo.push(strongUpTo[i] + (strong[i] ? 1 : 0));
  const strongBetween = (j: number, i: number): number => strongUpTo[i] - strongUpTo[j + 1];
  const best: number[][] = Array.from({ length: notes }, () => new Array(candidatesCount).fill(-Infinity));
  const from: number[][] = Array.from({ length: notes }, () => new Array(candidatesCount).fill(-1));
  for (let i = 0; i < candidatesCount; i += 1) best[0][i] = scores[i][0] - SKIP_STRONG * strongUpTo[i];
  for (let k = 1; k < notes; k += 1) {
    for (let i = 0; i < candidatesCount; i += 1) {
      for (let j = 0; j < i; j += 1) {
        if (best[k - 1][j] === -Infinity) continue;
        const value = best[k - 1][j] + scores[i][k] - SKIP_STRONG * strongBetween(j, i);
        if (value > best[k][i]) {
          best[k][i] = value;
          from[k][i] = j;
        }
      }
    }
  }
  const finish = (i: number): number => best[notes - 1][i] - SKIP_STRONG * (strongUpTo[candidatesCount] - strongUpTo[i + 1]);
  let last = 0;
  for (let i = 1; i < candidatesCount; i += 1) if (finish(i) > finish(last)) last = i;
  const indices = new Array<number>(notes);
  indices[notes - 1] = last;
  for (let k = notes - 1; k > 0; k -= 1) indices[k - 1] = from[k][indices[k]];
  return { indices, total: finish(last) };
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
  // A take can be tuned well away from A440 (the Iowa cello pizzicato sits about 50 cents flat),
  // and the pitch score only looks ±35 cents around each harmonic. So score the take at several
  // overall tuning offsets and keep the one whose best alignment scores highest. Each candidate's
  // spectrum per note is computed once and reused for every offset.
  const spectra = strikes.map((strike) => {
    const start = strike.frame * hop + Math.round(0.03 * sampleRate);
    return midis.map((midi) => {
      const f = 440 * 2 ** ((midi - 69) / 12);
      // 64 cycles at f leaves several bins inside the ±35 cent window even in the low register:
      // with 8 cycles, adjacent semitones overlap in one bin and their pitch scores tie.
      const size = nextPow2(Math.max(4096, (64 * sampleRate) / f));
      return { mags: spectrum(samples, start, size), binHz: sampleRate / size };
    });
  });
  // Strong strikes: within 15 dB of the typical note's rise (the median of the strongest N).
  const byRise = strikes.map((strike) => strike.rise).sort((x, y) => y - x);
  const typical = byRise[Math.floor(Math.min(midis.length, byRise.length) / 2)];
  const strong = strikes.map((strike) => strike.rise >= typical - 15);
  let bestIndices: number[] = [];
  let bestTotal = -Infinity;
  for (const cents of TUNING_OFFSETS) {
    const scores = strikes.map((strike, i) =>
      midis.map((midi, k) => {
        const f = 440 * 2 ** ((midi - 69) / 12 + cents / 1200);
        return pitchScore(spectra[i][k].mags, spectra[i][k].binHz, f) + 0.02 * strike.rise;
      }),
    );
    const { indices, total } = alignStrikes(scores, midis.length, strong);
    if (total > bestTotal) {
      bestTotal = total;
      bestIndices = indices;
    }
  }
  const indices = bestIndices;
  const notes = midis.length;

  const pre = Math.round(0.005 * sampleRate);
  return indices.map((index, k) => {
    const strike = strikes[index];
    const start = Math.max(0, strike.frame * hop - pre);
    const next = k + 1 < notes ? strikes[indices[k + 1]] : undefined;
    const end = next ? Math.max(start + 1, next.frame * hop - pre) : samples.length;
    return { index: k, start, end, rise: Number(strike.rise.toFixed(1)) };
  });
}

/** Exact digital silence at least this long separates files joined into one take. */
const GAP_SECONDS = 0.9;

/**
 * Splits a take that was joined from several files, file `i` holding `groups[i]` notes. `starts`
 * gives the sample where each file begins (the fetch scripts record it); without it, the joins are
 * taken to be the longest runs of exact digital silence. Each file is split on its own, so a
 * mistake stays inside one file instead of shifting every later label: at its silences (when they
 * give exactly its note count) or with `splitGuided`, whichever `pick` prefers (default: silences
 * when they fit).
 */
export function splitByGroups(
  samples: Float32Array,
  sampleRate: number,
  midis: number[],
  groups: number[],
  starts?: number[],
  pick: (options: Segment[][], region: Float32Array, notes: number[]) => Segment[] = (options) => options[0],
): Segment[] {
  if (groups.reduce((sum, n) => sum + n, 0) !== midis.length) throw new Error('groups do not add up to the note list');
  let bounds: [number, number][];
  if (starts && starts.length === groups.length) {
    bounds = starts.map((start, g) => [start, g + 1 < starts.length ? starts[g + 1] : samples.length]);
  } else {
    // Runs of exact zeros long enough to be a join, as [start, end) sample ranges.
    const gaps: [number, number][] = [];
    let runStart = -1;
    for (let i = 0; i <= samples.length; i += 1) {
      const silent = i < samples.length && samples[i] === 0;
      if (silent && runStart < 0) runStart = i;
      if (!silent && runStart >= 0) {
        if (i - runStart >= GAP_SECONDS * sampleRate) gaps.push([runStart, i]);
        runStart = -1;
      }
    }
    if (gaps.length < groups.length - 1) {
      throw new Error(`found ${gaps.length} silent joins, expected ${groups.length - 1}: was the take joined from ${groups.length} files?`);
    }
    // With extra silent runs (a file with long silences of its own), keep the longest ones, in order.
    const joins = gaps
      .map((gap, i) => ({ gap, i }))
      .sort((a, b) => b.gap[1] - b.gap[0] - (a.gap[1] - a.gap[0]))
      .slice(0, groups.length - 1)
      .sort((a, b) => a.i - b.i)
      .map(({ gap }) => gap);
    bounds = groups.map((_, g) => [g === 0 ? 0 : joins[g - 1][1], g === groups.length - 1 ? samples.length : joins[g][0]]);
  }
  const segments: Segment[] = [];
  let first = 0;
  groups.forEach((count, g) => {
    const [from, to] = bounds[g];
    const region = samples.subarray(from, to);
    const notes = midis.slice(first, first + count);
    const silent = splitBySilence(region, sampleRate, count);
    const split = pick(silent ? [silent, splitGuided(region, sampleRate, notes)] : [splitGuided(region, sampleRate, notes)], region, notes);
    for (const segment of split) {
      segments.push({ ...segment, index: first + segment.index, start: from + segment.start, end: from + segment.end });
    }
    first += count;
  });
  return segments;
}

/** Exact digital silence at least this long separates notes in an edited recording. */
const NOTE_GAP_SECONDS = 0.3;
/** Sound shorter than this between two silences is a click or a file's fade-out, not a note. */
const MIN_NOTE_SECONDS = 0.15;

/**
 * Splits a take whose notes are separated by exact digital silence, as edited sample sets are (the
 * Iowa recordings cut the noise between notes to zeros): each note is the sound between two silent
 * runs, and needs no strike detection or pitch guessing. Returns null when the silences do not
 * divide the take into exactly `count` notes, so the caller can fall back to `splitGuided`.
 */
export function splitBySilence(samples: Float32Array, sampleRate: number, count: number): Segment[] | null {
  const regions: [number, number][] = [];
  let soundStart = -1;
  let zeros = 0;
  const gap = Math.round(NOTE_GAP_SECONDS * sampleRate);
  for (let i = 0; i <= samples.length; i += 1) {
    const zero = i === samples.length || samples[i] === 0;
    if (zero) {
      zeros += 1;
      // The sound ended where this run of zeros began, once the run is long enough to be a gap.
      if (soundStart >= 0 && (zeros >= gap || i === samples.length)) {
        regions.push([soundStart, i - zeros + 1]);
        soundStart = -1;
      }
    } else {
      if (soundStart < 0) soundStart = i;
      zeros = 0;
    }
  }
  const notes = regions.filter(([start, end]) => end - start >= MIN_NOTE_SECONDS * sampleRate);
  if (notes.length !== count) return null;
  // Each note runs from just before its sound to the start of the next one (or the take's end), so
  // its tail and the silence after it stay with it, as in splitTake.
  const pre = Math.round(0.005 * sampleRate);
  return notes.map(([start], index) => {
    const from = Math.max(0, start - pre);
    const next = notes[index + 1];
    const to = next ? Math.max(from + 1, next[0] - pre) : samples.length;
    return { index, start: from, end: to, rise: 0 };
  });
}
