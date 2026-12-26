import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BakedCue, BakedPart } from '../src/audio/bake';
import { BAKE_QUALITIES } from '../src/audio/bake';
import { BakedPlayer } from '../src/audio/baked-player';

class FakeParam {
  value = 1;
  events: { kind: string; value: number; time: number }[] = [];
  setValueAtTime(value: number, time: number) { this.value = value; this.events.push({ kind: 'set', value, time }); }
  linearRampToValueAtTime(value: number, time: number) { this.value = value; this.events.push({ kind: 'ramp', value, time }); }
  setTargetAtTime(value: number, time: number) { this.value = value; this.events.push({ kind: 'target', value, time }); }
  cancelScheduledValues() {}
}

class FakeNode {
  connected: FakeNode[] = [];
  connect(node: FakeNode) { this.connected.push(node); return node; }
  disconnect() { this.connected = []; }
}

class FakeGain extends FakeNode { gain = new FakeParam(); }

class FakeCompressor extends FakeNode {
  threshold = new FakeParam(); knee = new FakeParam(); ratio = new FakeParam();
  attack = new FakeParam(); release = new FakeParam();
}

class FakeShaper extends FakeNode { curve: Float32Array | null = null; oversample = 'none'; }

class FakeSource extends FakeNode {
  buffer: { duration: number; name: string } | null = null;
  startedAt: number | null = null;
  offset = 0;
  stoppedAt: number | null = null;
  onended: (() => void) | null = null;
  start(when = 0, offset = 0) { this.startedAt = when; this.offset = offset; }
  stop(when = 0) { this.stoppedAt = when; }
  end() { this.onended?.(); }
}

class FakeContext {
  currentTime = 10;
  destination = new FakeNode();
  sources: FakeSource[] = [];
  createGain() { return new FakeGain(); }
  createDynamicsCompressor() { return new FakeCompressor(); }
  createWaveShaper() { return new FakeShaper(); }
  createBufferSource() { const source = new FakeSource(); this.sources.push(source); return source; }
}

const PREROLL = 0.1;
const round = (value: number | null) => (value === null ? null : Math.round(value * 1000) / 1000);

function part(name: BakedPart['name'], seconds: number, layers: string[]): BakedPart {
  const stems: Record<string, AudioBuffer> = {};
  for (const layer of layers) {
    stems[layer] = { duration: PREROLL + seconds + 2, name: `${name}:${layer}` } as unknown as AudioBuffer;
  }
  return { name, seconds, stems };
}

function cue(options: { intro?: number; loop?: number; ending?: number; layers?: string[] } = {}): BakedCue {
  const layers = options.layers ?? ['base'];
  return {
    title: 'Cue',
    style: 'chiptune',
    quality: BAKE_QUALITIES.game,
    preroll: PREROLL,
    layers,
    intro: options.intro ? part('intro', options.intro, layers) : null,
    loop: part('loop', options.loop ?? 8, layers),
    ending: options.ending ? part('ending', options.ending, layers) : null,
    bytes: 0,
  };
}

function setup(lookahead = 1) {
  const ctx = new FakeContext();
  const player = new BakedPlayer(ctx as unknown as BaseAudioContext, { lookahead });
  const started = (name: string) =>
    ctx.sources.filter((source) => source.buffer?.name === name && source.stoppedAt === null);
  return { ctx, player, started };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('BakedPlayer', () => {
  it('starts the intro, then the first loop pass where the intro ends', () => {
    const { ctx, player, started } = setup();
    player.play(cue({ intro: 4, loop: 8 }));
    // The intro's first bar is at now + preroll + 0.05, so its buffer starts 0.05 from now.
    expect(started('intro:base').map((source) => round(source.startedAt))).toEqual([10.05]);
    // The first pass is booked behind the intro at once, however far off it is.
    expect(started('loop:base').map((source) => round(source.startedAt))).toEqual([14.05]);
    ctx.currentTime = 13.5;
    vi.advanceTimersByTime(50);
    expect(started('loop:base')).toHaveLength(1);
    expect(player.playing).toBe(true);
  });

  it('books each loop pass exactly one loop length after the last', () => {
    const { ctx, player } = setup(20);
    player.play(cue({ loop: 8 }));
    const loop = ctx.sources.filter((source) => source.buffer?.name === 'loop:base');
    expect(loop.map((source) => round(source.startedAt))).toEqual([10.05, 18.05, 26.05]);
    ctx.currentTime = 20;
    vi.advanceTimersByTime(50);
    expect(ctx.sources.filter((source) => source.buffer?.name === 'loop:base').length).toBe(4);
  });

  it('books the next pass as soon as one starts, so a frozen page has a whole loop to spare', () => {
    const { ctx, player } = setup();
    player.play(cue({ loop: 50 }));
    expect(ctx.sources).toHaveLength(1);
    ctx.currentTime = 10.1;
    vi.advanceTimersByTime(50);
    expect(ctx.sources.map((source) => round(source.startedAt))).toEqual([10.05, 60.05]);
  });

  it('forgets passes that are over', () => {
    const { ctx, player } = setup();
    player.play(cue({ loop: 2 }));
    for (let i = 0; i < 200; i += 1) {
      ctx.currentTime += 2;
      vi.advanceTimersByTime(50);
      for (const source of ctx.sources) if ((source.startedAt ?? 0) + 4.1 < ctx.currentTime) source.end();
    }
    const { session } = player as unknown as { session: { passes: Map<number, unknown>; sources: Set<unknown> } };
    expect(ctx.sources.length).toBeGreaterThan(190);
    expect(session.passes.size).toBeLessThan(5);
    expect(session.sources.size).toBeLessThan(6);
  });

  it('drops a booked pass at once when it stops, without waiting for its end event', () => {
    const { ctx, player } = setup(60);
    const ended = vi.fn();
    player.onEnded = ended;
    player.play(cue({ loop: 20 }));
    expect(ctx.sources.length).toBeGreaterThan(2);
    ctx.currentTime = 12;
    player.stop({ ending: true });
    ctx.sources[0].end();
    expect(ended).toHaveBeenCalledOnce();
    expect(ctx.sources.slice(1).every((source) => source.stoppedAt !== null && source.connected.length === 0)).toBe(true);
  });

  it('plays the ending at the end of the current pass and cancels later passes', () => {
    const { ctx, player } = setup(20);
    const ended = vi.fn();
    player.onEnded = ended;
    player.play(cue({ loop: 8, ending: 4 }));
    const loop = ctx.sources.filter((source) => source.buffer?.name === 'loop:base');
    ctx.currentTime = 13; // inside pass 0, which runs 10.15 to 18.15
    player.stop({ ending: true });
    expect(loop[0].stoppedAt).toBeNull();
    expect(loop[1].stoppedAt).not.toBeNull();
    expect(loop[2].stoppedAt).not.toBeNull();
    const ending = ctx.sources.filter((source) => source.buffer?.name === 'ending:base');
    expect(ending.map((source) => round(source.startedAt))).toEqual([18.05]);
    loop[1].end();
    loop[2].end();
    loop[0].end();
    expect(ended).not.toHaveBeenCalled();
    ending[0].end();
    expect(ended).toHaveBeenCalledOnce();
    expect(player.playing).toBe(false);
  });

  it('ends after the current pass when the cue has no ending', () => {
    const { ctx, player } = setup(5);
    const ended = vi.fn();
    player.onEnded = ended;
    player.play(cue({ loop: 8 }));
    ctx.currentTime = 12;
    player.stop({ ending: true });
    for (const source of [...ctx.sources]) source.end();
    expect(ended).toHaveBeenCalledOnce();
  });

  it('stopping in the intro plays the ending where the loop would start', () => {
    const { ctx, player } = setup(1);
    player.play(cue({ intro: 4, loop: 8, ending: 2 }));
    ctx.currentTime = 11;
    player.stop({ ending: true });
    const ending = ctx.sources.filter((source) => source.buffer?.name === 'ending:base');
    expect(ending.map((source) => round(source.startedAt))).toEqual([14.05]);
  });

  it('a plain stop fades out and does not call onEnded', () => {
    const { ctx, player } = setup();
    const ended = vi.fn();
    player.onEnded = ended;
    player.play(cue({ loop: 8 }));
    player.stop({ fadeSeconds: 2 });
    expect(player.playing).toBe(false);
    for (const source of ctx.sources) expect(source.stoppedAt).toBe(12);
    for (const source of [...ctx.sources]) source.end();
    expect(ended).not.toHaveBeenCalled();
  });

  it('starts one source per layer and keeps layer volumes for the next cue', () => {
    const { ctx, player } = setup();
    player.setLayerVolume('boss', 0);
    player.play(cue({ loop: 8, layers: ['base', 'boss'] }));
    expect(ctx.sources.map((source) => source.buffer?.name)).toEqual(['loop:base', 'loop:boss']);
    const bossGain = ctx.sources[1].connected[0] as FakeGain;
    expect(bossGain.gain.value).toBe(0);
    player.setLayerVolume('boss', 1, 2);
    expect(bossGain.gain.events.at(-1)).toEqual({ kind: 'ramp', value: 1, time: 12 });
    expect(player.getLayerVolume('boss')).toBe(1);
  });

  it('crossfades from one cue to the next', () => {
    const { ctx, player } = setup();
    player.play(cue({ loop: 8 }));
    const oldGain = ctx.sources[0].connected[0].connected[0] as FakeGain;
    player.play(cue({ loop: 6 }), { crossfade: 3 });
    expect(oldGain.gain.events.at(-1)).toEqual({ kind: 'ramp', value: 0, time: 13 });
    expect(ctx.sources[0].stoppedAt).toBe(13);
    const newGain = ctx.sources[1].connected[0].connected[0] as FakeGain;
    expect(newGain.gain.events).toEqual([
      { kind: 'set', value: 0, time: 10 },
      { kind: 'ramp', value: 1, time: 13 },
    ]);
    expect(player.cue?.loop.seconds).toBe(6);
  });

  it('dispose stops every source and ignores later calls', () => {
    const { ctx, player } = setup();
    player.play(cue({ intro: 2, loop: 8 }));
    player.dispose();
    for (const source of ctx.sources) expect(source.stoppedAt).not.toBeNull();
    expect(player.disposed).toBe(true);
    player.play(cue());
    expect(player.playing).toBe(false);
  });
});
