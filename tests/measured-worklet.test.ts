/// <reference types="node" />
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { MEASURED_BANK_PROCESSOR, MEASURED_BANK_SOURCE, MEASURED_PROCESSOR, MEASURED_WORKLET_SOURCE, TICKER_PROCESSOR, TICKER_SOURCE, workletFallbackMessage } from '../src/audio/measured-worklet';

const RATE = 48000;
const BLOCK = 128;

interface Port {
  onmessage: ((event: {
    data: { stop?: number; type?: string; id?: number; at?: number; voice?: unknown; plan?: unknown };
  }) => void) | null;
}

interface Processor {
  port: Port;
  process(inputs: unknown[], outputs: Float32Array[][], parameters: Record<string, Float32Array>): boolean;
}

type ProcessorConstructor = new (options: unknown) => Processor;

/** Creates a processor and returns it with the sandbox whose currentTime drives it. */
function createProcessor(processorOptions: Record<string, unknown>): {
  processor: Processor;
  setTime: (time: number) => void;
} {
  let registered: ProcessorConstructor | null = null;
  const sandbox = createContext({
    AudioWorkletProcessor: class {
      port: Port = { onmessage: null };
      constructor(_options?: unknown) {}
    },
    registerProcessor: (name: string, ctor: ProcessorConstructor) => {
      expect(name).toBe(MEASURED_PROCESSOR);
      registered = ctor;
    },
    sampleRate: RATE,
    currentTime: 0,
  });
  runInContext(MEASURED_WORKLET_SOURCE, sandbox);
  if (!registered) throw new Error('the worklet source did not register a processor');
  const Ctor: ProcessorConstructor = registered;
  return {
    processor: new Ctor({ processorOptions }),
    setTime: (time: number) => {
      (sandbox as unknown as { currentTime: number }).currentTime = time;
    },
  };
}

/** Runs a processor block by block, writing the output at its context sample position. */
function render(
  processorOptions: Record<string, unknown>,
  seconds: number,
  options: { stopAt?: number; naturalEnd?: number } = {},
): { samples: Float32Array; ended: boolean; lastTime: number } {
  const { processor, setTime } = createProcessor(processorOptions);
  const samples = new Float32Array(Math.ceil((seconds * RATE) / BLOCK) * BLOCK);
  const blocks = samples.length / BLOCK;
  let alive = true;
  let lastTime = 0;
  let stopped = false;
  for (let block = 0; block < blocks; block += 1) {
    const time = (block * BLOCK) / RATE;
    lastTime = time;
    setTime(time);
    if (!stopped && options.stopAt !== undefined && time >= options.stopAt) {
      processor.port.onmessage?.({ data: { stop: options.stopAt } });
      stopped = true;
    }
    const buffer = [new Float32Array(BLOCK)];
    alive = processor.process([], [buffer], { detune: new Float32Array([0]) });
    samples.set(buffer[0], block * BLOCK);
    if (!alive) break;
    if (options.naturalEnd !== undefined && time >= options.naturalEnd) break;
  }
  return { samples, ended: !alive, lastTime };
}

describe('measured-note worklet', () => {
  it('registers the processor under the public name', () => {
    expect(MEASURED_PROCESSOR).toBe('toneweft-measured-note');
    expect(() => createProcessor({})).not.toThrow();
  });

  it('stays silent before start and matches the partial decay after 0.5 s', () => {
    const start = 0.01;
    const end = 1.2;
    const partials = [
      { hz: 1000, early: 0.6, late: 0.2, earlyDecay: 20, lateDecay: 40 },
      { hz: 2500, early: 0.1, late: 0.05, earlyDecay: 20, lateDecay: 40 },
    ];
    const { samples, ended } = render(
      {
        start,
        end,
        rise: 0.002,
        partials,
        knock: { level: 0.1, hz: 1500, decay: 0.01, seed: 60 },
        sampleRate: RATE,
      },
      1.3,
      { naturalEnd: end },
    );
    expect(ended).toBe(true);
    const startSample = Math.round(start * RATE);
    for (let i = 0; i < startSample; i += 1) expect(samples[i]).toBe(0);

    // Correlate 0.1 s of the signal starting at start + 0.5 s with partial 1's sine.
    const from = startSample + Math.round(0.5 * RATE);
    const count = Math.round(0.1 * RATE);
    let sin = 0;
    let cos = 0;
    for (let i = 0; i < count; i += 1) {
      const x = samples[from + i];
      const phase = (2 * Math.PI * partials[0].hz * i) / RATE;
      sin += x * Math.sin(phase);
      cos += x * Math.cos(phase);
    }
    const measured = (2 * Math.hypot(sin, cos)) / count;
    const ln1000 = Math.log(1000);
    const expected =
      partials[0].early * Math.exp((-0.5 * ln1000) / partials[0].earlyDecay) +
      partials[0].late * Math.exp((-0.5 * ln1000) / partials[0].lateDecay);
    expect(Math.abs(20 * Math.log10(measured / expected))).toBeLessThan(0.5);
  });

  it('returns false after end and ends early on a stop message', () => {
    const partials = [{ hz: 440, early: 0.5, late: 0.1, earlyDecay: 5, lateDecay: 10 }];
    const natural = render(
      { start: 0, end: 1, rise: 0.002, partials, knock: null, sampleRate: RATE },
      1.3,
    );
    expect(natural.ended).toBe(true);
    expect(natural.lastTime).toBeGreaterThanOrEqual(1);

    const stopped = render(
      { start: 0, end: 5, rise: 0.002, partials, knock: null, sampleRate: RATE },
      5,
      { stopAt: 0.05 },
    );
    expect(stopped.ended).toBe(true);
    expect(stopped.lastTime).toBeLessThan(0.1);
    expect(stopped.lastTime).toBeGreaterThanOrEqual(0.05);
  });

  it('drops a fast-decayed partial while keeping the slow one', () => {
    const partials = [
      { hz: 1000, early: 1, late: 0, earlyDecay: 0.05, lateDecay: 1 },
      { hz: 300, early: 0.5, late: 0, earlyDecay: 100, lateDecay: 100 },
    ];
    const { samples, ended, lastTime } = render(
      { start: 0, end: 5, rise: 0.002, partials, knock: null, sampleRate: RATE },
      0.4,
    );
    expect(ended).toBe(false);
    expect(lastTime).toBeGreaterThan(0.39);

    // 0.05 s is a whole number of cycles of both 1000 Hz (50) and 300 Hz (15).
    const at = (seconds: number, hz: number): number => {
      const from = Math.round(seconds * RATE);
      const count = Math.round(0.05 * RATE);
      let sin = 0;
      let cos = 0;
      for (let i = 0; i < count; i += 1) {
        const x = samples[from + i];
        const phase = (2 * Math.PI * hz * i) / RATE;
        sin += x * Math.sin(phase);
        cos += x * Math.cos(phase);
      }
      return (2 * Math.hypot(sin, cos)) / count;
    };
    // The 1000 Hz partial is gone by 0.2 s; the 300 Hz one is still at its decayed level.
    expect(at(0.2, 1000)).toBeLessThan(1e-4);
    const expected = 0.5 * 10 ** ((-3 * 0.2) / 100);
    expect(Math.abs(20 * Math.log10(at(0.2, 300) / expected))).toBeLessThan(0.5);
  });

  it('retires early once the release envelope makes the note inaudible', () => {
    const partial = [{ hz: 440, early: 0.5, late: 0, earlyDecay: 100, lateDecay: 100 }];
    const env = { attack: 0.003, decayTau: 0.033, sustain: 1, releaseAt: 0.1, releaseTau: 0.01 };
    const gated = render(
      { start: 0, end: 5, rise: 0.002, partials: partial, knock: null, sampleRate: RATE, env },
      1,
    );
    expect(gated.ended).toBe(true);
    expect(gated.lastTime).toBeGreaterThanOrEqual(0.1);
    expect(gated.lastTime).toBeLessThan(0.4);

    // Without the release timing the same long-ringing partial runs for the whole render.
    const held = render(
      { start: 0, end: 5, rise: 0.002, partials: partial, knock: null, sampleRate: RATE },
      1,
    );
    expect(held.ended).toBe(false);
  });

  it('keeps quiet partials through a slow attack instead of gating them at the start', () => {
    const partials = [{ hz: 600, early: 0.002, late: 0, earlyDecay: 1000, lateDecay: 1000 }];
    const env = { attack: 0.1, decayTau: 0.05, sustain: 1, releaseAt: 1, releaseTau: 0.1 };
    const { samples } = render(
      { start: 0, end: 5, rise: 0.002, partials, knock: null, sampleRate: RATE, env },
      0.3,
    );
    expect(amplitudeAt(samples, 0.15, 600)).toBeGreaterThan(0.001);
  });
});

const BANK_CONFIG = {
  decayTau: 0.033,
  sustain: 1,
  releaseTau: 0.1,
  releaseEnd: 0.3,
  level: 1,
  vibrato: null,
  filter: null,
};

/** Creates a bank processor and returns it with the sandbox whose currentTime drives it. */
function createBankProcessor(processorOptions: Record<string, unknown>): {
  processor: Processor;
  setTime: (time: number) => void;
} {
  let registered: ProcessorConstructor | null = null;
  const sandbox = createContext({
    AudioWorkletProcessor: class {
      port: Port = { onmessage: null };
      constructor(_options?: unknown) {}
    },
    registerProcessor: (name: string, ctor: ProcessorConstructor) => {
      expect(name).toBe(MEASURED_BANK_PROCESSOR);
      registered = ctor;
    },
    sampleRate: RATE,
    currentTime: 0,
  });
  runInContext(MEASURED_BANK_SOURCE, sandbox);
  if (!registered) throw new Error('the bank source did not register a processor');
  const Ctor: ProcessorConstructor = registered;
  return {
    processor: new Ctor({ processorOptions }),
    setTime: (time: number) => {
      (sandbox as unknown as { currentTime: number }).currentTime = time;
    },
  };
}

/** Renders a bank processor block by block over `seconds`, returning the mono output. */
function renderBank(processorOptions: Record<string, unknown>, seconds: number): Float32Array {
  const { processor, setTime } = createBankProcessor(processorOptions);
  const samples = new Float32Array(Math.ceil((seconds * RATE) / BLOCK) * BLOCK);
  for (let block = 0; block < samples.length / BLOCK; block += 1) {
    setTime((block * BLOCK) / RATE);
    const buffer = [new Float32Array(BLOCK)];
    processor.process([], [buffer], {});
    samples.set(buffer[0], block * BLOCK);
  }
  return samples;
}

/** Amplitude of the `hz` component in a 50 ms window from `seconds`. */
function amplitudeAt(samples: Float32Array, seconds: number, hz: number): number {
  const from = Math.round(seconds * RATE);
  const count = Math.round(0.05 * RATE);
  let sin = 0;
  let cos = 0;
  for (let i = 0; i < count; i += 1) {
    const x = samples[from + i];
    const phase = (2 * Math.PI * hz * i) / RATE;
    sin += x * Math.sin(phase);
    cos += x * Math.cos(phase);
  }
  return (2 * Math.hypot(sin, cos)) / count;
}

describe('measured voice bank processor', () => {
  const plan = {
    partials: [{ hz: 600, early: 0.5, late: 0, earlyDecay: 100, lateDecay: 100 }],
    knock: null,
  };
  const voice = {
    id: 1,
    plan: 0,
    seed: 60,
    start: 0.02,
    gain: 1,
    attack: 0,
    relAt: 0.2,
    filterStart: null,
    bends: null,
    stopAt: null,
  };

  it('plays a scheduled voice at its start time and follows the release envelope', () => {
    const samples = renderBank(
      { sampleRate: RATE, config: BANK_CONFIG, plans: [plan], schedule: [voice] },
      0.5,
    );
    expect(Math.max(...samples.slice(0, Math.round(0.02 * RATE) - 1))).toBe(0);
    expect(Math.abs(amplitudeAt(samples, 0.1, 600) - 0.5)).toBeLessThan(0.01);
    // Release starts at 0.02 + 0.2; the 50 ms window from 0.27 averages the exponential decay.
    const decay = Math.exp(-0.05 / 0.1);
    const expected = 0.5 * decay * ((1 - decay) / 0.5);
    expect(Math.abs(amplitudeAt(samples, 0.27, 600) - expected)).toBeLessThan(0.01);
  });

  it('fades out and goes silent after a stop time or a live stop message', () => {
    const stopped = renderBank(
      { sampleRate: RATE, config: BANK_CONFIG, plans: [plan], schedule: [{ ...voice, stopAt: 0.15 }] },
      0.4,
    );
    expect(Math.abs(amplitudeAt(stopped, 0.05, 600) - 0.5)).toBeLessThan(0.01);
    // Fade runs 30 ms from 0.15, then the voice is gone.
    expect(Math.max(...stopped.slice(Math.round(0.19 * RATE)))).toBe(0);

    // Live messages: start then stop through the port.
    let registered: ProcessorConstructor | null = null;
    const sandbox = createContext({
      AudioWorkletProcessor: class {
        port: Port = { onmessage: null };
        constructor(_options?: unknown) {}
      },
      registerProcessor: (name: string, ctor: ProcessorConstructor) => {
        expect(name).toBe(MEASURED_BANK_PROCESSOR);
        registered = ctor;
      },
      sampleRate: RATE,
      currentTime: 0,
    });
    runInContext(MEASURED_BANK_SOURCE, sandbox);
    const Ctor: ProcessorConstructor = registered!;
    const processor = new Ctor({
      processorOptions: { sampleRate: RATE, config: BANK_CONFIG, plans: [plan], schedule: null },
    });
    processor.port.onmessage?.({ data: { type: 'start', voice } });
    const live = new Float32Array(Math.ceil((0.4 * RATE) / BLOCK) * BLOCK);
    for (let block = 0; block < live.length / BLOCK; block += 1) {
      const time = (block * BLOCK) / RATE;
      (sandbox as unknown as { currentTime: number }).currentTime = time;
      if (time >= 0.15 && time < 0.16) processor.port.onmessage?.({ data: { type: 'stop', id: 1, at: 0.15 } });
      const buffer = [new Float32Array(BLOCK)];
      processor.process([], [buffer], {});
      live.set(buffer[0], block * BLOCK);
    }
    expect(Math.abs(amplitudeAt(live, 0.05, 600) - 0.5)).toBeLessThan(0.01);
    expect(Math.max(...live.slice(Math.round(0.19 * RATE)))).toBe(0);
  });

  it('applies a static lowpass filter to the voice', () => {
    const highPlan = {
      partials: [{ hz: 2000, early: 0.5, late: 0, earlyDecay: 100, lateDecay: 100 }],
      knock: null,
    };
    const dry = renderBank(
      { sampleRate: RATE, config: BANK_CONFIG, plans: [highPlan], schedule: [{ ...voice, plan: 0 }] },
      0.15,
    );
    const filtered = renderBank(
      {
        sampleRate: RATE,
        config: { ...BANK_CONFIG, filter: { hz: 500, q: 0.7, tau: 0.05 } },
        plans: [highPlan],
        schedule: [{ ...voice, plan: 0, filterStart: 500 }],
      },
      0.15,
    );
    const dryAmp = amplitudeAt(dry, 0.05, 2000);
    const filteredAmp = amplitudeAt(filtered, 0.05, 2000);
    expect(Math.abs(dryAmp - 0.5)).toBeLessThan(0.01);
    // A 2-pole lowpass at 500 Hz attenuates a 2 kHz sine to roughly (500/2000)^2.
    expect(filteredAmp).toBeLessThan(dryAmp * 0.15);
    expect(filteredAmp).toBeGreaterThan(dryAmp * 0.02);
  });

  it('stops processing once disposed so a disconnected bank does not keep running', () => {
    const { processor, setTime } = createBankProcessor({
      sampleRate: RATE,
      config: BANK_CONFIG,
      plans: [plan],
      schedule: [voice],
    });
    const block = (): Float32Array[][] => [[new Float32Array(BLOCK)]];
    setTime(0);
    expect(processor.process([], block(), {})).toBe(true);
    processor.port.onmessage?.({ data: { type: 'dispose' } });
    expect(processor.process([], block(), {})).toBe(false);
  });

  it('keeps quiet partials through a slow attack instead of gating them at the start', () => {
    const slowPlan = {
      partials: [{ hz: 600, early: 0.002, late: 0, earlyDecay: 1000, lateDecay: 1000 }],
      knock: null,
    };
    const slowVoice = { ...voice, attack: 0.1, relAt: 1 };
    const samples = renderBank(
      { sampleRate: RATE, config: BANK_CONFIG, plans: [slowPlan], schedule: [slowVoice] },
      0.3,
    );
    expect(amplitudeAt(samples, 0.15, 600)).toBeGreaterThan(0.001);
  });
});

describe('scheduler ticker processor', () => {
  it('posts a tick about every 25 ms of audio', () => {
    let registered: ProcessorConstructor | null = null;
    const posted: unknown[] = [];
    const sandbox = createContext({
      AudioWorkletProcessor: class {
        port = { onmessage: null, postMessage: (message: unknown) => posted.push(message) };
        constructor(_options?: unknown) {}
      },
      registerProcessor: (name: string, ctor: ProcessorConstructor) => {
        expect(name).toBe(TICKER_PROCESSOR);
        registered = ctor;
      },
      sampleRate: RATE,
      currentTime: 0,
    });
    runInContext(TICKER_SOURCE, sandbox);
    const Ctor: ProcessorConstructor = registered!;
    const processor = new Ctor({ processorOptions: { sampleRate: RATE, interval: 0.025 } });
    // round(0.025 * 48000 / 128) = 9 blocks per tick; 90 blocks give 10 ticks.
    for (let block = 0; block < 90; block += 1) processor.process([], [[new Float32Array(BLOCK)]], {});
    expect(posted).toHaveLength(10);
  });

  it('stops when told to, so a disposed engine does not leave its ticker running', () => {
    let registered: ProcessorConstructor | null = null;
    const posted: unknown[] = [];
    const sandbox = createContext({
      AudioWorkletProcessor: class {
        port = { onmessage: null as ((event: { data: unknown }) => void) | null, postMessage: (message: unknown) => posted.push(message) };
        constructor(_options?: unknown) {}
      },
      registerProcessor: (name: string, ctor: ProcessorConstructor) => {
        expect(name).toBe(TICKER_PROCESSOR);
        registered = ctor;
      },
      sampleRate: RATE,
      currentTime: 0,
    });
    runInContext(TICKER_SOURCE, sandbox);
    const Ctor: ProcessorConstructor = registered!;
    const processor = new Ctor({ processorOptions: { sampleRate: RATE, interval: 0.025 } }) as Processor & {
      port: { onmessage: ((event: { data: unknown }) => void) | null };
    };
    expect(processor.process([], [[new Float32Array(BLOCK)]], {})).toBe(true);
    processor.port.onmessage?.({ data: { type: 'stop' } });
    expect(processor.process([], [[new Float32Array(BLOCK)]], {})).toBe(false);
    for (let block = 0; block < 90; block += 1) processor.process([], [[new Float32Array(BLOCK)]], {});
    expect(posted).toHaveLength(0);
  });
});

describe('worklet fallback warning', () => {
  it('names HTTPS as the fix only when the page is insecure', () => {
    expect(workletFallbackMessage(false)).toContain('HTTPS');
    expect(workletFallbackMessage(true)).not.toContain('HTTPS');
  });
});
