// Plays finished sounds: one buffer source per play, with the sound's own limit and variation. The buffers
// come from the files `toneweft bake` made, or from `live-sounds.ts` while there are none. This is all that a
// shipped game needs of the sound effects; `Sfx` (sfx.ts), which makes them, builds on it.
import type { SfxSound } from '../sfx/parse';

/** What a player needs to know of a sound besides its audio. */
export type PlayedSound = Pick<SfxSound, 'name' | 'length' | 'vary' | 'voices' | 'gap'>;

export interface SfxPlayOptions {
  /** 1 is the sound as written. */
  volume?: number;
  /** 2 is an octave up and half as long. */
  pitch?: number;
  /** Context time to play at; default now. */
  when?: number;
}

interface Voice {
  source: AudioScheduledSourceNode;
  nodes: AudioNode[];
}

/** Seconds a sound may ring on after its last layer. */
export const TAIL = 0.05;

/** False for 0, negative numbers, NaN and Infinity. */
function isPositive(value: number): boolean {
  return value > 0 && Number.isFinite(value);
}

export class SfxPlayer<Sound extends PlayedSound = PlayedSound> {
  protected readonly ctx: BaseAudioContext;
  protected readonly destination: AudioNode;
  private readonly random: () => number;
  private sounds = new Map<string, Sound>();
  private limits = new Map<string, { last: number; ends: number[] }>();
  private voices = new Set<Voice>();
  protected rendered: ReadonlyMap<string, AudioBuffer> = new Map();
  protected isDisposed = false;

  constructor(ctx: BaseAudioContext, destination: AudioNode, random: () => number = Math.random) {
    this.ctx = ctx;
    this.destination = destination;
    this.random = random;
  }

  /** Replaces the sounds. `rendered` may still be filling: a sound plays once its buffer is there. */
  use(sounds: readonly Sound[], rendered: ReadonlyMap<string, AudioBuffer>): void {
    this.sounds = new Map(sounds.map((sound) => [sound.name, sound]));
    this.rendered = rendered;
    this.limits.clear();
  }

  play(name: string, options: SfxPlayOptions = {}): boolean {
    if (this.isDisposed) return false;
    const sound = this.sounds.get(name);
    if (!sound) return false;
    const t = options.when ?? this.ctx.currentTime;
    // Web Audio throws on these, and an endless time would block the sound's limit for good.
    if (!Number.isFinite(t) || t < 0) return false;
    if (!this.accept(name, sound, t)) return false;
    // Silent, so build nothing. Web Audio throws on NaN and Infinity, a negative volume would hold at
    // full level (an exponential ramp can't cross zero), and a baked sound at pitch 0 never ends.
    if (!isPositive(options.volume ?? 1) || !isPositive(options.pitch ?? 1)) return true;

    const pitchMul = (options.pitch ?? 1) * (1 + this.variation(sound.vary.pitch));
    const volMul = (options.volume ?? 1) * (1 + this.variation(sound.vary.vol));
    const buffer = this.rendered.get(name);
    if (buffer) {
      this.playBuffer(buffer, t, pitchMul, volMul);
      return true;
    }
    return this.playUnrendered(sound, t, pitchMul, volMul);
  }

  /** Plays a sound that has no buffer yet; false when it can't. */
  protected playUnrendered(_sound: Sound, _t: number, _pitch: number, _volume: number): boolean {
    return false;
  }

  /** Stops every playing voice but leaves the host context open. */
  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    for (const voice of this.voices) {
      voice.source.stop();
      for (const node of voice.nodes) node.disconnect();
    }
  }

  private variation(percent: number): number {
    return (this.random() * 2 - 1) * (percent / 100);
  }

  private accept(name: string, sound: Sound, t: number): boolean {
    const limit = this.limits.get(name) ?? { last: -Infinity, ends: [] };
    limit.ends = limit.ends.filter((end) => end > t);
    if (t - limit.last < sound.gap) return false;
    if (limit.ends.length >= sound.voices) return false;
    limit.last = t;
    limit.ends.push(t + sound.length + TAIL);
    this.limits.set(name, limit);
    return true;
  }

  private playBuffer(buffer: AudioBuffer, t: number, pitch: number, volume: number): void {
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = pitch;
    const gain = this.ctx.createGain();
    gain.gain.value = volume;
    source.connect(gain);
    gain.connect(this.destination);
    this.track({ source, nodes: [gain] });
    source.start(t);
  }

  /** Keeps a voice until it has ended, so `dispose()` can stop it. */
  protected track(voice: Voice): void {
    this.voices.add(voice);
    voice.source.onended = () => {
      this.voices.delete(voice);
      for (const node of voice.nodes) node.disconnect();
    };
  }
}
