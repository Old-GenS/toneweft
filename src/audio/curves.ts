// Wave-shaping curves and gain helpers. Pure: no DOM, no audio.

export const SOFT_CLIP_KNEE = 0.85;
export const SOFT_CLIP_CEILING = 0.95;
export const SOFT_CLIP_POINTS = 4097;
export const CRUSH_STEPS = 24;
export const CRUSH_POINTS = 4097;
export const BEND_GLIDE = 0.1;

// Linear below the knee, then eases toward the ceiling. A WaveShaper holds the last curve value
// for any louder input, so this caps the output however much the limiter lets through.
export function softClipCurve(): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(SOFT_CLIP_POINTS);
  const headroom = SOFT_CLIP_CEILING - SOFT_CLIP_KNEE;
  for (let i = 0; i < curve.length; i += 1) {
    const input = (i / (curve.length - 1)) * 2 - 1;
    const level = Math.abs(input);
    const shaped =
      level <= SOFT_CLIP_KNEE
        ? level
        : SOFT_CLIP_KNEE + headroom * Math.tanh((level - SOFT_CLIP_KNEE) / headroom);
    curve[i] = Math.sign(input) * shaped;
  }
  return curve;
}

export function crushCurve(): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(CRUSH_POINTS);
  for (let i = 0; i < curve.length; i += 1) {
    const input = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.round(input * CRUSH_STEPS) / CRUSH_STEPS;
  }
  return curve;
}

// A bend glides for at most BEND_GLIDE seconds, and for half the time to the next bend point so two
// close bends still arrive in order. The floor keeps a ramp audible instead of a step.
export function bendGlide(segment: number): number {
  return Math.max(0.005, Math.min(BEND_GLIDE, segment / 2));
}

/**
 * The detune automation for one voice, relative to the note start. A bend point first holds the
 * previous value, then ramps to its target cents. A `glide` point (from `^^`) ramps over its own
 * length, cut to the segment; otherwise the usual short `bendGlide()` applies.
 */
export function bendRamp(
  bends: readonly { time: number; pitch: number; glide?: number }[],
  midi: number,
  duration: number,
  baseDetune: number,
): { time: number; value: number; ramp: boolean }[] {
  const events = [{ time: 0, value: baseDetune, ramp: false }];
  let previous = baseDetune;
  for (let index = 0; index < bends.length; index += 1) {
    const bend = bends[index];
    const next = bends[index + 1];
    const segment = (next ? next.time : duration) - bend.time;
    const glide =
      bend.glide === undefined
        ? bendGlide(segment)
        : Math.max(0.005, Math.min(bend.glide, segment));
    const value = (bend.pitch - midi) * 100 + baseDetune;
    events.push({ time: bend.time, value: previous, ramp: false });
    events.push({ time: bend.time + glide, value, ramp: true });
    previous = value;
  }
  return events;
}

/** A tanh drive curve, harder as `amount` rises. Odd-symmetric and normalised to -1..1. */
export function driveCurve(amount: number, samples = 1024): Float32Array<ArrayBuffer> {
  const clamped = Math.max(0, Math.min(1, amount));
  const k = 1 + clamped * 20;
  const curve = new Float32Array(samples);
  const normal = Math.tanh(k);
  for (let i = 0; i < samples; i += 1) {
    const input = (i / (samples - 1)) * 2 - 1;
    curve[i] = Math.tanh(k * input) / normal;
  }
  return curve;
}

/** The gain that undoes driveCurve's boost of quiet signals (its slope at zero is k / tanh(k)). */
export function driveMakeup(amount: number): number {
  const k = 1 + Math.max(0, Math.min(1, amount)) * 20;
  return Math.tanh(k) / k;
}

/** Fourier coefficients of a pulse wave with the given duty cycle. */
export function pulseCoefficients(
  duty: number,
  harmonics: number,
): { real: Float32Array<ArrayBuffer>; imag: Float32Array<ArrayBuffer> } {
  const real = new Float32Array(harmonics + 1);
  const imag = new Float32Array(harmonics + 1);
  for (let n = 1; n <= harmonics; n += 1) {
    imag[n] = (2 / (n * Math.PI)) * Math.sin(n * Math.PI * duty);
  }
  return { real, imag };
}

export function velocityGain(velocity: number): number {
  return (velocity / 127) ** 1.6;
}

/** The filter envelope peak with optional velocity-to-filter. At velFilter 0 the envelope is
 *  unchanged; at 1 a soft note gets no sweep and a hard note gets the full envAmount. */
export function velocityFilterAmount(envAmount: number, velocity: number, velFilter = 0): number {
  const vel = Math.max(0, Math.min(1, velocity / 127));
  const depth = Math.max(0, Math.min(1, velFilter));
  return 1 + (envAmount - 1) * (1 - depth * (1 - vel));
}

export function noteGain(patchGain: number, velocity: number, chordSize: number): number {
  return (patchGain * velocityGain(velocity)) / Math.sqrt(Math.max(1, chordSize));
}

/** The FM index at its peak and at its floor for a note, from the patch's fm settings. */
export function fmIndex(
  fm: { index: number; sustain?: number; velocity?: number },
  velocity: number,
): { peak: number; floor: number } {
  const amount = Math.max(0, Math.min(1, fm.velocity ?? 0));
  const peak = fm.index * (1 - amount + amount * (velocity / 127));
  const floor = peak * (fm.sustain ?? 0.05);
  return { peak, floor };
}

export const MIN_ATTACK = 0.003;
export const MAX_LOW_ATTACK = 0.012;

// A fade-in much shorter than one wave cycle clicks, and low notes have long cycles. So the attack
// is at least half a cycle (3 ms to 12 ms), and a patch's own longer attack is kept.
export function attackTime(patchAttack: number, freq: number): number {
  const halfCycle = 0.5 / freq;
  return Math.max(patchAttack, Math.min(MAX_LOW_ATTACK, Math.max(MIN_ATTACK, halfCycle)));
}

/** Below this an oscillator is felt as rumble, not heard, and only eats headroom. */
export const MIN_OSC_HZ = 30;

/** Whether an oscillator at `octave` above (or below) a note at `freq` is worth playing. */
export function audibleOsc(freq: number, octave: number): boolean {
  return freq * 2 ** octave >= MIN_OSC_HZ;
}

/**
 * A loopable bed of air: soft pink-ish noise, darkened, that swells and settles twice over its
 * length (two whole cycles, so the loop seam stays at the same level). Like wind or distant rain.
 */
export function airSamples(
  length: number,
  sampleRate: number,
  random: () => number,
): Float32Array<ArrayBuffer> {
  const samples = new Float32Array(length);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let low = 0;
  const smooth = Math.exp((-2 * Math.PI * 1200) / sampleRate);
  for (let i = 0; i < length; i += 1) {
    const white = random() * 2 - 1;
    b0 = 0.99765 * b0 + white * 0.099046;
    b1 = 0.963 * b1 + white * 0.2965164;
    b2 = 0.57 * b2 + white * 1.0526913;
    const pink = (b0 + b1 + b2 + white * 0.1848) * 0.19;
    low = low * smooth + pink * (1 - smooth);
    const phase = (i / length) * 2 * Math.PI;
    const swell = 0.6 + 0.3 * Math.sin(2 * phase) + 0.1 * Math.sin(6 * phase);
    samples[i] = low * swell * 0.35;
  }
  return samples;
}

/** A loopable vinyl bed: faint hiss plus sparse clicks of random size. */
export function crackleSamples(
  length: number,
  sampleRate: number,
  random: () => number,
): Float32Array<ArrayBuffer> {
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i += 1) samples[i] = (random() * 2 - 1) * 0.015;

  const clickCount = Math.round((7 * length) / sampleRate);
  const burstLength = Math.round(sampleRate * 0.002);
  for (let click = 0; click < clickCount; click += 1) {
    const start = Math.floor(random() * length);
    const amplitude = 0.25 + random() * 0.75;
    const sign = random() < 0.5 ? -1 : 1;
    for (let offset = 0; offset < burstLength; offset += 1) {
      const index = start + offset;
      if (index >= length) break;
      samples[index] += sign * amplitude * (1 - offset / burstLength);
    }
  }

  for (let i = 0; i < length; i += 1) {
    samples[i] = Math.max(-1, Math.min(1, samples[i]));
  }
  return samples;
}
