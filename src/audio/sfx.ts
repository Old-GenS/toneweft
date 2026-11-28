// One-shot sound-effect player. It owns its own voices and never touches the music Engine.
import type { SfxBank, SfxLayer, SfxSound } from '../sfx/parse';

export interface SfxOptions {
  destination: AudioNode;
  reverb?: AudioNode;
  random?: () => number;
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
    if (!this.accept(name, sound, t)) return false;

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

  private playLayer(layer: SfxLayer, t: number, pitchMul: number, volMul: number): void {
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

    const peak = layer.vol * volMul;
    gain.gain.setValueAtTime(0.0001, s);
    if (layer.attack > 0) gain.gain.linearRampToValueAtTime(peak, s + layer.attack);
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
