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
    this.noise = null;
    const noise = opts.noise;
    if (noise && noise.bands && noise.bands.length > 0) {
      const seed = noise.seed >>> 0;
      // Each band has its own envelope (attack, decay) and its own LCG stream (seed + j), the same
      // as noiseLayerSamples, so the worklet plays the same samples as the offline render.
      const bands = [];
      for (let j = 0; j < noise.bands.length; j += 1) {
        const band = noise.bands[j];
        const attack = Math.max(0.0015, typeof band.attack === 'number' ? band.attack : 0.0015);
        const decay = Math.max(0.001, typeof band.decay === 'number' ? band.decay : 0.001);
        // Same length as noiseLayerSamples: attack + 1.2 x decay.
        const left = Math.ceil((attack + decay * 1.2) * rate);
        if (left <= 0) continue;
        bands.push({
          b0: band.b0,
          b1: band.b1,
          b2: band.b2,
          a1: band.a1,
          a2: band.a2,
          gain: band.gain,
          x1: 0,
          x2: 0,
          y1: 0,
          y2: 0,
          state: (seed + (typeof band.index === 'number' ? band.index : j)) >>> 0,
          attackSamples: Math.max(1, Math.round(attack * rate)),
          k: Math.exp(-LN1000 / (decay * rate)),
          env: 1,
          left,
        });
      }
      if (bands.length > 0) this.noise = { bands };
    }
    this.port.onmessage = (event) => {
      const message = event.data;
      if (message && typeof message.stop === 'number') this.end = Math.min(this.end, message.stop);
    };
  }

  process(inputs, outputs, parameters) {
    const channels = outputs[0];
    const out = channels && channels[0];
    if (!out) return false;
    for (let i = 0; i < out.length; i += 1) out[i] = 0;
    if (currentTime >= this.end) return false;

    const rate = this.rate;
    const params = parameters.detune;
    const detune = params && params.length > 0 ? params[0] : 0;
    const scale = 2 ** (detune / 1200);
    const partials = this.partials;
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

    const blockStart = Math.round(currentTime * rate);
    const endSample = this.end * rate;
    const knock = this.knock;
    const noise = this.noise;
    for (let i = 0; i < out.length; i += 1) {
      const index = blockStart + i;
      if (index < this.startSample) continue;
      if (index >= endSample) break;
      const local = index - this.startSample;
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
      if (noise) {
        for (let b = 0; b < noise.bands.length; b += 1) {
          const band = noise.bands[b];
          if (local >= band.left) continue;
          band.state = (band.state * 1664525 + 1013904223) % 4294967296;
          const x = (band.state / 4294967296) * 2 - 1;
          const y = band.b0 * x + band.b1 * band.x1 + band.b2 * band.x2 - band.a1 * band.y1 - band.a2 * band.y2;
          band.x2 = band.x1;
          band.x1 = x;
          band.y2 = band.y1;
          band.y1 = y;
          let env;
          if (local < band.attackSamples) env = local / band.attackSamples;
          else {
            env = band.env;
            band.env *= band.k;
          }
          value += y * band.gain * env;
        }
      }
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
