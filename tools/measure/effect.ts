// Measures a recorded sound into `.sfx` lines: `tone` lines for what rings, and `band` lines for the rest.
//
// The recording goes through the bands of src/sfx/band.ts, each band's level over time becomes a few points,
// and the points are then corrected until the sound they make measures like the recording. Dev-only.
import { BAND_Q, bandGain, bandNoise, squashed } from '../../src/sfx/band.ts';
import { fft } from './dsp.ts';

export const RATE = 44100;
/** Half an octave apart, from 40 Hz to 14.5 kHz. */
const CENTRES = Array.from({ length: 18 }, (_, k) => Math.round(40 * 2 ** (k / 2)));
const STEP = 44; // samples between level readings: 1 ms
/** Levels this far under the loudest band are left out. */
const RANGE = 58;

type Points = [ms: number, level: number][];
export interface Band { hertz: number; points: Points }
export interface Ring { hertz: number; vol: number; dur: number; at?: number; to?: number }
export interface Effect { bands: Band[]; rings: Ring[]; seconds: number; squash?: number }

/** The band-pass Web Audio uses: 0 dB at its centre. */
function bandpass(input: Float32Array, hertz: number, q: number): Float32Array {
  const w = (2 * Math.PI * Math.min(hertz, RATE * 0.49)) / RATE;
  const alpha = Math.sin(w) / (2 * q);
  const [b, a1, a2] = [alpha / (1 + alpha), (-2 * Math.cos(w)) / (1 + alpha), (1 - alpha) / (1 + alpha)];
  const out = new Float32Array(input.length);
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  for (let i = 0; i < input.length; i += 1) {
    const y = b * input[i] - b * x2 - a1 * y1 - a2 * y2;
    [x2, x1, y2, y1] = [x1, input[i], y1, y];
    out[i] = y;
  }
  return out;
}
const band = (input: Float32Array, hertz: number): Float32Array => bandpass(bandpass(input, hertz, BAND_Q), hertz, BAND_Q);

/** A signal's level in dB every millisecond, averaged over two of the band's cycles or 2 ms. */
function levels(signal: Float32Array, hertz: number): Float64Array {
  const half = Math.round((RATE * Math.max(0.002, 2 / hertz)) / 2);
  const sums = new Float64Array(signal.length + 1);
  for (let i = 0; i < signal.length; i += 1) sums[i + 1] = sums[i] + signal[i] ** 2;
  return Float64Array.from({ length: Math.floor(signal.length / STEP) }, (_, k) => {
    const [from, to] = [Math.max(0, k * STEP - half), Math.min(signal.length, k * STEP + half)];
    return 10 * Math.log10((sums[to] - sums[from]) / (to - from) + 1e-14);
  });
}

/** The level a line of points has at a moment. */
export function levelAt(points: Points, ms: number): number {
  const next = points.findIndex(([at]) => at >= ms);
  if (next === 0) return points[0][1];
  if (next < 0) return points[points.length - 1][1];
  const [[a, x], [b, y]] = [points[next - 1], points[next]];
  return x + ((y - x) * (ms - a)) / (b - a);
}

/**
 * The fewest points that follow a level curve to within `error` dB, at most `most` of them. An error counts
 * for less the further it is under `loudest`, so the points go where they are heard.
 */
function trace(curve: Float64Array, loudest: number, error: number, most: number): Points {
  const points: Points = [[0, curve[0]], [curve.length - 1, curve[curve.length - 1]]];
  while (points.length < most) {
    let [worst, at] = [error, -1];
    for (let ms = 1; ms < curve.length - 1; ms += 1) {
      const line = levelAt(points, ms);
      const off = Math.abs(curve[ms] - line) * Math.max(0.15, 1 - (loudest - Math.max(line, curve[ms])) / RANGE);
      if (off > worst) [worst, at] = [off, ms];
    }
    if (at < 0) break;
    points.push([at, curve[at]]);
    points.sort((a, b) => a[0] - b[0]);
  }
  return points;
}

/** The sound a list of bands and rings makes, as src/game/sfx.ts plays it. */
export function play({ bands, rings, squash }: Effect, length: number, gain = 0): Float32Array {
  const noise = bandNoise(RATE).slice(0, length);
  const out = new Float32Array(length);
  for (const { hertz, points } of bands) {
    const filtered = band(noise, hertz);
    const full = bandGain(hertz, RATE);
    const end = Math.min(length, Math.round((points[points.length - 1][0] / 1000) * RATE));
    for (let i = 0; i < end; i += 1) out[i] += filtered[i] * full * 10 ** (levelAt(points, (i / RATE) * 1000) / 20);
  }
  for (const { hertz, vol, dur, at = 0, to = hertz } of rings) {
    const start = Math.round(at * RATE);
    const end = Math.min(length - start, Math.round(dur * RATE));
    let turn = 0;
    for (let i = 0; i < end; i += 1) {
      out[start + i] += Math.min(1, i / 44) * vol * (0.0001 / vol) ** (i / (dur * RATE)) * Math.sin(2 * Math.PI * turn);
      turn += (hertz * (to / hertz) ** (i / (dur * RATE))) / RATE;
    }
  }
  const louder = 10 ** (gain / 20);
  const ceiling = squash === undefined ? 0 : 10 ** (squash / 20);
  return out.map((x) => (ceiling ? squashed(x * louder, ceiling) : x * louder));
}

/** Pure tones that ring on after the strike: their pitch, level and length. */
function findRings(sound: Float32Array, most: number): Ring[] {
  const size = 16384;
  const spectrum = (at: number): Float64Array => {
    const re = new Float64Array(size);
    for (let i = 0; i < size; i += 1) re[i] = (sound[at + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
    const im = new Float64Array(size);
    fft(re, im);
    return Float64Array.from({ length: size / 2 }, (_, i) => (Math.hypot(re[i], im[i]) * 4) / size);
  };
  const early = spectrum(Math.round(0.01 * RATE));
  const strongest = Math.max(...early);
  const peaks: { bin: number; level: number }[] = [];
  for (let i = 4; i < early.length - 4; i += 1) {
    const near = [...early.slice(Math.max(0, i - 30), i - 4), ...early.slice(i + 5, i + 31)].sort((a, b) => a - b);
    const around = near[Math.floor(near.length / 2)];
    if (early[i] >= Math.max(...early.slice(i - 3, i + 4)) && early[i] > strongest * 0.004 && early[i] > around * 8) {
      peaks.push({ bin: i, level: early[i] });
    }
  }
  peaks.sort((a, b) => b.level - a.level);
  const gap = Math.min(0.25, Math.max(0.05, (sound.length / RATE - 0.4) / 2));
  const late = spectrum(Math.round((0.01 + gap) * RATE));
  return peaks.slice(0, most).map(({ bin, level }) => {
    const [a, b, c] = [early[bin - 1], early[bin], early[bin + 1]].map(Math.log);
    const hertz = ((bin + (0.5 * (a - c)) / (a - 2 * b + c)) * RATE) / size;
    const fall = Math.max(8, (20 * Math.log10(level / Math.max(1e-9, ...late.slice(bin - 2, bin + 3)))) / gap);
    // The window reads the level about its middle; the strike was louder.
    const vol = Math.min(1, level * 10 ** ((fall * (0.01 + size / RATE / 2)) / 20));
    return { hertz, vol, dur: Math.min(5, (20 * Math.log10(vol) + 80) / fall) };
  }).filter(({ dur }) => dur > 0.04);
}

/**
 * The short tones of many small things ringing at different moments, such as falling pieces of glass, loudest first,
 * and what is left of the sound without them.
 */
function findShards(sound: Float32Array, most: number): { shards: Ring[]; rest: Float32Array } {
  const [size, hop] = [2048, 256];
  const window = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const frames = Array.from({ length: Math.ceil(sound.length / hop) + size / hop }, (_, k) => {
    const [re, im] = [new Float64Array(size), new Float64Array(size)];
    for (let i = 0; i < size; i += 1) re[i] = (sound[(k + 1) * hop - size + i] ?? 0) * window[i];
    fft(re, im);
    return { re, im, level: Float64Array.from({ length: size / 2 }, (_, bin) => (Math.hypot(re[bin], im[bin]) * 4) / size) };
  });
  const shards: Ring[] = [];
  const tried = frames.map(() => new Uint8Array(size / 2));
  const lowest = Math.round((900 * size) / RATE);
  while (shards.length < most) {
    let [top, k, bin] = [0, 0, 0];
    frames.forEach(({ level }, frame) => {
      for (let i = lowest; i < size / 2 - 12; i += 1) if (level[i] > top && !tried[frame][i]) [top, k, bin] = [level[i], frame, i];
    });
    if (top < 1e-4) break;
    const { level } = frames[k];
    const around = [...level.slice(bin - 12, bin - 3), ...level.slice(bin + 4, bin + 13)].sort((a, b) => a - b)[9];
    const at = (frame: number): number => Math.max(...(frames[frame]?.level.slice(bin - 1, bin + 2) ?? [0]));
    let [first, last] = [k, k];
    while (first > 0 && at(first - 1) < at(first) * 1.05 && at(first - 1) > top * 0.06) first -= 1;
    while (last + 1 < frames.length && at(last + 1) < at(last) * 1.15 && at(last + 1) > top * 0.03) last += 1;
    for (let frame = first; frame <= last; frame += 1) tried[frame].fill(1, bin - 4, bin + 5);
    // A tone stands out from its surroundings and lasts; anything else is noise, and stays for the bands.
    const seconds = ((last - k) * hop) / RATE;
    if (top < around * 5 || seconds < 0.02) continue;
    const [a, b, c] = [level[bin - 1], level[bin], level[bin + 1]].map(Math.log);
    const fall = (20 * Math.log10(top / Math.max(1e-7, at(last)))) / seconds;
    if (fall < 20) continue;
    const vol = Math.min(1, top * 10 ** ((fall * 0.012) / 20));
    shards.push({
      hertz: ((bin + (0.5 * (a - c)) / (a - 2 * b + c)) * RATE) / size, vol,
      at: Math.max(0, ((k + 1) * hop - size / 2) / RATE - 0.012), dur: Math.min(2, (20 * Math.log10(vol) + 80) / fall),
    });
    for (let frame = first; frame <= last; frame += 1) {
      for (const i of [-3, -2, -1, 0, 1, 2, 3].flatMap((off) => [bin + off, size - bin - off])) frames[frame].re[i] = frames[frame].im[i] = 0;
    }
  }
  // What is left, put back together from the frames.
  const rest = new Float32Array(sound.length);
  frames.forEach(({ re, im }, k) => {
    fft(im, re);
    for (let i = 0; i < size; i += 1) {
      const to = (k + 1) * hop - size + i;
      if (to >= 0 && to < rest.length) rest[to] += (re[i] / size) * window[i] * (hop / size) * (8 / 3);
    }
  });
  return { shards, rest };
}

/** Takes narrow slices around the rings out of a sound, so the bands don't measure them again. */
function without(sound: Float32Array, rings: Ring[]): Float32Array {
  let rest = sound;
  for (const { hertz } of rings) {
    const slice = bandpass(rest, hertz, 40);
    rest = rest.map((x, i) => x - slice[i]);
  }
  return rest;
}

/**
 * How many samples of a ringing sound come before its strike: where the noise around its `most` tones is loudest,
 * less 2 ms to rise in. The tones always start at once, so noise that comes later is heard as a second, late hit.
 * 0 when it is within 10 ms already.
 */
export function leadIn(sound: Float32Array, most: number): number {
  const noise = without(sound, findRings(sound, most));
  const size = RATE / 200;
  let [loudest, at] = [0, 0];
  for (let i = 0; i < Math.min(RATE / 10, noise.length - size); i += STEP) {
    const power = noise.subarray(i, i + size).reduce((sum, x) => sum + x * x, 0);
    if (power > loudest) [loudest, at] = [power, i];
  }
  return at > RATE / 100 ? at - 2 * STEP : 0;
}

export interface MeasureOptions {
  /** How many pure tones to look for; 0 for a sound that doesn't ring. */
  rings?: number;
  /** How many short tones to look for, each at its own moment: pieces of glass. */
  shards?: number;
  /** Points each band may have. */
  points?: number;
}

export function measureEffect(sound: Float32Array, options: MeasureOptions = {}): Effect {
  const { shards, rest: unsharded } = options.shards ? findShards(sound, options.shards) : { shards: [], rest: sound };
  const rings = options.rings ? findRings(sound, options.rings) : shards;
  const rest = without(unsharded, options.rings ? rings : []);
  const wanted = CENTRES.map((hertz) => levels(band(rest, hertz), hertz));
  const loudest = Math.max(...wanted.map((curve) => Math.max(...curve)));
  const floor = loudest - RANGE;
  const bands: Band[] = [];
  CENTRES.forEach((hertz, k) => {
    const curve = wanted[k].map((level) => Math.max(floor, level));
    if (Math.max(...curve) < floor + 12) return;
    let last = curve.length - 1;
    while (last > 8 && curve[last] <= floor + 0.5) last -= 1;
    bands.push({ hertz, points: trace(curve.slice(0, Math.min(curve.length, last + 2)), loudest, 2, options.points ?? 9) });
  });
  const effect: Effect = { bands, rings, seconds: sound.length / RATE };
  // What the points make is measured the same way, and each point moves by what is missing around it.
  for (let round = 0; round < 7; round += 1) {
    const made = play({ ...effect, rings: [] }, sound.length);
    for (const one of bands) {
      const want = wanted[CENTRES.indexOf(one.hertz)];
      const got = levels(band(made, one.hertz), one.hertz);
      // A filter takes a moment to answer, so the first point would climb without end to make up for it.
      const most = Math.min(0, Math.max(...want) + 8);
      one.points = one.points.map(([ms, level], i): [number, number] => {
        const from = i === 0 ? 0 : Math.round((one.points[i - 1][0] + ms) / 2);
        const to = i === one.points.length - 1 ? ms : Math.round((one.points[i + 1][0] + ms) / 2);
        let [missing, count] = [0, 0];
        for (let t = from; t <= Math.min(to, want.length - 1); t += 1) {
          missing += Math.max(floor, want[t]) - Math.max(floor - 6, got[t]);
          count += 1;
        }
        return [ms, Math.min(most, Math.max(-119, level + 0.6 * (missing / Math.max(1, count))))];
      });
    }
  }
  return effect;
}

/** How far two sounds are apart: the average difference in dB over all bands and 10 ms steps that are heard. */
export function distance(a: Float32Array, b: Float32Array): number {
  const both = CENTRES.map((hertz) => [levels(band(a, hertz), hertz), levels(band(b, hertz), hertz)]);
  const floor = Math.max(...both.map(([x]) => Math.max(...x))) - 50;
  let [sum, count] = [0, 0];
  for (const [x, y] of both) {
    for (let t = 5; t < Math.min(x.length, y.length); t += 10) {
      const mean = (curve: Float64Array): number => Math.max(floor, curve.slice(t - 5, t + 5).reduce((s, v) => s + v, 0) / 10);
      const [p, q] = [mean(x), mean(y)];
      if (p > floor || q > floor) { sum += Math.abs(p - q); count += 1; }
    }
  }
  return sum / Math.max(1, count);
}

/** The `.sfx` lines of an effect, `gain` dB louder. */
export function effectLines({ bands, rings, squash }: Effect, gain: number): string[] {
  const louder = 10 ** (gain / 20);
  return [
    ...rings.map(({ hertz, vol, dur, at, to }) =>
      `  tone sine ${Number(hertz.toFixed(hertz < 1000 ? 1 : 0))}${to ? `>${to}` : ''} dur=${dur.toFixed(2)} vol=${Number((vol * louder).toPrecision(2))} attack=0.001${at ? ` at=${Number(at.toFixed(3))}` : ''}`),
    ...bands.map(({ hertz, points }) =>
      `  band ${hertz} ${points.map(([ms, level]) => `${Math.round(ms)}:${Math.max(-120, Math.min(0, Math.round(level + gain)))}`).join(' ')}`),
    ...(squash === undefined ? [] : [`  squash ${squash}`]),
  ];
}
