// Everything a game needs around the engine: one mixer with a music and an effects bus, a looping
// song per theme with a layer that fades in for a boss, and a bank of one-shot sounds with their own
// reverb. A game supplies its songs, sounds and levels, and calls playMusic() and sfx().
import { Engine } from './engine';
import type { EngineOptions } from './engine';
import { Sfx } from './sfx';
import { parseSfx } from '../sfx/parse';
import { parseSong } from '../music/song';
import type { Song } from '../music/song';

export interface GameTheme {
  /** The `.song` text. */
  song: string;
  /** Bars to loop; default the song's `loop:` header, else every numbered bar (a pickup plays once). */
  loop?: { fromBar: number; toBar: number };
  /** Level in dB that makes this theme as loud as the others; default 0. */
  gainDb?: number;
}

export interface GameAudioOptions<Theme extends string> {
  themes: Record<Theme, GameTheme>;
  /** The `.sfx` bank text. */
  sfx: string;
  /** The track layer that `setIntensity()` fades; default `boss`. */
  layer?: string;
  /** Seconds for that layer to fade; default 1.5. */
  fadeSeconds?: number;
  /** Gain of the music bus at full level; default 0.36, which sits music just under the effects. */
  musicGain?: number;
  /** Gain of the effects bus at full level; default 0.55. */
  sfxGain?: number;
  /** Length in seconds of the reverb that sounds with `verb` use; default 2.8. */
  reverbSeconds?: number;
  /** Options for the music engine, such as `reverbMaxSeconds` to save CPU. */
  engine?: Pick<EngineOptions, 'reverbMaxSeconds' | 'meters'>;
  /** Makes the audio context on the first `init()`; default `new AudioContext()`. */
  createContext?: () => AudioContext;
}

/** What exists once the context does. */
interface Graph {
  ctx: AudioContext;
  musicBus: GainNode;
  sfxBus: GainNode;
  sfxSend: GainNode;
  themeGain: GainNode;
  engine: Engine;
  player: Sfx;
  owned: AudioNode[];
}

export class GameAudio<Theme extends string = string> {
  /** Accepted plays per sound name, for tests and debugging. */
  readonly counts: Record<string, number> = {};
  private readonly options: GameAudioOptions<Theme>;
  private readonly layer: string;
  private readonly musicGain: number;
  private readonly sfxGain: number;
  private readonly songs = new Map<Theme, Song>();
  private graph: Graph | null = null;
  /** The theme loaded in the engine, which trails `theme` while the music is off. */
  private loaded: Theme | null = null;
  private wanted: Theme | null = null;
  private wantsMusic = false;
  private intense = false;
  private musicLevel = 1;
  private sfxLevel = 1;

  constructor(options: GameAudioOptions<Theme>) {
    this.options = options;
    this.layer = options.layer ?? 'boss';
    this.musicGain = options.musicGain ?? 0.36;
    this.sfxGain = options.sfxGain ?? 0.55;
  }

  /** The audio context, or null before `init()`. */
  get ctx(): AudioContext | null { return this.graph?.ctx ?? null; }
  /** The music engine, or null before `init()`. */
  get engine(): Engine | null { return this.graph?.engine ?? null; }
  /** The sound-effect player, or null before `init()`. */
  get player(): Sfx | null { return this.graph?.player ?? null; }
  /** The music bus, for metering; null before `init()`. */
  get musicBus(): GainNode | null { return this.graph?.musicBus ?? null; }
  /** The effects bus, for metering; null before `init()`. */
  get sfxBus(): GainNode | null { return this.graph?.sfxBus ?? null; }
  get ready(): boolean { return this.graph !== null; }
  /** The context's state, or `none` before `init()`. */
  get state(): string { return this.graph?.ctx.state ?? 'none'; }
  /** The theme last asked for, or null. */
  get theme(): Theme | null { return this.wanted; }
  /** True between `playMusic()` and `stopMusic()`, even while the music level is 0. */
  get musicWanted(): boolean { return this.wantsMusic; }
  /** Whether the intensity layer was last asked for. */
  get intensity(): boolean { return this.intense; }

  /**
   * Builds the mixer and starts any theme already asked for. Call it from a click or key press, as
   * browsers require; calling it again only resumes the context.
   */
  async init(): Promise<void> {
    if (!this.graph) {
      this.graph = this.build((this.options.createContext ?? (() => new AudioContext()))());
      this.syncMusic();
    }
    await this.resume();
  }

  /** Stops all audio work, for a hidden page. */
  async suspend(): Promise<void> {
    if (this.graph?.ctx.state === 'running') await this.graph.ctx.suspend();
  }

  /** Carries on after `suspend()`. */
  async resume(): Promise<void> {
    if (this.graph?.ctx.state === 'suspended') await this.graph.ctx.resume();
  }

  /** Loops a theme, with or without its intensity layer. Asking for what already plays does nothing. */
  playMusic(theme: Theme, intense = false): void {
    if (this.wantsMusic && this.wanted === theme && this.intense === intense) return;
    this.wanted = theme;
    this.intense = intense;
    this.wantsMusic = true;
    if (theme === this.loaded) this.setIntensity(intense);
    this.syncMusic();
  }

  /** Stops the music; the next `playMusic()` starts its theme from the top. */
  stopMusic(): void {
    this.wantsMusic = false;
    this.loaded = null;
    this.graph?.engine.pause();
  }

  /** Fades the intensity layer in or out under the playing theme. */
  setIntensity(on: boolean): void {
    this.intense = on;
    this.graph?.engine.setLayerVolume(this.layer, on ? 1 : 0, this.options.fadeSeconds ?? 1.5);
  }

  /**
   * Music level, 0 to 1, squared so a slider feels even to the ear. At 0 the engine pauses, since a
   * muted song costs as much CPU as a loud one; raising it carries on from the same place.
   */
  setMusicLevel(value: number): void {
    this.musicLevel = clampLevel(value) ** 2;
    if (!this.graph) return;
    const { ctx, musicBus } = this.graph;
    musicBus.gain.setTargetAtTime(this.musicGain * this.musicLevel, ctx.currentTime, 0.08);
    this.syncMusic();
  }

  /** Effects level, 0 to 1, on the same curve. */
  setSfxLevel(value: number): void {
    this.sfxLevel = clampLevel(value) ** 2;
    if (!this.graph) return;
    const { ctx, sfxBus, sfxSend } = this.graph;
    sfxBus.gain.setTargetAtTime(this.sfxGain * this.sfxLevel, ctx.currentTime, 0.05);
    sfxSend.gain.setTargetAtTime(this.sfxLevel, ctx.currentTime, 0.05);
  }

  /** Plays a sound from the bank; false when it is unknown, over its limit, or the effects are off. */
  sfx(name: string): boolean {
    if (!this.graph || this.sfxLevel <= 0 || !this.graph.player.play(name)) return false;
    this.counts[name] = (this.counts[name] ?? 0) + 1;
    return true;
  }

  /** Stops everything and removes the mixer. The context stays open: close it if nothing else uses it. */
  dispose(): void {
    if (!this.graph) return;
    this.graph.engine.dispose();
    this.graph.player.dispose();
    for (const node of this.graph.owned) node.disconnect();
    this.graph = null;
    this.loaded = null;
    this.wantsMusic = false;
  }

  /** Makes the engine match what was asked for: the right theme, playing only while it can be heard. */
  private syncMusic(): void {
    if (!this.graph || !this.wantsMusic || this.wanted === null) return;
    const { ctx, engine, themeGain } = this.graph;
    if (this.musicLevel <= 0) {
      engine.pause();
      return;
    }
    const theme = this.wanted;
    if (theme === this.loaded) {
      if (!engine.playing) engine.play();
      return;
    }
    const song = this.songFor(theme);
    if (!song) return;
    const { loop, gainDb = 0 } = this.options.themes[theme];
    engine.load(song);
    const bars = song.bars.filter((bar) => bar.number >= 1);
    if (loop) engine.setLoop(loop);
    else if (!engine.loop && bars.length > 0) engine.setLoop({ fromBar: bars[0].number, toBar: bars[bars.length - 1].number });
    engine.setLayerVolume(this.layer, this.intense ? 1 : 0);
    themeGain.gain.setValueAtTime(10 ** (gainDb / 20), ctx.currentTime);
    engine.play();
    this.loaded = theme;
  }

  private songFor(theme: Theme): Song | null {
    const known = this.songs.get(theme);
    if (known) return known;
    const parsed = parseSong(this.options.themes[theme].song);
    if (!parsed.ok) {
      console.error(`toneweft: could not parse the ${theme} song`, parsed.errors);
      return null;
    }
    this.songs.set(theme, parsed.song);
    return parsed.song;
  }

  private build(ctx: AudioContext): Graph {
    const owned: AudioNode[] = [];
    const own = <T extends AudioNode>(node: T): T => { owned.push(node); return node; };
    const gain = (value: number): GainNode => {
      const node = own(ctx.createGain());
      node.gain.value = value;
      return node;
    };

    const master = gain(0.9);
    const compressor = own(ctx.createDynamicsCompressor());
    compressor.threshold.value = -18;
    compressor.knee.value = 20;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.25;
    master.connect(compressor).connect(ctx.destination);

    const musicBus = gain(this.musicGain * this.musicLevel);
    musicBus.connect(master);
    const themeGain = gain(1);
    themeGain.connect(musicBus);
    // The engine has its own reverb, so music skips the effects reverb below.
    const engine = new Engine(ctx, { ...this.options.engine, destination: themeGain, masterChain: false });

    const sfxBus = gain(this.sfxGain * this.sfxLevel);
    sfxBus.connect(master);
    const reverb = own(ctx.createConvolver());
    reverb.buffer = impulse(ctx, this.options.reverbSeconds ?? 2.8);
    const sfxSend = gain(this.sfxLevel);
    sfxSend.connect(gain(0.5)).connect(reverb).connect(master);
    const player = new Sfx(ctx, { destination: sfxBus, reverb: sfxSend });
    const sounds = parseSfx(this.options.sfx);
    if (sounds.ok) player.load(sounds.bank);
    else console.error('toneweft: could not parse the sound effects', sounds.errors);

    return { ctx, musicBus, sfxBus, sfxSend, themeGain, engine, player, owned };
  }
}

/** A level held to 0..1, so the squaring can't turn -1 into full level or 2 into four times it. */
function clampLevel(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

/** A hall made of decaying noise. */
function impulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2.2;
  }
  return buffer;
}
