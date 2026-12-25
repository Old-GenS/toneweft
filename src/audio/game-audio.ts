// Everything a game needs around the engine: one mixer with a music and an effects bus, a looping
// song per theme with a layer that fades in for a boss, and a bank of one-shot sounds with their own
// reverb. A game supplies its songs, sounds and levels, and calls playMusic() and sfx().
import { Engine, START_LEAD } from './engine';
import type { EngineOptions } from './engine';
import { equalPowerFade, Fader } from './fader';
import { Sfx } from './sfx';
import type { SfxPlayOptions } from './sfx';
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
  /**
   * Seconds one theme takes to fade into the next; default 0, a straight cut. Setting it builds the
   * second engine in `init()`; without it the first crossfade does, a freeze of 0.2 s or more.
   */
  crossfadeSeconds?: number;
  /** How far the music drops while it is ducked, in dB; default -9. */
  duckDb?: number;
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

export interface GameMusicOptions {
  /** Seconds to fade from the theme that is playing; default the game's `crossfadeSeconds`. */
  crossfade?: number;
}

export interface GameSfxOptions extends SfxPlayOptions {
  /** Turns the music down while this sound plays, for a victory sting or a boss warning. */
  duck?: boolean;
}

/** How long the music takes to drop when it is ducked, and to come back. */
const DUCK_ATTACK = 0.08;
const DUCK_RELEASE = 0.6;
/** How long a song cut by another takes to go quiet; the engine fades its voices this fast too. */
const CUT_FADE = 0.03;

/** One song player with its own level: two of them cross over in a crossfade. */
interface Deck<Theme> {
  engine: Engine;
  themeGain: GainNode;
  fader: Fader;
  /** The theme loaded, which trails the one asked for while the music is off. */
  loaded: Theme | null;
}

/** What exists once the context does. */
interface Graph<Theme> {
  ctx: AudioContext;
  musicBus: GainNode;
  sfxBus: GainNode;
  sfxSend: GainNode;
  /** Both decks play into this gain, which ducks the music. */
  duckGain: GainNode;
  ducker: Fader;
  /** The deck playing the wanted theme. */
  deck: Deck<Theme>;
  /** The deck fading out, or idle; made in `init()` with `crossfadeSeconds`, else at the first crossfade. */
  other: Deck<Theme> | null;
  player: Sfx;
  /** Seconds each sound lasts. */
  lengths: Map<string, number>;
  owned: AudioNode[];
}

export class GameAudio<Theme extends string = string> {
  /** Accepted plays per sound name, for tests and debugging. */
  readonly counts: Record<string, number> = {};
  private readonly options: GameAudioOptions<Theme>;
  private readonly layer: string;
  private readonly crossfadeSeconds: number;
  private readonly duckLevel: number;
  private readonly musicGain: number;
  private readonly sfxGain: number;
  private readonly songs = new Map<Theme, Song>();
  private graph: Graph<Theme> | null = null;
  private retireTimer: ReturnType<typeof setTimeout> | null = null;
  /** Context time until which the music stays ducked. */
  private duckedUntil = 0;
  private wanted: Theme | null = null;
  private wantsMusic = false;
  private intense = false;
  private musicLevel = 1;
  private sfxLevel = 1;

  constructor(options: GameAudioOptions<Theme>) {
    this.options = options;
    this.layer = options.layer ?? 'boss';
    this.crossfadeSeconds = options.crossfadeSeconds ?? 0;
    this.duckLevel = 10 ** (Math.min(options.duckDb ?? -9, 0) / 20);
    this.musicGain = options.musicGain ?? 0.36;
    this.sfxGain = options.sfxGain ?? 0.55;
  }

  /** The audio context, or null before `init()`. */
  get ctx(): AudioContext | null { return this.graph?.ctx ?? null; }
  /** The engine playing the current theme, or null before `init()`. A crossfade changes which one. */
  get engine(): Engine | null { return this.graph?.deck.engine ?? null; }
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

  /**
   * Loops a theme, with or without its intensity layer. Asking for what already plays does nothing.
   * A crossfade needs music playing to fade from, and costs two songs' CPU while it lasts. Going back
   * to a theme that is still fading out picks it up where it is.
   */
  playMusic(theme: Theme, intense = false, options: GameMusicOptions = {}): void {
    if (this.wantsMusic && this.wanted === theme && this.intense === intense) return;
    this.wanted = theme;
    this.intense = intense;
    this.wantsMusic = true;
    if (theme === this.graph?.deck.loaded) this.setIntensity(intense);
    this.syncMusic(options.crossfade ?? this.crossfadeSeconds);
  }

  /** Stops the music; the next `playMusic()` starts its theme from the top. */
  stopMusic(): void {
    this.wantsMusic = false;
    if (!this.graph) return;
    this.graph.deck.engine.pause();
    this.graph.deck.loaded = null;
    this.retireOther();
  }

  /** Fades the intensity layer in or out under the playing theme. */
  setIntensity(on: boolean): void {
    this.intense = on;
    this.graph?.deck.engine.setLayerVolume(this.layer, on ? 1 : 0, this.options.fadeSeconds ?? 1.5);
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
  sfx(name: string, options: GameSfxOptions = {}): boolean {
    if (!this.graph || this.sfxLevel <= 0 || !this.graph.player.play(name, options)) return false;
    this.counts[name] = (this.counts[name] ?? 0) + 1;
    if (options.duck) this.duckMusic(this.graph.lengths.get(name) ?? 0, options.when);
    return true;
  }

  /**
   * Turns the music down by `duckDb` for `seconds`, then brings it back: for a voice line or a
   * cutscene. Ducks that overlap join up, and never add. `when` is a context time; default now.
   */
  duckMusic(seconds: number, when?: number): void {
    if (!this.graph || !(seconds > 0) || !Number.isFinite(seconds)) return;
    const now = this.graph.ctx.currentTime;
    const at = when !== undefined && Number.isFinite(when) ? Math.max(now, when) : now;
    // A duck already running holds until this one ends, so its start doesn't matter.
    const start = this.duckedUntil > now ? now : at;
    this.duckedUntil = Math.max(this.duckedUntil, at + seconds, start + DUCK_ATTACK);
    this.graph.ducker.fade(now, [
      { time: start, level: this.graph.ducker.levelAt(now) },
      { time: start + DUCK_ATTACK, level: this.duckLevel },
      { time: this.duckedUntil, level: this.duckLevel },
      { time: this.duckedUntil + DUCK_RELEASE, level: 1 },
    ]);
  }

  /** Stops everything and removes the mixer. The context stays open: close it if nothing else uses it. */
  dispose(): void {
    if (!this.graph) return;
    if (this.retireTimer !== null) clearTimeout(this.retireTimer);
    this.retireTimer = null;
    this.duckedUntil = 0;
    this.graph.deck.engine.dispose();
    this.graph.other?.engine.dispose();
    this.graph.player.dispose();
    for (const node of this.graph.owned) node.disconnect();
    this.graph = null;
    this.wantsMusic = false;
  }

  /** Makes the engine match what was asked for: the right theme, playing only while it can be heard. */
  private syncMusic(crossfade = 0): void {
    if (!this.graph || !this.wantsMusic || this.wanted === null) return;
    const { deck } = this.graph;
    if (this.musicLevel <= 0) {
      deck.engine.pause();
      this.retireOther();
      return;
    }
    const theme = this.wanted;
    if (theme === deck.loaded) {
      if (!deck.engine.playing) deck.engine.play();
      return;
    }
    const song = this.songFor(theme);
    if (!song) return;
    if (crossfade > 0 && Number.isFinite(crossfade) && deck.engine.playing) {
      this.crossfadeTo(this.graph, theme, song, crossfade);
      return;
    }
    this.retireOther();
    const now = this.graph.ctx.currentTime;
    this.start(deck, theme, song, now);
    deck.fader.fade(now, [{ time: now + CUT_FADE, level: 1 }]);
  }

  /** Loads a theme into a deck and plays it from the top; its level applies from `at`. */
  private start(deck: Deck<Theme>, theme: Theme, song: Song, at: number): void {
    const { engine, themeGain } = deck;
    const { loop, gainDb = 0 } = this.options.themes[theme];
    engine.load(song);
    const bars = song.bars.filter((bar) => bar.number >= 1);
    if (loop) engine.setLoop(loop);
    else if (!engine.loop && bars.length > 0) engine.setLoop({ fromBar: bars[0].number, toBar: bars[bars.length - 1].number });
    engine.setLayerVolume(this.layer, this.intense ? 1 : 0);
    themeGain.gain.setValueAtTime(10 ** (gainDb / 20), at);
    engine.play();
    deck.loaded = theme;
  }

  private crossfadeTo(graph: Graph<Theme>, theme: Theme, song: Song, seconds: number): void {
    const now = graph.ctx.currentTime;
    const from = graph.deck;
    const to = graph.other ?? this.buildDeck(graph.ctx, graph.duckGain, graph.owned);
    let start = now;
    if (to.loaded === theme && to.engine.playing) {
      to.engine.setLayerVolume(this.layer, this.intense ? 1 : 0, seconds);
      to.fader.fade(now, equalPowerFade(to.fader.levelAt(now), 1, now, seconds));
    } else {
      // The engine starts a song START_LEAD later, so the old one holds its level until then.
      start = now + START_LEAD;
      this.start(to, theme, song, now + CUT_FADE);
      to.fader.fade(now, [{ time: now + CUT_FADE, level: 0 }, ...equalPowerFade(0, 1, start, seconds)]);
    }
    from.fader.fade(now, [
      { time: start, level: from.fader.levelAt(now) },
      ...equalPowerFade(from.fader.levelAt(now), 0, start, seconds),
    ]);
    graph.deck = to;
    graph.other = from;
    this.retireAt(start + seconds);
  }

  /** Stops the deck that is fading out once the context reaches `end`, which waits while suspended. */
  private retireAt(end: number): void {
    if (this.retireTimer !== null) clearTimeout(this.retireTimer);
    const left = end - (this.graph?.ctx.currentTime ?? end);
    this.retireTimer = setTimeout(() => {
      if (this.graph && this.graph.ctx.currentTime < end) this.retireAt(end);
      else this.retireOther();
    }, Math.max(left * 1000, 100));
  }

  /** Stops the deck that is fading out, if there is one. */
  private retireOther(): void {
    if (this.retireTimer !== null) clearTimeout(this.retireTimer);
    this.retireTimer = null;
    if (!this.graph?.other) return;
    this.graph.other.engine.pause();
    this.graph.other.loaded = null;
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

  private build(ctx: AudioContext): Graph<Theme> {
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
    const duckGain = gain(1);
    duckGain.connect(musicBus);
    const deck = this.buildDeck(ctx, duckGain, owned);
    const other = this.crossfadeSeconds > 0 ? this.buildDeck(ctx, duckGain, owned) : null;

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

    const lengths = new Map(sounds.ok ? sounds.bank.sounds.map((sound) => [sound.name, sound.length]) : []);

    return { ctx, musicBus, sfxBus, sfxSend, duckGain, ducker: new Fader(duckGain.gain), deck, other, player, lengths, owned };
  }

  private buildDeck(ctx: AudioContext, output: AudioNode, owned: AudioNode[]): Deck<Theme> {
    const themeGain = ctx.createGain();
    const fade = ctx.createGain();
    themeGain.connect(fade).connect(output);
    owned.push(themeGain, fade);
    // The engine has its own reverb, so music skips the effects reverb.
    const engine = new Engine(ctx, { ...this.options.engine, destination: themeGain, masterChain: false });
    return { engine, themeGain, fader: new Fader(fade.gain), loaded: null };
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
