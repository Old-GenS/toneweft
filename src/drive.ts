// Distortion, for music instruments and sound effects alike.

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

const curves = new Map<number, Float32Array<ArrayBuffer>>();

/** A shaper that distorts what goes through it, from 0 (barely) to 1 (hard). */
export function driveNode(ctx: BaseAudioContext, amount: number): WaveShaperNode {
  const shaper = ctx.createWaveShaper();
  shaper.oversample = '2x';
  let curve = curves.get(amount);
  if (!curve) curves.set(amount, (curve = driveCurve(amount)));
  shaper.curve = curve;
  return shaper;
}
