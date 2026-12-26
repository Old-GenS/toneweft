// Game mode playback: plays a baked cue (intro once, loop until stopped, ending on request) from
// buffers, so a game pays for a few buffer sources instead of the live synth.
import type { BakedCue, BakedPart } from './bake';
import { createMasterChain } from './engine';

export interface BakedPlayerOptions {
  /** The node the music is routed to; defaults to the context destination. */
  destination?: AudioNode;
  /** Include Toneweft's compressor, limiter and soft clip; defaults to true. */
  masterChain?: boolean;
  /**
   * How far ahead loop passes are booked, in seconds; defaults to 5. The next pass is always booked
   * as soon as one starts, so a page that freezes keeps its music for this long or a whole loop,
   * whichever is more.
   */
  lookahead?: number;
}

export interface BakedPlayOptions {
  /** Fade the playing cue out and this one in over this many seconds; default 0 (a quick cut). */
  crossfade?: number;
}

export interface BakedStopOptions {
  /** Play the cue's ending at the end of the current loop pass, then stop. */
  ending?: boolean;
  /** Fade out over this many seconds, from now. Ignored with `ending`. Default 0.03. */
  fadeSeconds?: number;
}

interface Session {
  cue: BakedCue;
  gain: GainNode;
  layerGains: Map<string, GainNode>;
  sources: Set<AudioBufferSourceNode>;
  /** The loop passes booked and not yet over, by pass index. */
  passes: Map<number, AudioBufferSourceNode[]>;
  /** Context time of the first loop pass's first bar. */
  loopStart: number;
  nextPass: number;
  /** True once no more loop passes may be booked. */
  stopping: boolean;
  /** True when the session ends on its own (an ending or a last pass), so `onEnded` fires. */
  endsNaturally: boolean;
  done: boolean;
}

const QUICK_FADE = 0.03;
const START_LEAD = 0.05;

export class BakedPlayer {
  private readonly ctx: BaseAudioContext;
  private readonly input: GainNode;
  private readonly volumeGain: GainNode;
  private readonly owned: AudioNode[] = [];
  private readonly lookahead: number;
  private readonly layerVolumes = new Map<string, number>();
  private session: Session | null = null;
  private fading = new Set<Session>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private volumeValue = 1;
  private disposedValue = false;

  /** Runs when a cue finishes on its own: after its ending, or after its last pass. */
  onEnded: (() => void) | null = null;

  constructor(ctx: BaseAudioContext, options: BakedPlayerOptions = {}) {
    this.ctx = ctx;
    this.lookahead = options.lookahead ?? 5;
    this.input = ctx.createGain();
    this.volumeGain = ctx.createGain();
    this.owned.push(this.input, this.volumeGain);
    if (options.masterChain ?? true) {
      const chain = createMasterChain(ctx);
      this.owned.push(chain.compressor, chain.makeup, chain.limiter, chain.clip);
      this.input.connect(chain.input);
      chain.output.connect(this.volumeGain);
    } else {
      this.input.connect(this.volumeGain);
    }
    this.volumeGain.connect(options.destination ?? ctx.destination);
  }

  /** Whether a cue is playing (including its ending). */
  get playing(): boolean {
    return this.session !== null && !this.session.done;
  }

  /** The cue playing, or `null`. */
  get cue(): BakedCue | null {
    return this.session && !this.session.done ? this.session.cue : null;
  }

  get volume(): number {
    return this.volumeValue;
  }

  get disposed(): boolean {
    return this.disposedValue;
  }

  /** Plays a cue from its intro (or its loop when it has none); the loop repeats until `stop()`. */
  play(cue: BakedCue, options: BakedPlayOptions = {}): void {
    if (this.disposedValue) return;
    const now = this.ctx.currentTime;
    const crossfade = Math.max(0, options.crossfade ?? 0);
    if (this.session && !this.session.done) this.fadeOut(this.session, crossfade > 0 ? crossfade : QUICK_FADE);

    const gain = this.ctx.createGain();
    gain.connect(this.input);
    if (crossfade > 0) {
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(1, now + crossfade);
    }
    const layerGains = new Map<string, GainNode>();
    for (const layer of cue.layers) {
      const layerGain = this.ctx.createGain();
      layerGain.gain.value = this.layerVolumes.get(layer) ?? 1;
      layerGain.connect(gain);
      layerGains.set(layer, layerGain);
    }
    const origin = now + cue.preroll + START_LEAD;
    const session: Session = {
      cue,
      gain,
      layerGains,
      sources: new Set(),
      passes: new Map(),
      loopStart: origin + (cue.intro ? cue.intro.seconds : 0),
      nextPass: 0,
      stopping: false,
      endsNaturally: false,
      done: false,
    };
    this.session = session;
    if (cue.intro) this.startPart(session, cue.intro, origin);
    this.book();
    if (this.timer === null) this.timer = setInterval(() => this.book(), 50);
  }

  /**
   * Stops the cue. With `ending`, the loop finishes its current pass and the ending plays (or, for a
   * cue without one, playback stops at the end of the pass). Otherwise it fades out from now.
   */
  stop(options: BakedStopOptions = {}): void {
    const session = this.session;
    if (!session || session.done) return;
    if (!options.ending) {
      this.fadeOut(session, Math.max(QUICK_FADE, options.fadeSeconds ?? QUICK_FADE));
      this.session = null;
      return;
    }
    if (session.stopping) return;
    const now = this.ctx.currentTime;
    const length = session.cue.loop.seconds;
    // The next pass boundary after now; in the intro that is the loop's start.
    const index = now < session.loopStart ? 0 : Math.floor((now - session.loopStart) / length) + 1;
    const boundary = session.loopStart + index * length;
    for (const [pass, sources] of session.passes) {
      if (pass >= index) this.cancelPass(session, pass, sources);
    }
    session.stopping = true;
    session.endsNaturally = true;
    session.nextPass = index;
    if (session.cue.ending) this.startPart(session, session.cue.ending, boundary);
    if (session.sources.size === 0) this.finish(session);
  }

  /** Fades a layer to a volume from 0 to 1; it holds for later cues with the same layer name. */
  setLayerVolume(layer: string, value: number, fadeSeconds = 0): void {
    if (this.disposedValue) return;
    const volume = Math.min(1, Math.max(0, value));
    this.layerVolumes.set(layer, volume);
    const layerGain = this.session?.layerGains.get(layer);
    if (!layerGain) return;
    const now = this.ctx.currentTime;
    const param = layerGain.gain;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    if (fadeSeconds > 0) param.linearRampToValueAtTime(volume, now + fadeSeconds);
    else param.setValueAtTime(volume, now);
  }

  getLayerVolume(layer: string): number {
    return this.layerVolumes.get(layer) ?? 1;
  }

  /** Sets the output volume from 0 to 1. */
  setVolume(value: number): void {
    if (this.disposedValue) return;
    this.volumeValue = Math.min(1, Math.max(0, value));
    const now = this.ctx.currentTime;
    this.volumeGain.gain.setTargetAtTime(this.volumeValue, now, 0.01);
  }

  /** Stops everything and disconnects the player's nodes; the context stays open. */
  dispose(): void {
    if (this.disposedValue) return;
    this.disposedValue = true;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    for (const session of [this.session, ...this.fading]) {
      if (!session) continue;
      for (const source of session.sources) {
        source.onended = null;
        try {
          source.stop();
        } catch {
          // Already stopped.
        }
      }
      session.gain.disconnect();
      session.done = true;
    }
    this.session = null;
    this.fading.clear();
    for (const node of this.owned) node.disconnect();
    this.onEnded = null;
  }

  // Drops a pass that hasn't started. It is forgotten at once rather than when it ends, because the
  // browser may not report that until the time it was booked for.
  private cancelPass(session: Session, pass: number, sources: AudioBufferSourceNode[]): void {
    for (const source of sources) {
      source.onended = null;
      source.stop();
      source.disconnect();
      session.sources.delete(source);
    }
    session.passes.delete(pass);
  }

  // Books every loop pass that starts within the lookahead, and always the one after what is playing.
  private book(): void {
    const session = this.session;
    if (!session || session.stopping || session.done) return;
    const now = this.ctx.currentTime;
    const length = session.cue.loop.seconds;
    const startOf = (pass: number): number => session.loopStart + pass * length - session.cue.preroll;
    for (const pass of session.passes.keys()) {
      if (startOf(pass + 1) < now) session.passes.delete(pass);
    }
    while (
      session.nextPass === 0 ||
      startOf(session.nextPass - 1) <= now ||
      startOf(session.nextPass) < now + this.lookahead
    ) {
      const at = session.loopStart + session.nextPass * length;
      session.passes.set(session.nextPass, this.startPart(session, session.cue.loop, at));
      session.nextPass += 1;
    }
  }

  // Starts every stem of a part so the part's first bar lands at `at`.
  private startPart(session: Session, part: BakedPart, at: number): AudioBufferSourceNode[] {
    const now = this.ctx.currentTime;
    const when = at - session.cue.preroll;
    const started: AudioBufferSourceNode[] = [];
    for (const layer of session.cue.layers) {
      const buffer = part.stems[layer];
      const layerGain = session.layerGains.get(layer);
      if (!buffer || !layerGain) continue;
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(layerGain);
      if (when >= now) source.start(when);
      else if (now - when < buffer.duration) source.start(now, now - when);
      else continue;
      source.onended = () => {
        session.sources.delete(source);
        source.disconnect();
        if (session.stopping && session.sources.size === 0) this.finish(session);
      };
      session.sources.add(source);
      started.push(source);
    }
    return started;
  }

  private fadeOut(session: Session, seconds: number): void {
    const now = this.ctx.currentTime;
    session.stopping = true;
    session.endsNaturally = false;
    const param = session.gain.gain;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(0, now + seconds);
    for (const [pass, sources] of session.passes) {
      const start = session.loopStart + pass * session.cue.loop.seconds - session.cue.preroll;
      if (start > now + seconds) this.cancelPass(session, pass, sources);
    }
    for (const source of session.sources) source.stop(now + seconds);
    this.fading.add(session);
    if (session.sources.size === 0) this.finish(session);
  }

  private finish(session: Session): void {
    if (session.done) return;
    session.done = true;
    session.gain.disconnect();
    this.fading.delete(session);
    if (this.session === session) this.session = null;
    if (!this.session && this.fading.size === 0 && this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (session.endsNaturally) this.onEnded?.();
  }
}
