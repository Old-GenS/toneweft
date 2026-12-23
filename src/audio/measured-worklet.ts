// AudioWorklet processors for measured instruments. The voice bank (below) is what the Engine
// plays measured tracks through: one node per track holding every voice, so no per-note nodes are
// built. The single-note processor written first stays for patches that need a native drive/mix
// chain (the driven guitars, pick-bass) and for direct playSynth calls in an OfflineAudioContext.
// Both build a note from sine partials with two fading stages each plus the hammer or pluck knock;
// the oscillator path in voices.ts remains the fallback for contexts without `audioWorklet` and
// for notes booked before the module has loaded.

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
    // Gating waits for the attack to finish: while the amp envelope is still rising, a partial's
    // level times the envelope can dip below the gate on its way up to an audible level.
    this.attackSamples = this.env ? Math.max(0, Math.round(this.env.attack * rate)) : 0;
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
      if (lastLocal >= this.riseSamples && lastLocal >= this.attackSamples) {
        for (let p = partials.length - 1; p >= 0; p -= 1) {
          const partial = partials[p];
          if ((partial.early * partial.e1 + partial.late * partial.e2) * env < GATE) partials.splice(p, 1);
        }
      }
      if (this.knock && lastLocal >= this.knockRiseSamples && lastLocal >= this.attackSamples) {
        if (this.knock.level * this.knock.env * env < GATE) this.knock = null;
      }
      if (partials.length === 0 && !this.knock) return false;
    }
    return true;
  }
}

registerProcessor('toneweft-measured-note', ToneweftMeasuredNote);
`;

/**
 * The voice-bank processor: one AudioWorkletNode per measured track holds every voice on that
 * track. A voice runs the partial synthesis of the single-note processor plus the amp envelope,
 * release, cut fade, pitch bends/vibrato and lowpass filter in JS here, so no per-note nodes are
 * built. Voices arrive by message (live) or in `processorOptions.schedule` (offline: port messages
 * are not delivered reliably before an offline render starts).
 */
export const MEASURED_BANK_PROCESSOR = 'toneweft-measured-bank';

/** One voice record handed to the bank (positions of `start` and `stopAt` are context seconds). */
export interface BankVoiceRecord {
  /** Live only: unique voice id for stop messages. */
  id?: number;
  /** Index into the bank's plan templates. */
  plan?: number;
  seed: number;
  start: number;
  gain: number;
  attack: number;
  /** Seconds after the note start when the release begins (max(duration, attack)). */
  relAt: number;
  filterStart: number | null;
  bends: { time: number; value: number; ramp: boolean }[] | null;
  stopAt: number | null;
}

/** Fixed per-bank patch settings, read once by the processor. */
export interface BankConfig {
  decayTau: number;
  sustain: number;
  releaseTau: number;
  /** release × 2 + 0.05: how long after the release start the voice may run. */
  releaseEnd: number;
  level: number;
  vibrato: { rate: number; cents: number; delay: number } | null;
  filter: { hz: number; q: number; tau: number } | null;
}

/** A plan template: the partials and knock of one measured note (numbers only). */
export interface BankPlanTemplate {
  partials: { hz: number; early: number; late: number; earlyDecay: number; lateDecay: number }[];
  knock: { level: number; hz: number; decay: number } | null;
}

export const MEASURED_BANK_SOURCE = `
{
const LN1000 = Math.log(1000);
const GATE = 1e-3;
const STOP_FADE = 0.03;
const TWO_PI = 2 * Math.PI;

class ToneweftMeasuredBank extends AudioWorkletProcessor {
  constructor(options) {
    super(options);
    const opts = (options && options.processorOptions) || {};
    const rate = opts.sampleRate || sampleRate;
    this.rate = rate;
    const config = opts.config || {};
    this.decayTau = Math.max(0.001, config.decayTau || 0.001);
    this.sustain = typeof config.sustain === 'number' ? config.sustain : 1;
    this.releaseTau = Math.max(0.001, config.releaseTau || 0.001);
    this.releaseEnd = typeof config.releaseEnd === 'number' ? config.releaseEnd : 0.05;
    this.level = typeof config.level === 'number' ? config.level : 1;
    this.vibrato = config.vibrato || null;
    if (config.filter) {
      const tau = Math.max(0.001, config.filter.tau || 0.001);
      this.filter = { hz: config.filter.hz, q: config.filter.q, tau, fDecayK: Math.exp(-1 / (tau * rate)) };
    } else {
      this.filter = null;
    }
    this.invTwoQ = this.filter ? 1 / (2 * 10 ** (this.filter.q / 20)) : 0;
    this.decayK = Math.exp(-1 / (this.decayTau * rate));
    this.releaseK = Math.exp(-1 / (this.releaseTau * rate));
    this.riseSamples = Math.max(1, Math.round(0.002 * rate));
    this.knockRiseSamples = Math.max(1, Math.round(0.0015 * rate));
    this.cutSamples = Math.max(1, Math.round(STOP_FADE * rate));
    this.plans = [];
    this.voices = [];
    this.pool = [];
    this.schedule = [];
    this.scheduleIndex = 0;
    this.closed = false;
    if (opts.plans) for (let i = 0; i < opts.plans.length; i += 1) this.plans[i] = this.makePlan(opts.plans[i]);
    if (opts.schedule) {
      for (const record of opts.schedule) this.schedule.push(this.prepareRecord(record));
      this.schedule.sort((a, b) => a.startSample - b.startSample);
    }
    this.port.onmessage = (event) => {
      const message = event.data;
      if (!message) return;
      if (message.type === 'plan') this.plans[message.id] = this.makePlan(message.plan);
      else if (message.type === 'start') this.addVoice(this.prepareRecord(message.voice));
      else if (message.type === 'stop') this.stopVoice(message.id, message.at);
      else if (message.type === 'dispose') {
        // A disconnected node still has process() called on it until the processor returns false.
        this.closed = true;
        this.plans = [];
        this.voices = [];
        this.pool = [];
        this.schedule = [];
        this.scheduleIndex = 0;
        this.port.onmessage = null;
      }
    };
  }

  makePlan(plan) {
    const rate = this.rate;
    const partials = (plan.partials || []).map((p) => ({
      w0: (TWO_PI * p.hz) / rate,
      early: p.early,
      late: p.late,
      k1: Math.exp(-LN1000 / (Math.max(0.001, p.earlyDecay) * rate)),
      k2: Math.exp(-LN1000 / (Math.max(0.001, p.lateDecay) * rate)),
    }));
    let knock = null;
    if (plan.knock && plan.knock.level > 0) {
      knock = {
        level: plan.knock.level,
        k: Math.exp(-LN1000 / (Math.max(0.001, plan.knock.decay) * rate)),
        a: Math.exp((-TWO_PI * Math.min(plan.knock.hz, rate * 0.45)) / rate),
      };
    }
    return { partials, knock };
  }

  prepareRecord(record) {
    const rate = this.rate;
    return {
      id: record.id,
      plan: record.plan,
      seed: (record.seed || 0) >>> 0,
      start: record.start,
      startSample: Math.round(record.start * rate),
      gain: record.gain,
      attack: Math.max(0, record.attack || 0),
      relAt: record.relAt,
      filterStart: typeof record.filterStart === 'number' ? record.filterStart : null,
      bends: record.bends && record.bends.length ? record.bends : null,
      stopSample: typeof record.stopAt === 'number' ? Math.round(record.stopAt * rate) : Infinity,
    };
  }

  bendValue(events, t) {
    if (t <= 0) return events[0].value;
    let prevT = events[0].time;
    let prevV = events[0].value;
    for (let i = 1; i < events.length; i += 1) {
      const e = events[i];
      if (e.ramp) {
        if (t <= e.time) {
          const span = e.time - prevT;
          if (span <= 0) return e.value;
          return prevV + (e.value - prevV) * ((t - prevT) / span);
        }
        prevT = e.time;
        prevV = e.value;
      } else {
        if (t < e.time) return prevV;
        prevT = e.time;
        prevV = e.value;
      }
    }
    return prevV;
  }

  updateStop(voice) {
    if (voice.stopSample === Infinity) {
      voice.cutLocal = Infinity;
      voice.endSample = voice.naturalEndSample;
    } else {
      voice.cutLocal = voice.stopSample - voice.startSample;
      voice.endSample = Math.min(voice.naturalEndSample, voice.stopSample + this.cutSamples);
    }
  }

  addVoice(record) {
    const template = this.plans[record.plan];
    if (!template) return;
    const rate = this.rate;
    const voice = this.pool.pop() || {};
    voice.id = record.id;
    voice.startSample = record.startSample;
    voice.stopSample = record.stopSample;
    voice.gain = record.gain;
    voice.attackSamples = record.attack * rate;
    voice.relAtSamples = record.relAt * rate;
    voice.filterStart = record.filterStart;
    voice.bends = record.bends;
    const tp = template.partials;
    if (!voice.partials) voice.partials = [];
    for (let i = voice.partials.length; i < tp.length; i += 1) voice.partials.push({});
    voice.partialCount = tp.length;
    for (let i = 0; i < tp.length; i += 1) {
      const src = tp[i];
      const p = voice.partials[i];
      p.w0 = src.w0;
      p.early = src.early;
      p.late = src.late;
      p.k1 = src.k1;
      p.k2 = src.k2;
      p.w = NaN;
      p.c = 1;
      p.s = 0;
      p.re = 1;
      p.im = 0;
      p.e1 = 1;
      p.e2 = 1;
    }
    const kt = template.knock;
    if (kt) {
      const k = voice.knock || (voice.knock = {});
      k.level = kt.level;
      k.k = kt.k;
      k.a = kt.a;
      k.lp = 0;
      k.env = 1;
      k.state = record.seed >>> 0;
      voice.knockActive = true;
    } else {
      voice.knockActive = false;
    }
    voice.phase = 0;
    voice.decayFactor = 1;
    voice.relFactor = 1;
    voice.envLast = 0;
    voice.releaseLevel = this.sustain + (1 - this.sustain) * Math.exp(-Math.max(0, record.relAt - record.attack) / this.decayTau);
    if (this.filter && record.filterStart !== null) {
      const f = voice.filter || (voice.filter = {});
      f.z1 = 0;
      f.z2 = 0;
      f.init = false;
      f.static = false;
      f.factor = 1;
      f.cw = 0;
      f.sw = 0;
      f.b0 = 1;
      f.b1 = 0;
      f.b2 = 0;
      f.a1 = 0;
      f.a2 = 0;
      f.delta = record.filterStart - this.filter.hz;
      f.dwScale = (TWO_PI * f.delta) / rate;
      voice.filterActive = true;
    } else {
      voice.filterActive = false;
    }
    voice.naturalEndSample = Math.round((record.start + record.relAt + this.releaseEnd) * rate);
    voice.active = record.stopSample > record.startSample;
    this.updateStop(voice);
    if (voice.active) this.voices.push(voice);
    else this.pool.push(voice);
  }

  stopVoice(id, at) {
    const sample = Math.round(at * this.rate);
    for (const voice of this.voices) {
      if (voice.id !== id) continue;
      if (sample < voice.stopSample) {
        voice.stopSample = sample;
        this.updateStop(voice);
        if (voice.stopSample <= voice.startSample) voice.active = false;
      }
      return;
    }
  }

  process(inputs, outputs, parameters) {
    if (this.closed) return false;
    const channels = outputs[0];
    const out = channels && channels[0];
    if (!out) return false;
    const rate = this.rate;
    const length = out.length;
    out.fill(0);
    const blockStart = Math.round(currentTime * rate);
    const blockEnd = blockStart + length;
    const schedule = this.schedule;
    while (this.scheduleIndex < schedule.length && schedule[this.scheduleIndex].startSample < blockEnd) {
      this.addVoice(schedule[this.scheduleIndex]);
      this.scheduleIndex += 1;
    }
    const voices = this.voices;
    const riseSamples = this.riseSamples;
    const knockRiseSamples = this.knockRiseSamples;
    const sustain = this.sustain;
    const decayK = this.decayK;
    const releaseK = this.releaseK;
    const releaseTau = this.releaseTau;
    const vibrato = this.vibrato;
    const filter = this.filter;
    const invTwoQ = this.invTwoQ;
    const level = this.level;
    const cutScale = 1 / this.cutSamples;
    for (let v = voices.length - 1; v >= 0; v -= 1) {
      const voice = voices[v];
      if (!voice.active || voice.startSample >= voice.endSample || blockStart >= voice.endSample) {
        voices.splice(v, 1);
        voice.active = false;
        this.pool.push(voice);
        continue;
      }
      if (voice.startSample >= blockEnd) continue;
      const from = Math.max(0, voice.startSample - blockStart);
      const to = Math.min(length, voice.endSample - blockStart);
      if (from >= to) continue;
      const partials = voice.partials;
      let pCount = voice.partialCount;
      let cents = 0;
      const blockRel = (blockStart - voice.startSample) / rate;
      if (voice.bends) cents += this.bendValue(voice.bends, blockRel);
      if (vibrato && blockRel >= vibrato.delay) {
        const depth = vibrato.cents * Math.min(1, (blockRel - vibrato.delay) / 0.2);
        if (depth > 0) cents += depth * Math.sin(TWO_PI * vibrato.rate * blockRel);
      }
      const scale = 2 ** (cents / 1200);
      for (let p = 0; p < pCount; p += 1) {
        const partial = partials[p];
        const want = partial.w0 * scale;
        if (partial.w !== want) {
          partial.w = want;
          partial.c = Math.cos(want);
          partial.s = Math.sin(want);
        }
      }
      const attackSamples = voice.attackSamples;
      const relAtSamples = voice.relAtSamples;
      const cutLocal = voice.cutLocal;
      const knockOn = voice.knockActive;
      const knock = voice.knock;
      const releaseLevel = voice.releaseLevel;
      const gain = voice.gain;
      let phase = voice.phase;
      let decayFactor = voice.decayFactor;
      let relFactor = voice.relFactor;
      let envLast = voice.envLast;
      let lastLocal = -1;
      const filtOn = voice.filterActive;
      const f = voice.filter;
      for (let i = from; i < to; i += 1) {
        const local = blockStart + i - voice.startSample;
        lastLocal = local;
        const rising = local < riseSamples;
        const ramp = rising ? local / riseSamples : 1;
        let sum = 0;
        for (let p = 0; p < pCount; p += 1) {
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
        if (knockOn) {
          knock.state = (knock.state * 1664525 + 1013904223) % 4294967296;
          const noise = (knock.state / 4294967296) * 2 - 1;
          knock.lp = (1 - knock.a) * noise + knock.a * knock.lp;
          let kenv;
          if (local < knockRiseSamples) kenv = (knock.level * local) / knockRiseSamples;
          else {
            kenv = knock.level * knock.env;
            knock.env *= knock.k;
          }
          value += knock.lp * kenv;
        }
        value *= level;
        if (filtOn) {
          if (!f.init) {
            f.init = true;
            f.factor = 1;
            const w0 = (TWO_PI * voice.filterStart) / rate;
            f.cw = Math.cos(w0);
            f.sw = Math.sin(w0);
            f.static = f.delta === 0;
            const alpha = f.sw * invTwoQ;
            const a0 = 1 + alpha;
            f.b0 = ((1 - f.cw) * 0.5) / a0;
            f.b1 = (1 - f.cw) / a0;
            f.b2 = f.b0;
            f.a1 = (-2 * f.cw) / a0;
            f.a2 = (1 - alpha) / a0;
          } else if (!f.static) {
            const prev = f.factor;
            f.factor *= filter.fDecayK;
            const dw = f.dwScale * (f.factor - prev);
            const cdw = 1 - dw * dw * 0.5;
            const sdw = dw - (dw * dw * dw) / 6;
            const ncx = f.cw * cdw - f.sw * sdw;
            const nsx = f.sw * cdw + f.cw * sdw;
            f.cw = ncx;
            f.sw = nsx;
            if (Math.abs(f.delta * f.factor) < 0.01) f.static = true;
            const alpha = f.sw * invTwoQ;
            const a0 = 1 + alpha;
            f.b0 = ((1 - f.cw) * 0.5) / a0;
            f.b1 = (1 - f.cw) / a0;
            f.b2 = f.b0;
            f.a1 = (-2 * f.cw) / a0;
            f.a2 = (1 - alpha) / a0;
          }
          const x = value;
          const y = f.b0 * x + f.z1;
          f.z1 = f.b1 * x - f.a1 * y + f.z2;
          f.z2 = f.b2 * x - f.a2 * y;
          value = y;
        }
        let envRel;
        if (local < attackSamples) {
          envRel = attackSamples > 0 ? local / attackSamples : 1;
        } else if (local < relAtSamples) {
          if (sustain === 1) envRel = 1;
          else {
            envRel = sustain + (1 - sustain) * decayFactor;
            decayFactor *= decayK;
          }
        } else {
          if (phase < 2) {
            phase = 2;
            relFactor = Math.exp(-((local - relAtSamples) / rate) / releaseTau);
          }
          envRel = releaseLevel * relFactor;
          relFactor *= releaseK;
        }
        if (local >= cutLocal) envRel *= Math.max(0, 1 - (local - cutLocal) * cutScale);
        envLast = envRel;
        out[i] += value * envRel * gain;
      }
      voice.phase = phase;
      voice.decayFactor = decayFactor;
      voice.relFactor = relFactor;
      voice.envLast = envLast;
      if (lastLocal >= 0) {
        if (lastLocal >= riseSamples && lastLocal >= attackSamples) {
          for (let p = pCount - 1; p >= 0; p -= 1) {
            const partial = partials[p];
            if ((partial.early * partial.e1 + partial.late * partial.e2) * envLast < GATE) {
              pCount -= 1;
              if (p !== pCount) {
                // Swap, don't copy: the slots are reused when the voice comes back from the pool.
                const dropped = partials[p];
                partials[p] = partials[pCount];
                partials[pCount] = dropped;
              }
            }
          }
        }
        if (voice.knockActive && lastLocal >= knockRiseSamples && lastLocal >= attackSamples) {
          if (voice.knock.level * voice.knock.env * envLast < GATE) voice.knockActive = false;
        }
        voice.partialCount = pCount;
        if (pCount === 0 && !voice.knockActive) voice.active = false;
      }
    }
    return true;
  }
}

registerProcessor('toneweft-measured-bank', ToneweftMeasuredBank);
}
`;

/**
 * The scheduler clock: a tiny processor whose `process()` runs on the audio thread every render
 * quantum, so it keeps firing when Chromium throttles timers in a hidden/minimized page (the
 * measured voice bank and other AudioWorklet processors load in the same module).
 */
export const TICKER_PROCESSOR = 'toneweft-ticker';

export const TICKER_SOURCE = `
{
class ToneweftTicker extends AudioWorkletProcessor {
  constructor(options) {
    super(options);
    const opts = (options && options.processorOptions) || {};
    const rate = opts.sampleRate || sampleRate;
    const seconds = typeof opts.interval === 'number' && opts.interval > 0 ? opts.interval : 0.025;
    this.blocksPerTick = Math.max(1, Math.round((seconds * rate) / 128));
    this.blocks = 0;
    this.stopped = false;
    this.port.onmessage = (event) => {
      const message = event.data;
      if (message && message.type === 'stop') {
        this.stopped = true;
        this.port.onmessage = null;
      }
    };
  }
  process(inputs, outputs) {
    if (this.stopped) return false;
    const out = outputs[0] && outputs[0][0];
    if (out) out.fill(0);
    this.blocks += 1;
    if (this.blocks >= this.blocksPerTick) {
      this.blocks = 0;
      this.port.postMessage(0);
    }
    return true;
  }
}
registerProcessor('toneweft-ticker', ToneweftTicker);
}
`;

/**
 * What the Engine logs, once per page, when the worklet cannot be used. An insecure page is the
 * usual cause and has its own fix; anything else is an old browser or a blocked `blob:` module.
 */
export function workletFallbackMessage(secure: boolean): string {
  const cause = secure
    ? 'AudioWorklet is unavailable here (an old browser, or a Content-Security-Policy that blocks blob: scripts)'
    : 'AudioWorklet needs a secure page: open this one over HTTPS or on localhost';
  return `toneweft: ${cause}. Music still plays, but measured instruments use far more CPU and notes are scheduled from the main thread.`;
}

let workletFallbackWarned = false;

/** Logs `workletFallbackMessage` the first time it is called on a page. */
export function warnWorkletFallback(): void {
  if (workletFallbackWarned) return;
  workletFallbackWarned = true;
  console.warn(workletFallbackMessage(globalThis.isSecureContext !== false));
}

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
    const url = URL.createObjectURL(new Blob([`${MEASURED_WORKLET_SOURCE}\n${MEASURED_BANK_SOURCE}\n${TICKER_SOURCE}`], { type: 'application/javascript' }));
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
