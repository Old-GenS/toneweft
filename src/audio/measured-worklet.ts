// The measured-instrument note as one AudioWorkletNode: a bank of sine partials with two fading
// stages each, plus the hammer or pluck knock. One node per note instead of an oscillator per
// partial, so the audio thread does far less work; the oscillator path in voices.ts stays as the
// fallback for contexts without `audioWorklet` and for notes booked before the module has loaded.

/** The processor name the worklet source registers. */
export const MEASURED_PROCESSOR = 'toneweft-measured-note';

/**
 * The processor's full source, as plain JavaScript with no imports: it is loaded from a Blob URL
 * into the AudioWorkletGlobalScope. Keep it ES2020 and free of TypeScript syntax.
 */
export const MEASURED_WORKLET_SOURCE = `
const LN1000 = Math.log(1000);
// Partials and the knock are dropped once their audible contribution falls below this level
// relative to the note's peak (-60 dB): inaudible, so gating them changes no sound.
const GATE = 1e-3;

class ToneweftMeasuredNote extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{
      name: 'detune',
      defaultValue: 0,
      minValue: -12000,
      maxValue: 12000,
      // One value per 128-sample block; bends and vibrato move at most that often.
      automationRate: 'k-rate',
    }];
  }

  constructor(options) {
    super(options);
    const opts = (options && options.processorOptions) || {};
    const rate = opts.sampleRate || sampleRate;
    this.rate = rate;
    this.startSample = Math.round((typeof opts.start === 'number' ? opts.start : 0) * rate);
    this.end = typeof opts.end === 'number' ? opts.end : Infinity;
    this.riseSamples = Math.max(1, Math.round((typeof opts.rise === 'number' ? opts.rise : 0.002) * rate));
    this.partials = (opts.partials || []).map((p) => ({
      hz: p.hz,
      w0: (2 * Math.PI * p.hz) / rate,
      w: NaN,
      c: 1,
      s: 0,
      re: 1,
      im: 0,
      early: p.early,
      late: p.late,
      // A decay is the fall to -60 dB: k = exp(-ln 1000 / (decay * sampleRate)).
      k1: Math.exp(-LN1000 / (Math.max(0.001, p.earlyDecay) * rate)),
      k2: Math.exp(-LN1000 / (Math.max(0.001, p.lateDecay) * rate)),
      e1: 1,
      e2: 1,
    }));
    // The voice's amp envelope follows this processor (attack, decay/sustain, and the release the
    // engine starts at relAt). Its relative level is used only to tell when output is inaudible;
    // the native envelope still shapes the sound.
    this.env = null;
    const env = opts.env;
    if (env) {
      const attack = Math.max(0, env.attack || 0);
      const decayTau = Math.max(0.001, env.decayTau || 0.001);
      const sustain = typeof env.sustain === 'number' ? env.sustain : 1;
      const releaseAt = typeof env.releaseAt === 'number' ? env.releaseAt : Infinity;
      const releaseTau = Math.max(0.001, env.releaseTau || 0.001);
      const releaseLevel = attack > 0 && releaseAt < attack
        ? releaseAt / attack
        : sustain + (1 - sustain) * Math.exp(-Math.max(0, releaseAt - attack) / decayTau);
      this.env = { attack, decayTau, sustain, releaseAt, releaseTau, releaseLevel };
    }
    this.knockRiseSamples = Math.max(1, Math.round(0.0015 * rate));
    this.knock = null;
    const knock = opts.knock;
    if (knock && knock.level > 0) {
      const nyquist = rate * 0.45;
      this.knock = {
        level: knock.level,
        k: Math.exp(-LN1000 / (Math.max(0.001, knock.decay) * rate)),
        a: Math.exp((-2 * Math.PI * Math.min(knock.hz, nyquist)) / rate),
        lp: 0,
        env: 1,
        state: (knock.seed >>> 0),
      };
    }
    this.port.onmessage = (event) => {
      const message = event.data;
      if (message && typeof message.stop === 'number') this.end = Math.min(this.end, message.stop);
    };
  }

  envAt(time) {
    const env = this.env;
    if (!env) return 1;
    if (time >= env.releaseAt) return env.releaseLevel * Math.exp(-(time - env.releaseAt) / env.releaseTau);
    if (time < env.attack) return env.attack > 0 ? time / env.attack : 1;
    return env.sustain + (1 - env.sustain) * Math.exp(-(time - env.attack) / env.decayTau);
  }

  process(inputs, outputs, parameters) {
    const channels = outputs[0];
    const out = channels && channels[0];
    if (!out) return false;
    const length = out.length;
    out.fill(0);
    if (currentTime >= this.end) return false;

    const rate = this.rate;
    const blockStart = Math.round(currentTime * rate);
    // Blocks wholly before the note starts (the booking lead) stay silent without walking samples.
    if (blockStart + length <= this.startSample) return true;

    const partials = this.partials;
    if (partials.length > 0) {
      const params = parameters.detune;
      const detune = params && params.length > 0 ? params[0] : 0;
      const scale = 2 ** (detune / 1200);
      // Refresh each partial's rotation only when its frequency moves, so a steady note runs on
      // two multiplies and two adds per sample per partial, with no Math.sin in the inner loop.
      for (let p = 0; p < partials.length; p += 1) {
        const partial = partials[p];
        const want = partial.w0 * scale;
        if (partial.w !== want) {
          partial.w = want;
          partial.c = Math.cos(want);
          partial.s = Math.sin(want);
        }
      }
    }

    const endSample = this.end * rate;
    const knock = this.knock;
    let lastLocal = -1;
    for (let i = 0; i < length; i += 1) {
      const index = blockStart + i;
      if (index < this.startSample) continue;
      if (index >= endSample) break;
      const local = index - this.startSample;
      lastLocal = local;
      const rising = local < this.riseSamples;
      const ramp = rising ? local / this.riseSamples : 1;
      let sum = 0;
      for (let p = 0; p < partials.length; p += 1) {
        const partial = partials[p];
        const amp = rising ? partial.early + partial.late : partial.early * partial.e1 + partial.late * partial.e2;
        sum += partial.im * amp;
        const re = partial.re * partial.c - partial.im * partial.s;
        const im = partial.re * partial.s + partial.im * partial.c;
        partial.re = re;
        partial.im = im;
        if (!rising) {
          partial.e1 *= partial.k1;
          partial.e2 *= partial.k2;
        }
      }
      let value = sum * ramp;
      if (knock) {
        // The same LCG as src/audio/noise.ts, so a note's knock is deterministic.
        knock.state = (knock.state * 1664525 + 1013904223) % 4294967296;
        const noise = (knock.state / 4294967296) * 2 - 1;
        knock.lp = (1 - knock.a) * noise + knock.a * knock.lp;
        let env;
        if (local < this.knockRiseSamples) env = (knock.level * local) / this.knockRiseSamples;
        else {
          env = knock.level * knock.env;
          knock.env *= knock.k;
        }
        value += knock.lp * env;
      }
      out[i] = value;
    }

    // Drop each partial (and the knock) once its level through the voice's amp envelope is
    // inaudible, and retire the processor when nothing is left: decayed or released tails stop
    // paying for partial math instead of running to the booked end.
    if (lastLocal >= 0) {
      const env = this.envAt((lastLocal + 1) / rate);
      if (lastLocal >= this.riseSamples) {
        for (let p = partials.length - 1; p >= 0; p -= 1) {
          const partial = partials[p];
          if ((partial.early * partial.e1 + partial.late * partial.e2) * env < GATE) partials.splice(p, 1);
        }
      }
      if (this.knock && lastLocal >= this.knockRiseSamples) {
        if (this.knock.level * this.knock.env * env < GATE) this.knock = null;
      }
      if (partials.length === 0 && !this.knock) return false;
    }
    return true;
  }
}

registerProcessor('toneweft-measured-note', ToneweftMeasuredNote);
`;

/** One load per context: the module registers its processor once in that context's scope. */
const MEASURED_WORKLET_LOADS = new WeakMap<BaseAudioContext, Promise<boolean>>();

/**
 * Loads the measured-note processor into `ctx`. Resolves false when the context has no
 * `audioWorklet` or loading fails; the caller then keeps the oscillator path. Cached per context.
 */
export function loadMeasuredWorklet(ctx: BaseAudioContext): Promise<boolean> {
  const cached = MEASURED_WORKLET_LOADS.get(ctx);
  if (cached) return cached;
  const audioWorklet = (ctx as BaseAudioContext & { audioWorklet?: AudioWorklet }).audioWorklet;
  if (!audioWorklet) {
    const missing = Promise.resolve(false);
    MEASURED_WORKLET_LOADS.set(ctx, missing);
    return missing;
  }
  const load = (async (): Promise<boolean> => {
    if (typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return false;
    }
    const url = URL.createObjectURL(new Blob([MEASURED_WORKLET_SOURCE], { type: 'application/javascript' }));
    try {
      await audioWorklet.addModule(url);
      return true;
    } catch {
      return false;
    } finally {
      URL.revokeObjectURL(url);
    }
  })();
  MEASURED_WORKLET_LOADS.set(ctx, load);
  return load;
}
