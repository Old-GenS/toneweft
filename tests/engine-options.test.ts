import { describe, expect, it } from 'vitest';
import { Engine } from '../src/audio/engine';
import type { EngineOptions } from '../src/audio/engine';
import { createVoiceKit, playSynth } from '../src/audio/voices';
import { INSTRUMENTS } from '../src/audio/instruments';
import { parseSong } from '../src/music/song';
import type { ScheduledNote } from '../src/music/timing';

/** A tiny AudioContext stand-in: enough for the engine's graph, recording every created node. */
class FakeParam {
  value = 0;
  readonly events: [string, ...number[]][] = [];
  setValueAtTime(value: number, time: number): void { this.value = value; this.events.push(['set', value, time]); }
  linearRampToValueAtTime(value: number, time: number): void { this.value = value; this.events.push(['ramp', value, time]); }
  exponentialRampToValueAtTime(value: number, time: number): void { this.value = value; this.events.push(['exp', value, time]); }
  setTargetAtTime(value: number, time: number, constant: number): void {
    this.value = value;
    this.events.push(['target', value, time, constant]);
  }
  cancelScheduledValues(time: number): void { this.events.push(['cancel', time]); }
  cancelAndHoldAtTime(time: number): void { this.events.push(['hold', time]); }
}

class FakeNode {
  readonly connections: FakeNode[] = [];
  connect(target: FakeNode): FakeNode { this.connections.push(target); return target; }
  disconnect(): void { this.connections.length = 0; }
}

class FakeSource extends FakeNode {
  onended: (() => void) | null = null;
  starts: number[] = [];
  stops: number[] = [];
  start(...args: number[]): void { this.starts.push(args[0] ?? 0); }
  stop(at = 0): void { this.stops.push(at); }
}

class FakeOscillator extends FakeSource {
  type = 'sine';
  frequency = new FakeParam();
  detune = new FakeParam();
  setPeriodicWave(): void {}
}

class FakeBufferSource extends FakeSource {
  buffer: FakeBuffer | null = null;
  loop = false;
  detune = new FakeParam();
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
}

class FakePanner extends FakeNode {
  pan = new FakeParam();
}

class FakeDelay extends FakeNode {
  delayTime = new FakeParam();
}

class FakeFilter extends FakeNode {
  type = 'lowpass';
  frequency = new FakeParam();
  Q = new FakeParam();
}

class FakeCompressor extends FakeNode {
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
}

class FakeShaper extends FakeNode {
  curve: Float32Array | null = null;
  oversample = 'none';
}

class FakeConvolver extends FakeNode {
  buffer: FakeBuffer | null = null;
}

class FakeAnalyser extends FakeNode {
  fftSize = 2048;
  getFloatTimeDomainData(data: Float32Array): void { data.fill(0); }
}

class FakeSplitter extends FakeNode {}

class FakeBuffer {
  readonly channels: Float32Array[];
  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(channel: number): Float32Array { return this.channels[channel]; }
  copyToChannel(data: Float32Array, channel: number): void { this.channels[channel].set(data); }
}

class FakeContext {
  readonly sampleRate: number;
  currentTime = 0;
  state = 'running';
  readonly destination = new FakeNode();
  readonly oscillators: FakeOscillator[] = [];
  readonly delays: FakeDelay[] = [];
  readonly analysers: FakeAnalyser[] = [];
  readonly convolvers: FakeConvolver[] = [];

  constructor(sampleRate = 100) {
    this.sampleRate = sampleRate;
  }

  createBuffer(numberOfChannels: number, length: number, sampleRate: number): FakeBuffer {
    return new FakeBuffer(numberOfChannels, length, sampleRate);
  }
  createPeriodicWave(): object { return {}; }
  createGain(): FakeGain { return new FakeGain(); }
  createStereoPanner(): FakePanner { return new FakePanner(); }
  createDelay(): FakeDelay {
    const delay = new FakeDelay();
    this.delays.push(delay);
    return delay;
  }
  createBiquadFilter(): FakeFilter { return new FakeFilter(); }
  createDynamicsCompressor(): FakeCompressor { return new FakeCompressor(); }
  createWaveShaper(): FakeShaper { return new FakeShaper(); }
  createConvolver(): FakeConvolver {
    const convolver = new FakeConvolver();
    this.convolvers.push(convolver);
    return convolver;
  }
  createAnalyser(): FakeAnalyser {
    const analyser = new FakeAnalyser();
    this.analysers.push(analyser);
    return analyser;
  }
  createChannelSplitter(): FakeSplitter { return new FakeSplitter(); }
  createOscillator(): FakeOscillator {
    const oscillator = new FakeOscillator();
    this.oscillators.push(oscillator);
    return oscillator;
  }
  createBufferSource(): FakeBufferSource { return new FakeBufferSource(); }
}

const SONG = `title: Options
composer: original
year: 2026
source: original
category: originals
style: synthwave
key: C major
tempo: 120
time: 4/4

track pad role=pad
| C4/8 D4/8 E4/8 F4/8 G4/8 A4/8 B4/8 C5/8 |

track lead role=lead
| C4/8 D4/8 E4/8 F4/8 G4/8 A4/8 B4/8 C5/8 |
`;

function makeContext(): FakeContext {
  return new FakeContext();
}

function makeEngine(ctx: FakeContext, options: EngineOptions = {}): Engine {
  return new Engine(ctx as unknown as BaseAudioContext, options);
}

function makeSong() {
  const parsed = parseSong(SONG);
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  return parsed.song;
}

function scheduleEight(engine: Engine, track: number): void {
  const schedule = engine as unknown as { scheduleNote(note: ScheduledNote): void };
  const song = makeSong();
  for (let index = 0; index < 8; index += 1) {
    const note = song.tracks[track].notes[index];
    schedule.scheduleNote({
      track,
      tick: 0,
      start: index * 0.5,
      duration: 0.5,
      pitches: note.pitches,
      velocity: note.velocity,
      bends: note.bends?.map((bend) => ({ time: bend.at, pitch: bend.pitch })),
    });
  }
}

describe('shared per-track chorus', () => {
  it('builds one chorus for eight chorus-patch notes instead of eight', () => {
    const ctx = makeContext();
    const engine = makeEngine(ctx);
    engine.load(makeSong());
    const delaysBefore = ctx.delays.length;

    scheduleEight(engine, 0);

    // The engine owns one delay line; the shared chorus adds exactly two.
    expect(ctx.delays.length - delaysBefore).toBe(2);
    expect(ctx.oscillators.filter((osc) => osc.frequency.value === 0.32 && osc.type === 'sine')).toHaveLength(1);
  });

  it('builds no chorus for a non-chorus patch', () => {
    const ctx = makeContext();
    const engine = makeEngine(ctx);
    engine.load(makeSong());
    const delaysBefore = ctx.delays.length;

    scheduleEight(engine, 1);

    expect(ctx.delays.length).toBe(delaysBefore);
    expect(ctx.oscillators.filter((osc) => osc.frequency.value === 0.32)).toHaveLength(0);
  });

  it('still builds a per-voice chorus when playSynth has no chorusIn', () => {
    const ctx = makeContext();
    const kit = createVoiceKit(ctx as unknown as BaseAudioContext);
    const pad = INSTRUMENTS['warm-pad'];
    if (pad.kind !== 'synth') throw new Error('warm-pad is not a synth');
    const out = new FakeGain();
    const delaysBefore = ctx.delays.length;
    const oscillatorsBefore = ctx.oscillators.length;

    playSynth(kit, pad, 60, 0, 1, 0.2, out as unknown as AudioNode);

    expect(ctx.delays.length - delaysBefore).toBe(2);
    // The voice's four oscillators plus one chorus LFO.
    expect(ctx.oscillators.length - oscillatorsBefore).toBe(5);
  });
});

describe('per-voice chord bends', () => {
  it('ramps the bent voice and holds the other voice', () => {
    const ctx = makeContext();
    const engine = makeEngine(ctx);
    engine.load(makeSong());
    const before = ctx.oscillators.length;
    const schedule = engine as unknown as { scheduleNote(note: ScheduledNote): void };

    schedule.scheduleNote({
      track: 1,
      tick: 0,
      start: 0,
      duration: 1,
      pitches: [67, 71],
      velocity: 100,
      bends: [{ time: 0.5, pitch: 69, pitches: [69, 71] }],
    });

    const oscs = ctx.oscillators
      .slice(before)
      .filter((osc) => osc.detune.events.length > 0);
    expect(oscs.length).toBe(4);
    const deltas = oscs.map((osc) => {
      const base = osc.detune.events[0]?.[1] ?? 0;
      return osc.detune.events
        .filter((event) => event[0] === 'ramp')
        .map((event) => event[1] - base);
    });
    // The first voice bends G4 to A4 (+200 cents); the second holds B4 (0 cents).
    expect(deltas.slice(0, 2).map((events) => events[0])).toEqual([200, 200]);
    expect(deltas.slice(2).map((events) => events[0])).toEqual([0, 0]);
  });
});

describe('reverbMaxSeconds', () => {
  it('caps the convolution impulse', () => {
    const ctx = makeContext();
    makeEngine(ctx, { reverbMaxSeconds: 1.5 });
    expect(ctx.convolvers).toHaveLength(1);
    expect(ctx.convolvers[0].buffer?.length).toBe(Math.round(1.5 * ctx.sampleRate));
  });

  it('keeps the full impulse by default', () => {
    const ctx = makeContext();
    makeEngine(ctx);
    // Synthwave's reverb is 2.8 seconds.
    expect(ctx.convolvers[0].buffer?.length).toBe(Math.round(2.8 * ctx.sampleRate));
  });
});

describe('meters', () => {
  it('skips the splitter and analysers and reports silence when off', () => {
    const ctx = makeContext();
    const engine = makeEngine(ctx, { meters: false });
    expect(ctx.analysers).toHaveLength(0);
    expect(engine.levels()).toEqual([0, 0]);
  });

  it('still creates the analysers by default', () => {
    const ctx = makeContext();
    const engine = makeEngine(ctx);
    expect(ctx.analysers).toHaveLength(2);
    expect(engine.levels()).toEqual([0, 0]);
  });
});

describe('volume', () => {
  it('reports the master volume last set, clamped to 0..1', () => {
    const engine = makeEngine(makeContext());
    expect(engine.volume).toBe(1);
    engine.setVolume(0.4);
    expect(engine.volume).toBe(0.4);
    engine.setVolume(-2);
    expect(engine.volume).toBe(0);
    engine.setVolume(3);
    expect(engine.volume).toBe(1);
  });
});

describe('the loop header', () => {
  const looped = SONG.replace('time: 4/4\n', 'time: 4/4\nloop: 1-1\n');

  it('loops live playback from load, and setLoop() can clear it', () => {
    const parsed = parseSong(looped);
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    const engine = makeEngine(makeContext());
    engine.load(parsed.song);
    expect(engine.loop).toMatchObject({ fromBar: 1, toBar: 1, start: 0, end: 2 });
    engine.setLoop(null);
    expect(engine.loop).toBeNull();
  });

  it('leaves a song without the header unlooped', () => {
    const parsed = parseSong(looped);
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    const engine = makeEngine(makeContext());
    engine.load(parsed.song);
    engine.load(makeSong());
    expect(engine.loop).toBeNull();
  });
});

describe('dispose', () => {
  it('tells the ticker worklet to stop before disconnecting it', () => {
    const engine = makeEngine(makeContext());
    const posted: unknown[] = [];
    let disconnected = 0;
    const ticker = {
      port: {
        onmessage: (() => {}) as unknown,
        postMessage: (message: unknown) => posted.push(message),
      },
      disconnect: () => { disconnected += 1; },
    };
    (engine as unknown as { tickerNode: unknown }).tickerNode = ticker;
    engine.dispose();
    expect(posted).toEqual([{ type: 'stop' }]);
    expect(disconnected).toBe(1);
  });
});
