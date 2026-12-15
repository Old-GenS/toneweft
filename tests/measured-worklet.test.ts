/// <reference types="node" />
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { MEASURED_PROCESSOR, MEASURED_WORKLET_SOURCE } from '../src/audio/measured-worklet';
import { NOISE_BANDS_HZ, noiseBands, noiseLayerSamples, type NoiseLayer } from '../src/audio/noise-layer';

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

  it('plays the measured noise layer with the same samples as the offline render', () => {
    const layer: NoiseLayer = {
      bands: NOISE_BANDS_HZ.map((_, j) => ({ level: [0.002, 0.01, 0.03, 0.02, 0.01, 0.005, 0.002][j], attack: 0.003, decay: 0.08 })),
    };
    const seed = 60;
    const expected = noiseLayerSamples(layer, RATE, seed, RATE);
    const { samples } = render(
      {
        start: 0,
        end: 1,
        rise: 0.002,
        partials: [],
        knock: null,
        noise: { bands: noiseBands(layer, RATE), seed },
        sampleRate: RATE,
      },
      0.3,
    );
    let peakErr = 0;
    for (let i = 0; i < expected.length; i += 1) peakErr = Math.max(peakErr, Math.abs(samples[i] - expected[i]));
    expect(peakErr).toBeLessThan(1e-6);
    for (let i = expected.length; i < samples.length; i += 1) expect(samples[i]).toBe(0);
  });

  it('plays per-band envelopes: a short high band and a long low band match the offline render', () => {
    const bands = NOISE_BANDS_HZ.map(() => ({ level: 0, attack: 0.002, decay: 0.05 }));
    bands[1] = { level: 0.05, attack: 0.002, decay: 0.4 };
    bands[5] = { level: 0.05, attack: 0.0015, decay: 0.02 };
    const layer: NoiseLayer = { bands };
    const seed = 42;
    const expected = noiseLayerSamples(layer, RATE, seed, RATE);
    const { samples } = render(
      {
        start: 0,
        end: 1,
        rise: 0.002,
        partials: [],
        knock: null,
        noise: { bands: noiseBands(layer, RATE), seed },
        sampleRate: RATE,
      },
      0.6,
    );
    let peakErr = 0;
    for (let i = 0; i < expected.length; i += 1) peakErr = Math.max(peakErr, Math.abs(samples[i] - expected[i]));
    expect(peakErr).toBeLessThan(1e-6);
    for (let i = expected.length; i < samples.length; i += 1) expect(samples[i]).toBe(0);
  });

  it('plays noise only and falls silent after the last band ends when there are no partials', () => {
    const layer: NoiseLayer = {
      bands: NOISE_BANDS_HZ.map(() => ({ level: 0.02, attack: 0.003, decay: 0.05 })),
    };
    const { samples } = render(
      {
        start: 0,
        end: 1,
        rise: 0.002,
        partials: [],
        knock: null,
        noise: { bands: noiseBands(layer, RATE), seed: 60 },
        sampleRate: RATE,
      },
      0.3,
    );
    let early = 0;
    for (let i = 0; i < Math.round(0.02 * RATE); i += 1) early = Math.max(early, Math.abs(samples[i]));
    expect(early).toBeGreaterThan(1e-3);
    const silentFrom = Math.round((0.003 + 0.05 * 1.2) * RATE) + 1;
    for (let i = silentFrom; i < samples.length; i += 1) expect(Math.abs(samples[i])).toBeLessThan(1e-4);
  });
});
