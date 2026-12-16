// Measured instruments: additive synthesis from a table of measured (or hand-set) numbers. Pure: no
// DOM, no audio. A note is a sum of sine partials, each fading in two stages at its own rate: for a
// string, slightly sharp of whole multiples (string stiffness), on one to three slightly detuned
// strings (a piano's unison) or one; for a bar, tube or bell, at measured mode ratios. A short
// hammer or mallet knock starts it. The numbers come from a MeasuredModel: anchor notes
// at a few velocities, interpolated for every other note and velocity. `tools/measure/` measures a
// model from recordings; DEFAULT_PIANO is set by hand from piano acoustics.

// The dev-only measuring tools (tools/measure/) load this file directly in Node, so the import of
// noise-layer.ts keeps its .ts extension (Node cannot resolve the extensionless imports the rest
// of src/ uses).

import { NOISE_BANDS_HZ, NOISE_MIN_ATTACK, NOISE_MIN_DECAY, noiseBands, noiseLayerSamples, noiseLayerSeconds, seededNoise } from './noise-layer.ts';
import type { NoiseBand, NoiseBandLayer, NoiseLayer } from './noise-layer.ts';

export { seededNoise };

/** One partial of an anchor note. */
export interface MeasuredPartial {
  /** Starting level, linear, relative to the loudest partial of the note (1). */
  amp: number;
  /** Seconds the early ("prompt") stage takes to fall 60 dB. */
  decay1: number;
  /** Seconds the late ("aftersound") stage takes to fall 60 dB. */
  decay2: number;
  /** Share of the starting level in the late stage, 0–1. */
  mix: number;
}

/** One measured note at one velocity. */
export interface MeasuredAnchor {
  midi: number;
  velocity: number;
  /** String stiffness: partial n sounds at n · f0 · √(1 + B·n²). */
  inharmonicity: number;
  /** Measured frequency ratios: partial n sounds at f0 · ratios[n − 1]. When present it replaces the
   *  stiffness formula; struck bars use it because their modes are not whole-number multiples. */
  ratios?: number[];
  /** Tuning of the fundamental against equal temperament, in cents (stretch tuning). */
  cents: number;
  /** Partials 1, 2, 3, … in order. */
  partials: MeasuredPartial[];
  /** Spread between the outer unison strings, in cents; this is the slow beating shimmer. */
  beat: number;
  /** The hammer knock: low-passed noise at the strike. Used only when `noise` is absent. */
  hammer: { level: number; hz: number; decay: number };
  /** Measured noise layer (the hammer thump, mallet tap or pluck noise). Replaces the knock. */
  noise?: NoiseLayer;
}

export interface MeasuredModel {
  /** A short id; rendered notes are cached under it. */
  name: string;
  /** Where the numbers came from. */
  source: string;
  /** Whether a note plays on unison strings (default true). A struck bar is one body, so false. */
  unison?: boolean;
  anchors: MeasuredAnchor[];
}

/** The longest a rendered note rings; the voice's release envelope ends it sooner when it is let go. */
export const MEASURED_MAX_SECONDS = 5;
/** Partials above this frequency are left out. */
const TOP_HZ = 16000;
/** At most this many partials per note. */
const MAX_PARTIALS = 48;
/** Velocities are rendered in this many steps, so a song re-uses a handful of buffers per pitch. */
export const MEASURED_VELOCITY_STEPS = 6;
const LN1000 = Math.log(1000);

/** The velocity a note is rendered at: its step's centre, so nearby velocities share a buffer. */
export function measuredVelocityStep(velocity: number): number {
  const step = Math.min(MEASURED_VELOCITY_STEPS - 1, Math.floor((Math.max(1, Math.min(127, velocity)) / 128) * MEASURED_VELOCITY_STEPS));
  return Math.round(((step + 0.5) * 128) / MEASURED_VELOCITY_STEPS);
}

/** How many unison strings a note has: one in the low bass, two above it, three from the tenor. */
export function pianoStrings(midi: number): number {
  if (midi < 31) return 1;
  if (midi < 46) return 2;
  return 3;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Interpolates on a log scale, for positive values such as decay times and frequencies. */
function logLerp(a: number, b: number, t: number): number {
  if (a <= 0 || b <= 0) return lerp(a, b, t);
  return Math.exp(lerp(Math.log(a), Math.log(b), t));
}

const SILENT: MeasuredPartial = { amp: 0, decay1: 1, decay2: 1, mix: 0 };

function blendAnchors(a: MeasuredAnchor, b: MeasuredAnchor, t: number): MeasuredAnchor {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const count = Math.max(a.partials.length, b.partials.length);
  const partials: MeasuredPartial[] = [];
  for (let i = 0; i < count; i += 1) {
    const pa = a.partials[i] ?? { ...SILENT, decay1: b.partials[i].decay1, decay2: b.partials[i].decay2 };
    const pb = b.partials[i] ?? { ...SILENT, decay1: pa.decay1, decay2: pa.decay2 };
    partials.push({
      amp: lerp(pa.amp, pb.amp, t),
      decay1: logLerp(pa.decay1, pb.decay1, t),
      decay2: logLerp(pa.decay2, pb.decay2, t),
      mix: lerp(pa.mix, pb.mix, t),
    });
  }
  const ratios =
    a.ratios || b.ratios
      ? Array.from({ length: count }, (_, i) => logLerp(partialRatio(a, i + 1), partialRatio(b, i + 1), t))
      : undefined;
  let noise: NoiseLayer | undefined;
  if (a.noise && b.noise) {
    const bands: NoiseBandLayer[] = [];
    for (let j = 0; j < NOISE_BANDS_HZ.length; j += 1) {
      const na = a.noise.bands[j];
      const nb = b.noise.bands[j];
      // Keep every band in its slot: skipping one would shift the later bands to lower frequencies.
      const base = na ?? nb;
      if (!base) {
        bands.push({ level: 0, attack: NOISE_MIN_ATTACK, decay: NOISE_MIN_DECAY });
        continue;
      }
      bands.push({
        level: lerp(na?.level ?? 0, nb?.level ?? 0, t),
        attack: logLerp(na?.attack ?? base.attack, nb?.attack ?? base.attack, t),
        decay: logLerp(na?.decay ?? base.decay, nb?.decay ?? base.decay, t),
      });
    }
    if (bands.length > 0) noise = { bands };
  }
  return {
    midi: lerp(a.midi, b.midi, t),
    velocity: lerp(a.velocity, b.velocity, t),
    inharmonicity: logLerp(a.inharmonicity, b.inharmonicity, t),
    ...(ratios ? { ratios } : {}),
    cents: lerp(a.cents, b.cents, t),
    partials,
    beat: lerp(a.beat, b.beat, t),
    hammer: {
      level: lerp(a.hammer.level, b.hammer.level, t),
      hz: logLerp(a.hammer.hz, b.hammer.hz, t),
      decay: logLerp(a.hammer.decay, b.hammer.decay, t),
    },
    ...(noise ? { noise } : {}),
  };
}

/** Where `x` falls between neighbours in a sorted list: the two items and the blend between them. */
function bracket<T>(items: T[], x: number, key: (item: T) => number): [T, T, number] {
  if (x <= key(items[0])) return [items[0], items[0], 0];
  const last = items[items.length - 1];
  if (x >= key(last)) return [last, last, 0];
  for (let i = 1; i < items.length; i += 1) {
    const hi = items[i];
    if (x <= key(hi)) {
      const lo = items[i - 1];
      return [lo, hi, (x - key(lo)) / (key(hi) - key(lo))];
    }
  }
  return [last, last, 0];
}

/**
 * The model's numbers for any note and velocity: at each measured velocity, blend the two nearest
 * anchor notes; then blend between the two nearest velocities. Anchors keep their own partial
 * numbering, so partial n of a note is blended with partial n of its neighbours.
 */
export function measuredAnchorAt(model: MeasuredModel, midi: number, velocity: number): MeasuredAnchor {
  if (model.anchors.length === 0) throw new Error(`measured model ${model.name} has no anchors`);
  const velocities = [...new Set(model.anchors.map((a) => a.velocity))].sort((x, y) => x - y);
  const atVelocity = (v: number): MeasuredAnchor => {
    const row = model.anchors.filter((a) => a.velocity === v).sort((x, y) => x.midi - y.midi);
    const [lo, hi, t] = bracket(row, midi, (a) => a.midi);
    return blendAnchors(lo, hi, t);
  };
  const [vLo, vHi, vt] = bracket(velocities, velocity, (v) => v);
  const blended = blendAnchors(atVelocity(vLo), atVelocity(vHi), vt);
  return { ...blended, midi, velocity };
}

/** How loud the outer unison strings are against the middle (or first) one. Equal strings that
 *  start in phase cancel completely at each beat; real ones are unequal and coupled, and measured
 *  pianos beat far more shallowly, so the outer strings are kept quiet. */
export const OUTER_STRING_LEVEL = 0.15;

/** Unison string `s`'s share of a partial's level; the shares of a note's strings sum to 1. */
export function stringShare(strings: number, s: number): number {
  if (strings === 1) return 1;
  // The in-tune string: the middle of three, or the first of two.
  const main = strings === 3 ? s === 1 : s === 0;
  return (main ? 1 : OUTER_STRING_LEVEL) / (1 + OUTER_STRING_LEVEL * (strings - 1));
}

/** Partial n's frequency: n · f0 · √(1 + B·n²). */
export function partialHz(f0: number, n: number, inharmonicity: number): number {
  return n * f0 * Math.sqrt(1 + inharmonicity * n * n);
}

/** Partial n's frequency ratio to f0: measured when the anchor carries ratios, else the stiffness formula. */
export function partialRatio(anchor: MeasuredAnchor, n: number): number {
  const measured = anchor.ratios?.[n - 1];
  return typeof measured === 'number' && Number.isFinite(measured) ? measured : partialHz(1, n, anchor.inharmonicity);
}

/** Seconds until a note's partials have all fallen 60 dB below its peak, within the cap. */
function ringSeconds(anchor: MeasuredAnchor): number {
  let longest = 0.5;
  for (const p of anchor.partials) {
    if (p.amp <= 0.001) continue;
    // The late stage dominates the tail; it has to fall from amp·mix down to 0.001 of the peak.
    const late = p.mix > 0 ? (p.decay2 * Math.log(Math.max(1, (p.amp * p.mix) / 0.001))) / LN1000 : 0;
    const early = (p.decay1 * Math.log(Math.max(1, p.amp / 0.001))) / LN1000;
    longest = Math.max(longest, late, early);
  }
  return Math.min(MEASURED_MAX_SECONDS, longest + 0.05);
}

/**
 * One measured note at `midi` and `velocity`, peak-normalised to 1 (the engine sets loudness from
 * velocity; the model sets only the tone). Deterministic: the same inputs give the same samples.
 */
export function measuredSamples(
  sampleRate: number,
  midi: number,
  velocity: number,
  model: MeasuredModel,
  seconds?: number,
): Float32Array<ArrayBuffer> {
  const anchor = measuredAnchorAt(model, midi, velocity);
  const length = Math.ceil((seconds ?? ringSeconds(anchor)) * sampleRate);
  const out = new Float64Array(length);
  const f0 = 440 * 2 ** ((midi - 69) / 12) * 2 ** (anchor.cents / 1200);
  const strings = model.unison === false ? 1 : pianoStrings(midi);
  const nyquist = Math.min(TOP_HZ, sampleRate * 0.45);
  const random = seededNoise(29 + midi);
  // A 2 ms rise on every partial, so the strike has no click below the hammer noise.
  const rise = Math.max(1, Math.round(0.002 * sampleRate));

  const count = Math.min(MAX_PARTIALS, anchor.partials.length);
  for (let n = 1; n <= count; n += 1) {
    const p = anchor.partials[n - 1];
    if (p.amp <= 0.0005) continue;
    const base = f0 * partialRatio(anchor, n);
    if (base >= nyquist) break;
    const k1 = Math.exp(-LN1000 / (Math.max(0.01, p.decay1) * sampleRate));
    const k2 = Math.exp(-LN1000 / (Math.max(0.01, p.decay2) * sampleRate));
    // The hammer strikes every string of the note at once, so they start in phase; the beating
    // grows as they drift apart.
    const phase = random() * 2 * Math.PI;
    // The outer strings are quiet; on a partial too faint for them to be heard, only the main
    // string is rendered (carrying the whole level), which roughly halves the cost of a note.
    const detuned = strings > 1 && p.amp * OUTER_STRING_LEVEL > 0.003;
    for (let s = 0; s < strings; s += 1) {
      if (!detuned && s !== (strings === 3 ? 1 : 0)) continue;
      // Outer strings sit ±beat/2 cents (the middle of three in tune), quieter than the main string.
      const offset = strings === 1 ? 0 : (s / (strings - 1) - 0.5) * anchor.beat;
      const w = (2 * Math.PI * base * 2 ** (offset / 1200)) / sampleRate;
      const twoCos = 2 * Math.cos(w);
      // A sine by recurrence: y[i] = 2cos(w)·y[i−1] − y[i−2].
      let y1 = Math.sin(phase - w);
      let y2 = Math.sin(phase - 2 * w);
      const share = detuned ? stringShare(strings, s) : 1;
      let e1 = p.amp * (1 - p.mix) * share;
      let e2 = p.amp * p.mix * share;
      for (let i = 0; i < length; i += 1) {
        const y = twoCos * y1 - y2;
        y2 = y1;
        y1 = y;
        const gain = i < rise ? i / rise : 1;
        out[i] += y * (e1 + e2) * gain;
        e1 *= k1;
        e2 *= k2;
      }
    }
  }

  // Noise layer if measured, else the hammer knock: noise through a one-pole low-pass, fading fast.
  if (anchor.noise) {
    const noise = noiseLayerSamples(anchor.noise, sampleRate, 29 + midi, length);
    for (let i = 0; i < noise.length; i += 1) out[i] += noise[i];
  } else {
    const { level, hz, decay } = anchor.hammer;
    if (level > 0) {
      const a = Math.exp((-2 * Math.PI * Math.min(hz, nyquist)) / sampleRate);
      const k = Math.exp(-LN1000 / (Math.max(0.002, decay) * sampleRate));
      const noiseLength = Math.min(length, Math.ceil(decay * 1.2 * sampleRate));
      let lp = 0;
      let env = level;
      for (let i = 0; i < noiseLength; i += 1) {
        lp = (1 - a) * (random() * 2 - 1) + a * lp;
        out[i] += lp * env * 4;
        env *= k;
      }
    }
  }

  let peak = 0;
  for (let i = 0; i < length; i += 1) peak = Math.max(peak, Math.abs(out[i]));
  const result = new Float32Array(length);
  const scale = peak > 0 ? 1 / peak : 0;
  // A 10 ms fade at the very end, in case the cap cut the ring short.
  const fade = Math.min(length, Math.round(0.01 * sampleRate));
  for (let i = 0; i < length; i += 1) {
    const tail = i >= length - fade ? (length - i) / fade : 1;
    result[i] = out[i] * scale * tail;
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// The hand-set model: rough grand-piano numbers from piano acoustics, until a measured model
// replaces it. Anchors every third semitone at three velocities, matching tools/measure/notes.mjs.

/** log10 of the inharmonicity coefficient along the keyboard: lowest in the low tenor, rising
 *  steeply into the treble (wound bass strings keep the low end moderate). */
const LOG_B: [number, number][] = [[21, -3.5], [36, -3.85], [48, -3.7], [60, -3.3], [72, -2.85], [84, -2.4], [96, -2.0], [108, -1.7]];

function tableAt(table: [number, number][], x: number): number {
  const [lo, hi, t] = bracket(table, x, (row) => row[0]);
  return lerp(lo[1], hi[1], t);
}

function handAnchor(midi: number, velocity: number): MeasuredAnchor {
  const f0 = 440 * 2 ** ((midi - 69) / 12);
  const v = velocity / 127;
  const inharmonicity = 10 ** tableAt(LOG_B, midi);
  // Harder strikes are brighter: the spectrum falls off more slowly and reaches higher.
  const slope = lerp(2.4, 1.1, v);
  const cutoff = lerp(1200, 5500, v) * (1 + midi / 200);
  // The hammer strikes about 1/8 along the string, which thins partials near multiples of 8.
  const strike = 1 / 8;
  const partials: MeasuredPartial[] = [];
  for (let n = 1; n <= MAX_PARTIALS; n += 1) {
    const hz = partialHz(f0, n, inharmonicity);
    if (hz > TOP_HZ) break;
    const comb = 0.15 + 0.85 * Math.abs(Math.sin(Math.PI * n * strike));
    // The soundboard barely radiates the lowest fundamentals.
    const radiation = (hz * hz) / (hz * hz + 90 * 90);
    const amp = (radiation * comb) / (n ** slope * (1 + (hz / cutoff) ** 2));
    // Higher frequencies die faster; the late stage is several times slower and much quieter.
    const t60 = Math.min(25, 28 * (hz / 27.5) ** -0.62);
    partials.push({ amp, decay1: t60 * 0.45, decay2: t60 * 2.2, mix: 0.1 });
  }
  const loudest = Math.max(...partials.map((p) => p.amp));
  for (const p of partials) p.amp = Number((p.amp / loudest).toPrecision(3));
  return {
    midi,
    velocity,
    inharmonicity,
    // Stretch tuning: the bass a little flat, the treble a little sharp.
    cents: Math.sign(midi - 64) * 0.0045 * (midi - 64) ** 2,
    partials,
    beat: lerp(1.6, 0.9, midi / 108),
    hammer: { level: lerp(0.012, 0.05, v), hz: lerp(900, 3500, v) * (1 + midi / 150), decay: lerp(0.05, 0.015, midi / 108) },
  };
}

function handModel(): MeasuredModel {
  const anchors: MeasuredAnchor[] = [];
  for (const velocity of [40, 80, 115]) {
    for (let midi = 21; midi <= 108; midi += 3) anchors.push(handAnchor(midi, velocity));
  }
  return { name: 'hand', source: 'hand-set from piano acoustics, not measured', anchors };
}

/** The piano model a patch gets when it names none. */
export const DEFAULT_PIANO: MeasuredModel = handModel();

// ---------------------------------------------------------------------------------------------
// Measured models are stored packed, so a full keyboard stays small in the bundle.

/** A MeasuredAnchor with its numbers in short arrays: partials as [amp, decay1, decay2, mix] and the
 *  hammer as [level, hz, decay]. */
export interface PackedMeasuredAnchor {
  midi: number;
  velocity: number;
  inharmonicity: number;
  ratios?: number[];
  cents: number;
  beat: number;
  hammer: [number, number, number];
  /** Per band [attack, decay, level] x 7 when the anchor carries a measured noise layer. */
  noise?: number[];
  partials: [number, number, number, number][];
}

export interface PackedMeasuredModel {
  name: string;
  source: string;
  unison?: boolean;
  anchors: PackedMeasuredAnchor[];
}

/** Unpacks a noise layer: triples [attack, decay, level] per band; an old 9-number layer
 *  ([attack, decay, ...levels]) is read as one shared attack and decay per band. */
function unpackNoise(packed: number[]): NoiseLayer {
  if (packed.length === 9) {
    const attack = packed[0];
    const decay = packed[1];
    return { bands: packed.slice(2).map((level) => ({ level, attack, decay })) };
  }
  const bands: NoiseBandLayer[] = [];
  for (let i = 0; i + 2 < packed.length; i += 3) {
    bands.push({ attack: packed[i], decay: packed[i + 1], level: packed[i + 2] });
  }
  return { bands };
}

export function unpackMeasuredModel(packed: PackedMeasuredModel): MeasuredModel {
  return {
    name: packed.name,
    source: packed.source,
    ...(packed.unison === undefined ? {} : { unison: packed.unison }),
    anchors: packed.anchors.map((a) => ({
      midi: a.midi,
      velocity: a.velocity,
      inharmonicity: a.inharmonicity,
      ...(a.ratios === undefined ? {} : { ratios: a.ratios }),
      cents: a.cents,
      beat: a.beat,
      hammer: { level: a.hammer[0], hz: a.hammer[1], decay: a.hammer[2] },
      ...(a.noise === undefined ? {} : { noise: unpackNoise(a.noise) }),
      partials: a.partials.map(([amp, decay1, decay2, mix]) => ({ amp, decay1, decay2, mix })),
    })),
  };
}

/** Packs a model, rounding to three significant figures, which is far finer than anyone can hear. */
export function packMeasuredModel(model: MeasuredModel): PackedMeasuredModel {
  const r = (x: number): number => Number(x.toPrecision(3));
  return {
    name: model.name,
    source: model.source,
    ...(model.unison === false ? { unison: false } : {}),
    anchors: model.anchors.map((a) => ({
      midi: a.midi,
      velocity: a.velocity,
      inharmonicity: Number.isFinite(a.inharmonicity) ? r(a.inharmonicity) : 0,
      ...(a.ratios ? { ratios: a.ratios.map((x) => Number(x.toPrecision(4))) } : {}),
      cents: Number(a.cents.toFixed(1)),
      beat: Number(a.beat.toFixed(2)),
      hammer: [r(a.hammer.level), Math.round(a.hammer.hz), r(a.hammer.decay)],
      ...(a.noise ? { noise: a.noise.bands.flatMap((b) => [r(b.attack), r(b.decay), r(b.level)]) } : {}),
      partials: a.partials.map((p) => [r(p.amp), r(p.decay1), r(p.decay2), Number(p.mix.toFixed(2))]),
    })),
  };
}

/** The most partials a live measured voice plays: the strongest ones carry nearly all the sound. */
export const LIVE_PARTIALS = 24;
/** Partials (strongest first) that get the piano's detuned unison strings when the note has them. */
export const LIVE_UNISON_PARTIALS = 6;
/**
 * The shortest fall to -60 dB a live partial may have. A loud partial that dies within a few
 * milliseconds is a click, not a tone, so faster decays (a model's fastest, or a derived model's
 * sharpened ones) are held to this.
 */
export const LIVE_MIN_DECAY = 0.04;

/** One oscillator of a live measured voice: its pitch and its two fading stages. */
export interface LiveOscillator {
  hz: number;
  /** Starting levels of the early and late stage (already scaled by `MeasuredVoice.scale`). */
  early: number;
  late: number;
  /** Seconds each stage takes to fall 60 dB. */
  earlyDecay: number;
  lateDecay: number;
}

/**
 * How a measured note plays live: oscillators straight from the model's numbers, each with two
 * fading stages, plus the hammer or pluck knock. The audio thread generates it like any other
 * synth voice, so nothing is rendered ahead in JavaScript and nothing is cached as audio. Levels
 * are scaled so the note peaks where its rendered version (`measuredSamples`) does.
 */
export interface MeasuredVoice {
  oscillators: LiveOscillator[];
  hammer: { level: number; hz: number; decay: number };
  noise: { bands: NoiseBand[]; layer: NoiseLayer } | null;
}

export function measuredVoice(sampleRate: number, midi: number, velocity: number, model: MeasuredModel): MeasuredVoice {
  const anchor = measuredAnchorAt(model, midi, velocity);
  const f0 = 440 * 2 ** ((midi - 69) / 12) * 2 ** (anchor.cents / 1200);
  const strings = model.unison === false ? 1 : pianoStrings(midi);
  const nyquist = Math.min(TOP_HZ, sampleRate * 0.45);
  const audible = anchor.partials
    .map((p, i) => ({ p, n: i + 1, hz: f0 * partialRatio(anchor, i + 1) }))
    .filter(({ p, hz }) => p.amp > 0.0005 && hz < nyquist)
    .sort((a, b) => b.p.amp - a.p.amp)
    .slice(0, LIVE_PARTIALS);
  const oscillators: LiveOscillator[] = [];
  audible.forEach(({ p, hz }, rank) => {
    const detuned = strings > 1 && rank < LIVE_UNISON_PARTIALS && p.amp * OUTER_STRING_LEVEL > 0.003;
    const count = detuned ? strings : 1;
    for (let s = 0; s < count; s += 1) {
      const offset = count === 1 ? 0 : (s / (count - 1) - 0.5) * anchor.beat;
      const share = detuned ? stringShare(strings, s) : 1;
      oscillators.push({
        hz: hz * 2 ** (offset / 1200),
        early: p.amp * (1 - p.mix) * share,
        late: p.amp * p.mix * share,
        earlyDecay: Math.max(LIVE_MIN_DECAY, p.decay1),
        lateDecay: Math.max(LIVE_MIN_DECAY, p.decay2),
      });
    }
  });
  // Peak-normalise like measuredSamples: render only the first 50 ms (a struck or plucked note
  // peaks at once) with the same phases, which costs a fraction of a millisecond.
  const random = seededNoise(29 + midi);
  const length = Math.ceil(0.05 * sampleRate);
  const out = new Float64Array(length);
  const rise = Math.max(1, Math.round(0.002 * sampleRate));
  for (const o of oscillators) {
    const phase = random() * 2 * Math.PI;
    const w = (2 * Math.PI * o.hz) / sampleRate;
    const k1 = Math.exp(-LN1000 / (o.earlyDecay * sampleRate));
    const k2 = Math.exp(-LN1000 / (o.lateDecay * sampleRate));
    let e1 = o.early;
    let e2 = o.late;
    for (let i = 0; i < length; i += 1) {
      out[i] += Math.sin(phase + w * i) * (e1 + e2) * (i < rise ? i / rise : 1);
      e1 *= k1;
      e2 *= k2;
    }
  }
  const knock = anchor.hammer.level * 4;
  if (anchor.noise) {
    // Render the same noise as measuredSamples over this 50 ms window, so the peak (and so the
    // note's level) is the same as the offline render's.
    const noise = noiseLayerSamples(anchor.noise, sampleRate, 29 + midi, Math.ceil(noiseLayerSeconds(anchor.noise) * sampleRate));
    for (let i = 0; i < noise.length && i < length; i += 1) out[i] += noise[i];
  }
  let peak = 0;
  for (let i = 0; i < length; i += 1) peak = Math.max(peak, Math.abs(out[i]));
  if (anchor.noise) {
    const scale = 1 / Math.max(peak, 1e-9);
    const bands = noiseBands(anchor.noise, sampleRate).map((band) => ({ ...band, gain: band.gain * scale }));
    return {
      oscillators: oscillators.map((o) => ({ ...o, early: o.early * scale, late: o.late * scale })),
      hammer: { level: 0, hz: Math.min(anchor.hammer.hz, nyquist), decay: Math.max(0.002, anchor.hammer.decay) },
      noise: {
        bands,
        layer: { bands: anchor.noise.bands.map((b) => ({ ...b, level: b.level * scale })) },
      },
    };
  }
  peak = Math.max(peak, 1e-9) + knock * 0.5;
  const scale = 1 / peak;
  return {
    oscillators: oscillators.map((o) => ({ ...o, early: o.early * scale, late: o.late * scale })),
    hammer: { level: knock * scale, hz: Math.min(anchor.hammer.hz, nyquist), decay: Math.max(0.002, anchor.hammer.decay) },
    noise: null,
  };
}
