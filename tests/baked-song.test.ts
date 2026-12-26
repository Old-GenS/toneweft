import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BakedPart } from '../src/game/baked-song';
import { BakedSong } from '../src/game/baked-song';

class FakeParam {
  value = 1;
  setValueAtTime(value: number): void { this.value = value; }
  linearRampToValueAtTime(value: number): void { this.value = value; }
  cancelScheduledValues(): void {}
}
class FakeNode {
  connected: FakeNode[] = [];
  connect(node: FakeNode): FakeNode { this.connected.push(node); return node; }
  disconnect(): void { this.connected = []; }
}
class FakeGain extends FakeNode { gain = new FakeParam(); }
class FakeSource extends FakeNode {
  buffer: { duration: number; name: string } | null = null;
  at = 0;
  offset = 0;
  stopped = false;
  onended: (() => void) | null = null;
  start(at: number, offset: number): void { this.at = at; this.offset = offset; }
  stop(): void { this.stopped = true; }
}
class FakeContext {
  currentTime = 10;
  sources: FakeSource[] = [];
  createGain(): FakeGain { return new FakeGain(); }
  createBufferSource(): FakeSource { const source = new FakeSource(); this.sources.push(source); return source; }
}

const PREROLL = 0.1;

function setup(options: { intro?: number; loop: number; layers?: string[] }) {
  const ctx = new FakeContext();
  const layers = options.layers ?? ['base'];
  const part = (name: string, seconds: number): BakedPart => ({
    seconds,
    stems: Object.fromEntries(layers.map((layer) => [layer, { duration: PREROLL + seconds + 3, name: `${name}:${layer}` } as unknown as AudioBuffer])),
  });
  const song = new BakedSong(ctx as unknown as BaseAudioContext, {
    preroll: PREROLL, layers, intro: options.intro ? part('intro', options.intro) : null, loop: part('loop', options.loop),
  });
  const booked = (name: string): number[] =>
    ctx.sources.filter((source) => source.buffer?.name === name).map((source) => Math.round(source.at * 1000) / 1000);
  const tick = (time: number): void => { ctx.currentTime = time; vi.advanceTimersByTime(1000); };
  return { ctx, song, booked, tick };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('BakedSong', () => {
  it('starts the intro, then the first loop pass where the intro ends', () => {
    const { song, booked } = setup({ intro: 4, loop: 8 });
    expect(song.start()).toBeCloseTo(10.15); // the first bar; the buffers start a preroll earlier
    expect(booked('intro:base')).toEqual([10.05]);
    expect(booked('loop:base')).toEqual([14.05]);
  });

  it('books each pass one loop length after the last, as soon as one starts', () => {
    const { song, booked, tick } = setup({ loop: 50 });
    song.start();
    expect(booked('loop:base')).toEqual([10.05]);
    tick(11);
    expect(booked('loop:base')).toEqual([10.05, 60.05]);
    tick(30);
    expect(booked('loop:base')).toHaveLength(2);
  });

  it('books short loops at least five seconds ahead', () => {
    const { song, booked } = setup({ loop: 2 });
    song.start();
    expect(booked('loop:base')).toEqual([10.05, 12.05, 14.05]);
  });

  it('starts part way in when the page was frozen past a loop point', () => {
    const { ctx, song, tick } = setup({ loop: 8 });
    song.start();
    tick(20);
    const late = ctx.sources[1];
    expect(late.at).toBe(20);
    expect(late.offset).toBeCloseTo(1.95);
  });

  it('plays every layer together, each at its own level', () => {
    const { ctx, song, booked } = setup({ loop: 8, layers: ['base', 'boss'] });
    song.fadeLayer('boss', 0, 0);
    song.fadeLayer('nothing', 0, 0);
    song.start();
    expect(booked('loop:boss')).toEqual(booked('loop:base'));
    expect(ctx.sources.map((source) => (source.connected[0] as FakeGain).gain.value)).toEqual([1, 0]);
  });

  it('stops every source and its timer, and starts from the top again', () => {
    const { ctx, song, booked, tick } = setup({ intro: 4, loop: 8 });
    song.start();
    song.stop();
    expect(ctx.sources.every((source) => source.stopped && source.connected.length === 0)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    tick(100);
    expect(ctx.sources).toHaveLength(2);
    song.start();
    expect(booked('intro:base')).toEqual([10.05, 100.05]);
    song.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
