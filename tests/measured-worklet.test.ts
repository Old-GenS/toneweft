/// <reference types="node" />
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { MEASURED_PROCESSOR, MEASURED_WORKLET_SOURCE } from '../src/audio/measured-worklet';

const RATE = 48000;
const BLOCK = 128;

interface Port {
  onmessage: ((event: { data: { stop?: number } }) => void) | null;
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
});
