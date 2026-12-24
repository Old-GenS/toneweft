// One-shot sound-effect player. It owns its own voices and never touches the music Engine.
import type { SfxBank, SfxLayer, SfxSound } from '../sfx/parse';

export interface SfxOptions {
  destination: AudioNode;
  reverb?: AudioNode;
  random?: () => number;
}

export interface SfxBakeOptions {
  /** Baked variations per sound that has a `vary` line; default 4. A sound without one bakes once. */
  variations?: number;
  /** Sample rate of the baked buffers; default 22050. */
  sampleRate?: number;
}

/** One baked variation: the dry sound, and its reverb send when a layer has `verb`. */
interface BakedSound {
  dry: AudioBuffer;
  wet: AudioBuffer | null;
}

export interface SfxPlayOptions {
  volume?: number;
  pitch?: number;
  when?: number;
}

interface AcceptedPlay {
  start: number;
  end: number;
}

interface Voice {
  source: AudioScheduledSourceNode;
  nodes: AudioNode[];
}

const TAIL = 0.05;

/** False for 0, negative numbers, NaN and Infinity. */
function isPositive(value: number): boolean {
  return value > 0 && Number.isFinite(value);
}

export class Sfx {
  private readonly ctx: BaseAudioContext;
  private readonly destination: AudioNode;
  private readonly reverb: AudioNode | undefined;
  private readonly random: () => number;
  private readonly noise: AudioBuffer;
  private bank: SfxBank = { sounds: [] };
  private sounds = new Map<string, SfxSound>();
  private limits = new Map<string, { last: number; plays: AcceptedPlay[] }>();
  private voices = new Set<Voice>();
  private baked = new Map<string, BakedSound[]>();
  private isDisposed = false;

  constructor(ctx: BaseAudioContext, options: SfxOptions) {
    this.ctx = ctx;
    this.destination = options.destination;
    this.reverb = options.reverb;
    this.random = options.random ?? Math.random;
    const length = Math.floor(1.5 * ctx.sampleRate);
    this.noise = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
  }

  /** Replaces the loaded bank and clears every sound's limit state. */
  load(bank: SfxBank): void {
    this.bank = bank;
    this.sounds = new Map(bank.sounds.map((sound) => [sound.name, sound]));
    this.limits.clear();
    this.baked.clear();
  }

  /**
   * Renders every sound in the loaded bank into buffers, so `play()` starts one buffer source per
   * sound instead of building oscillators, filters and envelopes. Each sound with a `vary` line gets
   * several variations and `play()` picks one at random. `limit` works as before; `pitch` on a play
   * changes the playback rate. Needs `OfflineAudioContext`, so it runs in a browser. `load()` clears
   * the bake.
   */
  async bake(options: SfxBakeOptions = {}): Promise<void> {
    if (this.isDisposed) return;
    const rate = options.sampleRate ?? 22050;
    const baked = new Map<string, BakedSound[]>();
    for (const sound of this.bank.sounds) {
      const varies = sound.vary.pitch > 0 || sound.vary.vol > 0;
      const count = varies ? Math.max(1, options.variations ?? 4) : 1;
      const wet = this.reverb !== undefined && sound.layers.some((layer) => layer.verb > 0);
      const length = Math.ceil((sound.length + TAIL) * rate);
      const variants: BakedSound[] = [];
      for (let index = 0; index < count; index += 1) {
        // Spread the variations evenly over the vary range, pitch and volume in opposite orders.
        const spread = count === 1 ? 0 : -1 + (2 * index) / (count - 1);
        const pitchMul = 1 + spread * (sound.vary.pitch / 100);
        const volMul = 1 - spread * (sound.vary.vol / 100);
        const ctx = new OfflineAudioContext(2, length, rate);
        const merger = ctx.createChannelMerger(2);
        merger.connect(ctx.destination);
        const dryOut = ctx.createGain();
        dryOut.connect(merger, 0, 0);
        const wetOut = ctx.createGain();
        wetOut.connect(merger, 0, 1);
        const renderer = new Sfx(ctx, { destination: dryOut, reverb: wet ? wetOut : undefined });
        for (const layer of sound.layers) renderer.playLayer(layer, 0, pitchMul, volMul);
        const rendered = await ctx.startRendering();
        const dry = this.ctx.createBuffer(1, length, rate);
        dry.copyToChannel(rendered.getChannelData(0), 0);
        let wetBuffer: AudioBuffer | null = null;
        if (wet) {
          wetBuffer = this.ctx.createBuffer(1, length, rate);
          wetBuffer.copyToChannel(rendered.getChannelData(1), 0);
        }
        variants.push({ dry, wet: wetBuffer });
      }
      baked.set(sound.name, variants);
    }
    if (!this.isDisposed) this.baked = baked;
  }

  /** Whether `bake()` has rendered the loaded bank. */
  get isBaked(): boolean {
    return this.baked.size > 0;
  }

  /** Bytes the baked buffers take, as 32-bit floats; 0 before `bake()`. */
  get bakedBytes(): number {
    let bytes = 0;
    for (const variants of this.baked.values()) {
      for (const variant of variants) bytes += (variant.dry.length + (variant.wet?.length ?? 0)) * 4;
    }
    return bytes;
  }

  has(name: string): boolean {
    return this.sounds.has(name);
  }

  get names(): string[] {
    return this.bank.sounds.map((sound) => sound.name);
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

    const variants = this.baked.get(name);
    if (variants) {
      const variant = variants[Math.min(variants.length - 1, Math.floor(this.random() * variants.length))];
      this.playBuffer(variant.dry, this.destination, t, options);
      if (variant.wet && this.reverb) this.playBuffer(variant.wet, this.reverb, t, options);
      return true;
    }

    const pitchMul = (options.pitch ?? 1) * (1 + this.variation(sound.vary.pitch));
    const volMul = (options.volume ?? 1) * (1 + this.variation(sound.vary.vol));
    for (const layer of sound.layers) {
      this.playLayer(layer, t, pitchMul, volMul);
    }
    return true;
  }

  /** Stops every playing voice but leaves the host context open. */
  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    for (const voice of this.voices) {
      try {
        voice.source.stop();
      } catch {
        // Already stopped or never started; nothing else to do.
      }
      for (const node of voice.nodes) {
        try {
          node.disconnect();
        } catch {
          // A node may already be disconnected by its onended handler.
        }
      }
    }
    this.voices.clear();
    this.limits.clear();
    this.baked.clear();
  }

  get disposed(): boolean {
    return this.isDisposed;
  }

  private variation(percent: number): number {
    return (this.random() * 2 - 1) * (percent / 100);
  }

  private accept(name: string, sound: SfxSound, t: number): boolean {
    const limit = this.limits.get(name) ?? { last: -Infinity, plays: [] };
    limit.plays = limit.plays.filter((play) => play.end > t);
    if (t - limit.last < sound.gap) return false;
    if (limit.plays.length >= sound.voices) return false;
    limit.last = t;
    limit.plays.push({ start: t, end: t + sound.length + TAIL });
    this.limits.set(name, limit);
    return true;
  }

  private playBuffer(buffer: AudioBuffer, out: AudioNode, t: number, options: SfxPlayOptions): void {
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = options.pitch ?? 1;
    const gain = this.ctx.createGain();
    gain.gain.value = options.volume ?? 1;
    source.connect(gain);
    gain.connect(out);
    const nodes: AudioNode[] = [gain];
    const voice: Voice = { source, nodes };
    this.voices.add(voice);
    source.onended = () => {
      this.voices.delete(voice);
      gain.disconnect();
    };
    source.start(t);
  }

  private playLayer(layer: SfxLayer, t: number, pitchMul: number, volMul: number): void {
    const peak = layer.vol * volMul;
    const s = t + layer.at;
    const end = s + layer.dur;
    const stop = end + TAIL;
    const gain = this.ctx.createGain();
    const nodes: AudioNode[] = [gain];
    let source: AudioScheduledSourceNode;

    if (layer.kind === 'tone') {
      const osc = this.ctx.createOscillator();
      osc.type = layer.wave ?? 'sine';
      osc.frequency.setValueAtTime(layer.from * pitchMul, s);
      if (layer.to !== layer.from) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, layer.to * pitchMul), end);
      }
      osc.connect(gain);
      nodes.push(osc);
      source = osc;
    } else {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noise;
      noise.loop = true;
      const filter = this.ctx.createBiquadFilter();
      filter.type = layer.filter ?? 'lowpass';
      filter.Q.value = layer.q;
      filter.frequency.setValueAtTime(layer.from * pitchMul, s);
      if (layer.to !== layer.from) {
        filter.frequency.exponentialRampToValueAtTime(Math.max(40, layer.to * pitchMul), end);
      }
      noise.connect(filter);
      filter.connect(gain);
      nodes.push(noise, filter);
      source = noise;
    }

    // The attack must end before the decay does. Web Audio sorts events by time, so a later attack
    // would play after the decay and leave the sound at full level until the source stops.
    const attack = layer.attack < layer.dur ? layer.attack : layer.dur / 2;
    gain.gain.setValueAtTime(0.0001, s);
    if (attack > 0) gain.gain.linearRampToValueAtTime(peak, s + attack);
    else gain.gain.setValueAtTime(peak, s);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);

    gain.connect(this.destination);
    if (layer.verb > 0 && this.reverb) {
      const send = this.ctx.createGain();
      send.gain.value = layer.verb;
      gain.connect(send);
      send.connect(this.reverb);
      nodes.push(send);
    }

    const voice: Voice = { source, nodes };
    this.voices.add(voice);
    source.onended = () => {
      this.voices.delete(voice);
      for (const node of nodes) {
        try {
          node.disconnect();
        } catch {
          // Already disconnected by dispose().
        }
      }
    };
    source.start(s);
    source.stop(stop);
  }
}
