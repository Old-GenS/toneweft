// Everything a game needs for its audio: a mixer with a music and an effects bus, one looping song at a
// time with a layer that fades in for a boss, and a bank of one-shot sounds. A
// game names its files once and calls playMusic() and sfx(). See docs/games.md.
import { parseSfx } from '../sfx/parse';
import type { SfxBank } from '../sfx/parse';
import { equalPowerFade, Fader } from './fader';
import { Hints, suggest } from './hints';
import { Sfx } from './sfx';
import type { SfxPlayOptions } from './sfx-player';
import { CUT_FADE } from './song';
import type { GameSong } from './song';
import { downloadSong, openSong } from './song-files';
import type { SongFiles } from './song-files';

export interface GameAudioOptions<Theme extends string = string> {
  /** Address of the folder with the songs, such as `music/`: `playMusic('boss')` plays `music/boss.song`. */
  music?: string;
  /** Address of the `.sfx` file. */
  sfx?: string;
  /** Level in dB for songs that are louder or quieter than the rest, such as `{ boss: -3 }`. */
  gainDb?: Partial<Record<Theme, number>>;
  /** The track layer that `setIntensity()` fades; default `boss`. */
  layer?: string;
  /** Seconds for that layer to fade; default 1.5. */
  fadeSeconds?: number;
  /** Seconds one song takes to fade into the next; default 0, a straight cut. */
  crossfadeSeconds?: number;
  /** How far the music drops while it is ducked, in dB; default -9. */
  duckDb?: number;
  /** Gain of the music bus at full level; default 0.36, which sits music just under the effects. */
  musicGain?: number;
  /** Gain of the effects bus at full level; default 0.55. */
  sfxGain?: number;
  /** Length in seconds of the reverb that sounds with `verb` ring in; default 2.8. Longer takes more memory. */
  reverbSeconds?: number;
  /** Makes the audio context on the first `init()`; default `new AudioContext()`. */
  createContext?: () => AudioContext;
}

const OPTIONS: Record<keyof GameAudioOptions, true> = {
  music: true, sfx: true, gainDb: true, layer: true, fadeSeconds: true, crossfadeSeconds: true, duckDb: true,
  musicGain: true, sfxGain: true, reverbSeconds: true, createContext: true,
};

export interface GameMusicOptions {
  /** Seconds to fade from the song that is playing; default the game's `crossfadeSeconds`. */
  crossfade?: number;
}

export interface GameSfxOptions extends SfxPlayOptions {
  /** Turns the music down while this sound plays, for a victory sting or a boss warning. */
  duck?: boolean;
}

/** How long the music takes to drop when it is ducked, and to come back. */
const DUCK_ATTACK = 0.08;
const DUCK_RELEASE = 0.6;

/** An open song with its place in the mixer. */
interface Slot<Theme> {
  theme: Theme;
  song: GameSong;
  fade: GainNode;
  fader: Fader;
  playing: boolean;
  /** Set by stopMusic(): the next play starts from the top instead of fading back in. */
  stopped: boolean;
  /** Waits for a fade-out to end. */
  timer: ReturnType<typeof setTimeout> | null;
}

/** A song on its way: downloaded first, and opened once there is an audio context. */
interface Entry<Theme> {
  files: Promise<SongFiles>;
  opening: Promise<Slot<Theme> | null> | null;
  slot: Slot<Theme> | null;
}

/** What exists once the context does. */
interface Graph {
  ctx: AudioContext;
  musicBus: GainNode;
  sfxBus: GainNode;
  /** Every song plays into this gain, which ducks the music. */
  duckGain: GainNode;
  ducker: Fader;
  player: Sfx;
  owned: AudioNode[];
}

export class GameAudio<Theme extends string = string> {
  /** Accepted plays per sound name, for tests and debugging. */
  readonly counts: Record<string, number> = {};
  private readonly options: GameAudioOptions<Theme>;
  private readonly folder: string;
  private readonly layer: string;
  private readonly duckLevel: number;
  private readonly musicGain: number;
  private readonly sfxGain: number;
  private readonly hints = new Hints();
  private readonly songs = new Map<Theme, Entry<Theme>>();
  /** The songs asked for with `load()`, kept in memory until the next `load()`. */
  private kept: readonly Theme[] = [];
  private bank: SfxBank | null = null;
  /** Sounds with a mistake in the file, which is reported once, when it loads. */
  private broken: readonly string[] = [];
  /** Between suspend() and resume(), when a sound would wait and play late. */
  private paused = false;
  private readonly bankLoaded: Promise<void>;
  private graph: Graph | null = null;
  private current: Slot<Theme> | null = null;
  /** Context time until which the music stays ducked. */
  private duckedUntil = 0;
  private wanted: Theme | null = null;
  private wantsMusic = false;
  private intense = false;
  private musicLevel = 1;
  private sfxLevel = 1;

  constructor(options: GameAudioOptions<Theme> = {}) {
    for (const key of Object.keys(options)) {
      if (!(key in OPTIONS)) this.hints.error(`GameAudio has no option '${key}'.${suggest(key, Object.keys(OPTIONS))}`);
    }
    if (options.music === undefined && options.sfx === undefined) {
      this.hints.error("GameAudio needs to know your files: new GameAudio({ music: 'music/', sfx: 'sounds.sfx' })");
    }
    this.options = options;
    this.folder = options.music === undefined ? '' : `${options.music.replace(/\/+$/, '')}/`;
    this.layer = options.layer ?? 'boss';
    this.duckLevel = 10 ** (Math.min(options.duckDb ?? -9, 0) / 20);
    this.musicGain = options.musicGain ?? 0.36;
    this.sfxGain = options.sfxGain ?? 0.55;
    this.bankLoaded = this.loadBank();
  }

  /** The audio context, or null before `init()`. */
  get ctx(): AudioContext | null { return this.graph?.ctx ?? null; }
  /** The music bus, for metering; null before `init()`. */
  get musicBus(): GainNode | null { return this.graph?.musicBus ?? null; }
  /** The effects bus, for metering; null before `init()`. */
  get sfxBus(): GainNode | null { return this.graph?.sfxBus ?? null; }
  get ready(): boolean { return this.graph !== null; }
  /** The context's state, or `none` before `init()`. */
  get state(): string { return this.graph?.ctx.state ?? 'none'; }
  /** The song last asked for, or null. */
  get theme(): Theme | null { return this.wanted; }
  /** What is playing and from where: `files` once baked, else `live`. Null while nothing plays. */
  get playing(): { theme: Theme; source: 'files' | 'live' } | null {
    return this.current && { theme: this.current.theme, source: this.current.song.source };
  }
  /** True between `playMusic()` and `stopMusic()`, even while the music level is 0. */
  get musicWanted(): boolean { return this.wantsMusic; }
  /** Whether the intensity layer was last asked for. */
  get intensity(): boolean { return this.intense; }

  /**
   * Builds the mixer and starts any song already asked for. Call it from a click or key press, as
   * browsers require; calling it again only resumes the context. Resolves when sounds can play.
   */
  async init(): Promise<void> {
    if (!this.graph) {
      this.graph = this.build((this.options.createContext ?? (() => new AudioContext()))());
      this.loadPlayer();
      this.dropUnused();
      for (const theme of this.songs.keys()) void this.open(theme);
      this.syncMusic();
    }
    await Promise.all([this.resume(), this.bankLoaded]);
  }

  /** Freezes the music and every sound, for a paused game or a hidden page. */
  async suspend(): Promise<void> {
    this.paused = true;
    if (this.graph?.ctx.state === 'running') await this.graph.ctx.suspend();
  }

  /** Carries on after `suspend()`. */
  async resume(): Promise<void> {
    this.paused = false;
    if (this.graph?.ctx.state === 'suspended') await this.graph.ctx.resume();
  }

  /**
   * Gets songs ready, so they start at once when asked for, and drops the others: name every song the
   * next scene needs. Optional: without it a song is fetched when it is first played, while the last one
   * plays on. Works before `init()` too.
   */
  async load(...themes: Theme[]): Promise<void> {
    if (!this.hasMusic(themes[0] ?? '')) return;
    this.kept = themes;
    this.dropUnused();
    await Promise.all(themes.map((theme) => this.open(theme)));
  }

  /**
   * Loops a song, with or without its intensity layer. Asking for what already plays does nothing. The
   * song that is playing carries on until the new one is ready. Going back to a song that is still
   * fading out picks it up where it is.
   */
  playMusic(theme: Theme, intense = false, options: GameMusicOptions = {}): void {
    if (!this.hasMusic(theme)) return;
    if (this.wantsMusic && this.wanted === theme && this.intense === intense) return;
    this.wanted = theme;
    this.wantsMusic = true;
    this.setIntensity(intense);
    // The download can start before the click that allows sound.
    if (!this.graph && this.musicLevel > 0 && typeof AudioContext !== 'undefined') void this.open(theme);
    this.syncMusic(options.crossfade ?? this.options.crossfadeSeconds);
  }

  /** Stops the music; the next `playMusic()` starts its song from the top. */
  stopMusic(): void {
    this.wantsMusic = false;
    if (this.current) this.current.stopped = true;
    this.fadeOut(CUT_FADE);
  }

  /** Fades the intensity layer in or out under the playing song. */
  setIntensity(on: boolean): void {
    this.intense = on;
    if (this.current && this.current.theme === this.wanted) this.fadeIntensity(this.current, this.options.fadeSeconds ?? 1.5);
  }

  /**
   * Music level, 0 to 1, squared so a slider feels even to the ear. The song plays on in silence at 0,
   * but no song is fetched or started until the level is raised.
   */
  setMusicLevel(value: number): void {
    this.musicLevel = this.level(value) ** 2;
    if (!this.graph) return;
    const { ctx, musicBus } = this.graph;
    musicBus.gain.setTargetAtTime(this.musicGain * this.musicLevel, ctx.currentTime, 0.08);
    this.syncMusic();
  }

  /** Effects level, 0 to 1, on the same curve. */
  setSfxLevel(value: number): void {
    this.sfxLevel = this.level(value) ** 2;
    if (!this.graph) return;
    const { ctx, sfxBus } = this.graph;
    sfxBus.gain.setTargetAtTime(this.sfxGain * this.sfxLevel, ctx.currentTime, 0.05);
  }

  /** Plays a sound; false when it is unknown, over its `limit`, or the effects are off, paused or not ready. */
  sfx(name: string, options: GameSfxOptions = {}): boolean {
    if (this.options.sfx === undefined) {
      this.hints.error(`sfx('${name}') needs the sfx option: new GameAudio({ sfx: 'sounds.sfx' })`);
      return false;
    }
    const sound = this.bank?.sounds.find((known) => known.name === name);
    if (this.bank && !sound && !this.broken.includes(name)) {
      this.hints.error(`no sound called '${name}' in ${this.options.sfx}.${suggest(name, this.bank.sounds.map((known) => known.name))}`);
    }
    if (!this.graph || this.paused || !sound || this.sfxLevel <= 0 || !this.graph.player.play(name, options)) return false;
    this.counts[name] = (this.counts[name] ?? 0) + 1;
    if (options.duck) this.duckMusic(sound.length, options.when);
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
    this.wantsMusic = false;
    this.current = null;
    this.kept = [];
    this.duckedUntil = 0;
    this.paused = false;
    for (const theme of [...this.songs.keys()]) this.drop(theme);
    this.graph.player.dispose();
    for (const node of this.graph.owned) node.disconnect();
    this.graph = null;
  }

  private hasMusic(theme: string): boolean {
    if (this.options.music !== undefined) return true;
    this.hints.error(`playing '${theme}' needs the music option, the folder with your songs: new GameAudio({ music: 'music/' })`);
    return false;
  }

  /** A level held to 0..1, so the squaring can't turn -1 into full level or 2 into four times it. */
  private level(value: number): number {
    if (value >= 0 && value <= 1) return value;
    this.hints.error(`levels go from 0 to 1, not ${value}`);
    return value > 1 ? 1 : 0;
  }

  private async loadBank(): Promise<void> {
    const { sfx } = this.options;
    // A game module may also be imported where there is no audio, such as in its tests.
    if (sfx === undefined || typeof AudioContext === 'undefined') return;
    let text: string;
    try {
      const response = await fetch(sfx);
      if (!response.ok) throw new Error(`the server answered ${response.status}`);
      text = await response.text();
      if (text.trimStart().startsWith('<')) throw new Error('the server answered with a web page');
    } catch (error) {
      this.hints.error(`could not load the sounds at ${sfx}: ${(error as Error).message}. Is the address right?`);
      return;
    }
    const parsed = parseSfx(text);
    if (!parsed.ok) this.hints.error(`${sfx} has mistakes, and the sounds they are in won't play:\n${parsed.errors.join('\n')}`);
    this.bank = parsed.bank;
    this.broken = parsed.ok ? [] : parsed.broken;
    this.loadPlayer();
  }

  private loadPlayer(): void {
    if (!this.graph || !this.bank) return;
    this.graph.player.load(this.bank).catch((error: unknown) => {
      // Sounds still play, built from oscillators each time.
      console.warn('toneweft: could not render the sound effects', error);
    });
  }

  /** Fetches a song, and opens it once there is a context. Null when it can't play. */
  private async open(theme: Theme): Promise<Slot<Theme> | null> {
    let entry = this.songs.get(theme);
    if (!entry) {
      entry = { files: downloadSong(this.folder, theme), opening: null, slot: null };
      this.songs.set(theme, entry);
    }
    const mine = entry;
    try {
      const files = await mine.files;
      if (!this.graph || this.songs.get(theme) !== mine) return null;
      mine.opening ??= this.openSlot(this.graph, mine, theme, files);
      return await mine.opening;
    } catch (error) {
      this.hints.error((error as Error).message);
      // Forget it, so asking again tries again.
      if (this.songs.get(theme) === mine) this.songs.delete(theme);
      return null;
    }
  }

  private async openSlot({ ctx, duckGain }: Graph, entry: Entry<Theme>, theme: Theme, files: SongFiles): Promise<Slot<Theme> | null> {
    const song = await openSong(ctx, files);
    // Dropped while it opened, by load() or dispose().
    if (this.songs.get(theme) !== entry) {
      song.dispose();
      return null;
    }
    const trim = ctx.createGain();
    trim.gain.value = 10 ** ((this.options.gainDb?.[theme] ?? 0) / 20);
    const fade = ctx.createGain();
    song.output.connect(trim).connect(fade).connect(duckGain);
    entry.slot = { theme, song, fade, fader: new Fader(fade.gain, 0), playing: false, stopped: false, timer: null };
    return entry.slot;
  }

  /** Makes the music match what was asked for. */
  private syncMusic(crossfade = 0): void {
    if (!this.graph || !this.wantsMusic || this.wanted === null || this.current?.theme === this.wanted) return;
    if (this.musicLevel <= 0) {
      this.fadeOut(CUT_FADE);
      return;
    }
    const theme = this.wanted;
    const seconds = crossfade > CUT_FADE && Number.isFinite(crossfade) ? crossfade : CUT_FADE;
    const ready = this.songs.get(theme)?.slot;
    if (ready) this.switchTo(ready, seconds);
    else {
      void this.open(theme).then((slot) => {
        if (slot && this.wantsMusic && this.wanted === theme && this.current !== slot && this.musicLevel > 0) this.switchTo(slot, seconds);
      });
    }
  }

  private switchTo(slot: Slot<Theme>, seconds: number): void {
    if (!this.graph) return;
    // Still fading out after stopMusic(): it starts again once it is quiet, in fadedOut().
    if (slot.playing && slot.stopped) return;
    const now = this.graph.ctx.currentTime;
    let start = now;
    this.clearTimer(slot);
    if (slot.playing) {
      this.fadeIntensity(slot, seconds);
      slot.fader.fade(now, equalPowerFade(slot.fader.levelAt(now), 1, now, seconds));
    } else {
      this.fadeIntensity(slot, 0);
      start = slot.song.start();
      // Alone, or on a cut, it plays its first note at full level.
      const alone = !this.current || seconds <= CUT_FADE;
      slot.fader.fade(now, alone ? [{ time: start, level: 1 }] : equalPowerFade(0, 1, start, seconds));
    }
    this.fadeOut(seconds, start);
    slot.playing = true;
    slot.stopped = false;
    this.current = slot;
    this.dropUnused();
  }

  /** Fades the playing song out from `start`, then stops it. */
  private fadeOut(seconds: number, start?: number): void {
    const slot = this.current;
    if (!slot || !this.graph) return;
    const now = this.graph.ctx.currentTime;
    const from = start ?? now;
    const level = slot.fader.levelAt(now);
    slot.fader.fade(now, [{ time: from, level }, ...equalPowerFade(level, 0, from, seconds)]);
    this.current = null;
    this.waitFor(slot, from + seconds);
  }

  /** Stops a song once the context reaches `end`, which waits while it is suspended. */
  private waitFor(slot: Slot<Theme>, end: number): void {
    this.clearTimer(slot);
    const left = end - (this.graph?.ctx.currentTime ?? end);
    slot.timer = setTimeout(() => {
      if (this.graph && this.graph.ctx.currentTime < end) this.waitFor(slot, end);
      else this.fadedOut(slot);
    }, Math.max(left * 1000, 20));
  }

  private fadedOut(slot: Slot<Theme>): void {
    slot.timer = null;
    slot.playing = false;
    slot.stopped = false;
    slot.song.stop();
    this.syncMusic();
    this.dropUnused();
  }

  private clearTimer(slot: Slot<Theme>): void {
    if (slot.timer !== null) clearTimeout(slot.timer);
    slot.timer = null;
  }

  private fadeIntensity({ song, theme }: Slot<Theme>, seconds: number): void {
    if (this.intense && !song.layers.includes(this.layer)) {
      this.hints.error(`'${theme}' has no '${this.layer}' layer to bring in: mark the tracks that only play in a fight with layer=${this.layer}`);
    }
    song.fadeLayer(this.layer, this.intense ? 1 : 0, seconds);
  }

  /** Frees songs nobody needs: decoded audio takes about 21 MB a minute for each layer. */
  private dropUnused(): void {
    for (const [theme, { slot }] of [...this.songs]) {
      if (!slot?.playing && theme !== this.wanted && !this.kept.includes(theme)) this.drop(theme);
    }
  }

  private drop(theme: Theme): void {
    const slot = this.songs.get(theme)?.slot;
    this.songs.delete(theme);
    if (!slot) return;
    this.clearTimer(slot);
    slot.song.dispose();
    slot.fade.disconnect();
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
    const duckGain = gain(1);
    duckGain.connect(musicBus);

    const sfxBus = gain(this.sfxGain * this.sfxLevel);
    sfxBus.connect(master);
    const player = new Sfx(ctx, { destination: sfxBus, reverbSeconds: this.options.reverbSeconds ?? 2.8 });

    return { ctx, musicBus, sfxBus, duckGain, ducker: new Fader(duckGain.gain), player, owned };
  }
}
