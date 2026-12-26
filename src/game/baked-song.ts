// Plays a song from buffers: the intro once, then the loop until it is stopped. Every loop pass is a
// new set of sources that starts while the last pass's reverb still rings, so the seam has no gap. A
// song costs one buffer source per layer.
import { Fader } from './fader';
import type { GameSong } from './song';

/** One part of a song: one buffer per layer, all the same length, each starting `preroll` early. */
export interface BakedPart {
  /** Seconds from the part's first bar to the end of its last; the next part starts here. */
  seconds: number;
  stems: Record<string, AudioBuffer>;
}

export interface BakedCue {
  /** Seconds of lead-in at the start of every buffer, before the part's first bar. */
  preroll: number;
  layers: string[];
  intro: BakedPart | null;
  loop: BakedPart;
}

/** The next pass is booked at least this far ahead, and always as soon as the one before it starts. */
const LOOKAHEAD = 5;
const TICK_MS = 1000;
const START_LEAD = 0.05;

export class BakedSong implements GameSong {
  readonly source = 'files';
  readonly layers: readonly string[];
  readonly output: GainNode;
  private readonly ctx: BaseAudioContext;
  private readonly cue: BakedCue;
  private readonly layerGains = new Map<string, { gain: GainNode; fader: Fader }>();
  private readonly sources = new Set<AudioBufferSourceNode>();
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Context time of the first loop pass's first bar. */
  private loopStart = 0;
  private nextPass = 0;

  /** `level` multiplies the buffers, for a cue that was baked quieter so its files don't clip. */
  constructor(ctx: BaseAudioContext, cue: BakedCue, level = 1) {
    this.ctx = ctx;
    this.cue = cue;
    this.layers = cue.layers;
    this.output = ctx.createGain();
    this.output.gain.value = level;
    for (const layer of cue.layers) {
      const gain = ctx.createGain();
      gain.connect(this.output);
      this.layerGains.set(layer, { gain, fader: new Fader(gain.gain) });
    }
  }

  start(): number {
    this.stop();
    const first = this.ctx.currentTime + START_LEAD + this.cue.preroll;
    this.loopStart = first + (this.cue.intro?.seconds ?? 0);
    this.nextPass = 0;
    if (this.cue.intro) this.play(this.cue.intro, first);
    this.book();
    this.timer = setInterval(() => this.book(), TICK_MS);
    return first;
  }

  fadeLayer(layer: string, level: number, seconds: number): void {
    const now = this.ctx.currentTime;
    this.layerGains.get(layer)?.fader.fade(now, [{ time: now + seconds, level }]);
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    for (const source of this.sources) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    this.sources.clear();
  }

  dispose(): void {
    this.stop();
    for (const { gain } of this.layerGains.values()) gain.disconnect();
    this.output.disconnect();
  }

  private book(): void {
    const now = this.ctx.currentTime;
    const { loop, preroll } = this.cue;
    const startOf = (pass: number): number => this.loopStart + pass * loop.seconds - preroll;
    while (this.nextPass === 0 || startOf(this.nextPass - 1) <= now || startOf(this.nextPass) < now + LOOKAHEAD) {
      this.play(loop, this.loopStart + this.nextPass * loop.seconds);
      this.nextPass += 1;
    }
  }

  /** Starts a part so its first bar lands at `at`; one that is already late starts part way in. */
  private play(part: BakedPart, at: number): void {
    const now = this.ctx.currentTime;
    const when = at - this.cue.preroll;
    for (const [layer, { gain }] of this.layerGains) {
      const buffer = part.stems[layer];
      const late = Math.max(0, now - when);
      if (late >= buffer.duration) continue;
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);
      source.onended = () => {
        this.sources.delete(source);
        source.disconnect();
      };
      source.start(when + late, late);
      this.sources.add(source);
    }
  }
}
