import { airSamples, crackleSamples, crushCurve, noteGain, softClipCurve } from './curves';
import type { StyleId } from '../music/roles';
import type { Song, Track } from '../music/song';
import { resolvePatch, STYLE_DEFS, trackVolume, withBankInstruments } from './styles';
import {
  buildTimeline,
  loopedPosition,
  loopRegion,
  notesBetween,
  playSegments,
  VOLUME_GLIDE,
  volumeAt,
  volumeCurve,
} from '../music/timing';
import type { LoopRegion, PlaySegment, ScheduledNote, Timeline, VolumePoint } from '../music/timing';
import { createChorus, createVoiceKit, playDrum, playSynth, warmMeasuredNote } from './voices';
import { CLOCK_PROCESSOR } from './measured-worklet';
import { measuredPart, type SynthPatch } from './patches';
import type { Chorus, Voice, VoiceKit } from './voices';

interface SharedChorus {
  /** The chorus settings this graph was built for; a style change rebuilds it. */
  key: string;
  chorus: Chorus;
  stopped: boolean;
}

interface TrackChannel {
  track: Track;
  /** The track's `vol@` automation in song seconds; the fader is its style volume times this. */
  curve: VolumePoint[];
  gain: GainNode;
  layerGain: GainNode;
  pan: StereoPannerNode;
  reverbSend: GainNode;
  delaySend: GainNode;
  /** Built on first use by a chorus patch; every note on the track feeds this one graph. */
  chorus?: SharedChorus;
}

const TICK_MS = 25;
/** How far ahead notes are booked. Long enough to ride out the timer delays browsers add to windows
 * that aren't focused; changing style rebooks, so it never delays a switch. */
const LOOKAHEAD = 0.5;
/** How far ahead notes are booked while the page is hidden (a background tab, the screen off), where
 * browsers slow page timers to once a second or less. Style changes are rare then, so a long
 * lookahead costs nothing; on return the normal one applies from the next tick. */
const HIDDEN_LOOKAHEAD = 4;
/** A note missed by a late tick still plays if it is at most this late (inaudible in a song). Notes
 * missed by more, after a real freeze, are skipped, so they don't all start at once in a burst. */
const LATE_OK = 0.3;
const MAKEUP_GAIN = 1.4;
/** How long the vinyl bed fades when play starts or stops. */
const STOP_FADE = 0.03;
/** How long old track channels stay connected after a station change, so fading voices finish. */
const CHANNEL_GRACE_MS = 200;
/** How far ahead playback starts after play, a seek, or a station change. */
const START_LEAD = 0.3;
/** Extra time rendered after the song, so reverb and delay tails finish. */
const RENDER_TAIL = 3;
const RENDER_RATE = 44100;
/** How much of an offline render is booked at once, in seconds. */
const RENDER_CHUNK = 2;

/** Toneweft's final compressor, makeup gain, limiter and soft clip, wired in that order. */
export interface MasterChain {
  compressor: DynamicsCompressorNode;
  makeup: GainNode;
  limiter: DynamicsCompressorNode;
  clip: WaveShaperNode;
  /** Connect the mix here. */
  input: AudioNode;
  /** Connect this to the output. */
  output: AudioNode;
}

/** Builds the master chain `Engine` and `BakedPlayer` share, so both sound the same. */
export function createMasterChain(ctx: BaseAudioContext): MasterChain {
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -20;
  compressor.knee.value = 6;
  compressor.ratio.value = 3;
  compressor.attack.value = 0.01;
  compressor.release.value = 0.25;

  // Makeup gain after the compressor brings songs up to normal music loudness.
  const makeup = ctx.createGain();
  makeup.gain.value = MAKEUP_GAIN;

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -3;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.15;

  const clip = ctx.createWaveShaper();
  clip.curve = softClipCurve();
  clip.oversample = '4x';

  compressor.connect(makeup);
  makeup.connect(limiter);
  limiter.connect(clip);
  return { compressor, makeup, limiter, clip, input: compressor, output: clip };
}

export interface EngineOptions {
  /** The node the music is routed to; defaults to the context destination. */
  destination?: AudioNode;
  /** Include Toneweft's compressor, limiter and soft clip; defaults to true. */
  masterChain?: boolean;
  /** Cap the convolution reverb impulse, in seconds; defaults to no cap. */
  reverbMaxSeconds?: number;
  /** Create the splitter and analysers behind `levels()`; defaults to true. */
  meters?: boolean;
}

export class Engine {
  private readonly ctx: BaseAudioContext;
  private readonly voiceKit: VoiceKit;
  private readonly mix: GainNode;
  private readonly dryGain: GainNode;
  private readonly wetGain: GainNode;
  private readonly crush: WaveShaperNode;
  private readonly lowpass: BiquadFilterNode;
  private readonly compressor: DynamicsCompressorNode;
  private readonly makeup: GainNode;
  private readonly limiter: DynamicsCompressorNode;
  private readonly clip: WaveShaperNode;
  private readonly master: GainNode;
  private readonly splitter: ChannelSplitterNode | null;
  private readonly leftAnalyser: AnalyserNode | null;
  private readonly rightAnalyser: AnalyserNode | null;
  private readonly leftData: Float32Array<ArrayBuffer> | null;
  private readonly rightData: Float32Array<ArrayBuffer> | null;
  private readonly meters: boolean;
  private readonly reverbMaxSeconds: number;
  private readonly reverb: ConvolverNode;
  private readonly delay: DelayNode;
  private readonly delayFeedback: GainNode;
  private readonly crackleBuffer: AudioBuffer;
  private readonly crackleGain: GainNode;
  private readonly reverbImpulses = new Map<number, AudioBuffer>();
  /** Every fixed node this engine created, disconnected on `dispose()`. */
  private readonly ownedNodes = new Set<AudioNode>();
  /** Every live track-channel node, including channels in their post-load grace period. */
  private readonly channelNodes = new Set<AudioNode>();
  /** Shared chorus graphs still ringing; each stops its own LFO when its tail ends. */
  private readonly choruses = new Set<SharedChorus>();
  private readonly channelTimers = new Set<ReturnType<typeof setTimeout>>();
  private readonly layerVolumes = new Map<string, number>();
  private loopValue: LoopRegion | null = null;
  private disposedValue = false;

  private songValue: Song | null = null;
  private timelineValue: Timeline | null = null;
  private channels: TrackChannel[] = [];
  private styleValue: StyleId = 'synthwave';
  private playingValue = false;
  private positionValue = 0;
  private volumeValue = 1;
  private startCtx = 0;
  private startPos = 0;
  private scheduledUntil = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** The audio-thread booking clock while playing live; null offline or without the worklet. */
  private clock: { node: AudioWorkletNode; sink: GainNode } | null = null;
  /** Piano notes still to render ahead of playback, earliest first, and the timer rendering them. */
  private warmQueue: { patch: SynthPatch; midi: number; velocity: number }[] = [];
  private warmTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly airBuffer: AudioBuffer;
  private readonly airGain: GainNode;
  // The looping beds (vinyl crackle, air) while playing, each with the fade it starts and stops on.
  private beds: { source: AudioBufferSourceNode; fade: GainNode }[] = [];
  /** Every sounding or booked voice, with the time it starts. */
  private readonly voices = new Map<Voice, number>();

  onEnded: (() => void) | null = null;

  constructor(ctx: BaseAudioContext, options: EngineOptions = {}) {
    this.ctx = ctx;
    this.voiceKit = createVoiceKit(ctx);
    const destination = options.destination ?? ctx.destination;
    const masterChain = options.masterChain ?? true;
    this.meters = options.meters ?? true;
    this.reverbMaxSeconds = options.reverbMaxSeconds ?? Infinity;
    const own = <T extends AudioNode>(node: T): T => {
      this.ownedNodes.add(node);
      return node;
    };

    const crackleLength = Math.round(4 * ctx.sampleRate);
    this.crackleBuffer = ctx.createBuffer(2, crackleLength, ctx.sampleRate);
    for (let channel = 0; channel < 2; channel += 1) {
      this.crackleBuffer
        .getChannelData(channel)
        .set(crackleSamples(crackleLength, ctx.sampleRate, Math.random));
    }
    const airLength = Math.round(8 * ctx.sampleRate);
    this.airBuffer = ctx.createBuffer(2, airLength, ctx.sampleRate);
    for (let channel = 0; channel < 2; channel += 1) {
      this.airBuffer.getChannelData(channel).set(airSamples(airLength, ctx.sampleRate, Math.random));
    }

    this.mix = own(ctx.createGain());
    this.mix.gain.value = 1;

    this.dryGain = own(ctx.createGain());
    this.dryGain.gain.value = 1;
    this.wetGain = own(ctx.createGain());
    this.wetGain.gain.value = 0;
    // The wet level is applied after the crusher. Turning the signal down before it would leave
    // quiet music on only a few of its fixed steps, which buzzes.
    this.crush = own(ctx.createWaveShaper());
    this.crush.curve = crushCurve();

    this.lowpass = own(ctx.createBiquadFilter());
    this.lowpass.type = 'lowpass';
    this.lowpass.frequency.value = 18000;
    this.lowpass.Q.value = 0.7;

    const chain = createMasterChain(ctx);
    this.compressor = own(chain.compressor);
    this.makeup = own(chain.makeup);
    this.limiter = own(chain.limiter);
    this.clip = own(chain.clip);

    this.master = own(ctx.createGain());
    this.master.gain.value = this.volumeValue;

    // With no master chain the meter taps the lowpass and the beds bypass it into the master gain.
    const masterOut: AudioNode = masterChain ? this.clip : this.lowpass;
    this.crackleGain = own(ctx.createGain());
    this.crackleGain.gain.value = 0;
    this.crackleGain.connect(masterChain ? this.clip : this.master);

    this.airGain = own(ctx.createGain());
    this.airGain.gain.value = 0;
    this.airGain.connect(masterChain ? this.clip : this.master);

    if (this.meters) {
      this.splitter = own(ctx.createChannelSplitter(2));
      this.leftAnalyser = own(ctx.createAnalyser());
      this.leftAnalyser.fftSize = 1024;
      this.rightAnalyser = own(ctx.createAnalyser());
      this.rightAnalyser.fftSize = 1024;
      this.leftData = new Float32Array(this.leftAnalyser.fftSize);
      this.rightData = new Float32Array(this.rightAnalyser.fftSize);
    } else {
      this.splitter = null;
      this.leftAnalyser = null;
      this.rightAnalyser = null;
      this.leftData = null;
      this.rightData = null;
    }

    this.mix.connect(this.dryGain);
    this.dryGain.connect(this.lowpass);
    this.mix.connect(this.crush);
    this.crush.connect(this.wetGain);
    this.wetGain.connect(this.lowpass);
    if (masterChain) {
      this.lowpass.connect(this.compressor);
      this.clip.connect(this.master);
    } else {
      this.lowpass.connect(this.master);
    }
    this.master.connect(destination);
    if (this.meters && this.splitter && this.leftAnalyser && this.rightAnalyser) {
      masterOut.connect(this.splitter);
      this.splitter.connect(this.leftAnalyser, 0);
      this.splitter.connect(this.rightAnalyser, 1);
    }

    this.reverb = own(ctx.createConvolver());
    this.reverb.connect(this.mix);
    this.delay = own(ctx.createDelay(2));
    this.delayFeedback = own(ctx.createGain());
    this.delayFeedback.gain.value = 0.35;
    this.delay.connect(this.delayFeedback);
    this.delayFeedback.connect(this.delay);
    this.delay.connect(this.mix);

    this.applyStyleFx();
  }

  get song(): Song | null {
    return this.songValue;
  }

  get timeline(): Timeline | null {
    return this.timelineValue;
  }

  get style(): StyleId {
    return this.styleValue;
  }

  get playing(): boolean {
    return this.playingValue;
  }

  get position(): number {
    if (!this.playingValue) return this.positionValue;
    return loopedPosition(this.virtualTime(), this.startPos, this.loopValue);
  }

  /** The master volume last set with `setVolume()`, from 0 to 1; 1 before any call. */
  get volume(): number {
    return this.volumeValue;
  }

  get duration(): number {
    return this.timelineValue?.duration ?? 0;
  }

  get disposed(): boolean {
    return this.disposedValue;
  }

  /**
   * Resolves once the measured-note AudioWorklet has loaded, or once it is known this context cannot
   * use it. Offline renders await it so their measured notes use the worklet; live playback stays
   * synchronous and notes booked before the module loads use the oscillator path.
   */
  async ready(): Promise<void> {
    await this.voiceKit.measuredWorkletLoad;
  }

  get loop(): LoopRegion | null {
    return this.loopValue;
  }

  get layers(): string[] {
    if (!this.songValue) return [];
    return Array.from(new Set(this.songValue.tracks.map((track) => track.layer)));
  }

  getLayerVolume(layer: string): number {
    return this.layerVolumes.get(layer) ?? 1;
  }

  load(loaded: Song): void {
    if (this.disposedValue) return;
    const song = withBankInstruments(loaded);
    this.stopAll();
    this.playingValue = false;
    this.positionValue = 0;
    this.startPos = 0;
    this.startCtx = this.ctx.currentTime;
    this.scheduledUntil = 0;
    this.loopValue = null;

    this.songValue = song;
    this.timelineValue = buildTimeline(song);
    // A `loop:` header loops live playback from the start; `setLoop()` can change or clear it.
    if (song.meta.loop) this.loopValue = loopRegion(song, song.meta.loop.fromBar, song.meta.loop.toBar);
    this.styleValue = song.meta.style;
    this.buildChannels(song);
    this.applyStyleFx();
    this.scheduleTrackVolumes(this.ctx.currentTime, 0, false);
    this.warmMeasured();
  }

  setStyle(id: StyleId): void {
    if (this.disposedValue) return;
    this.styleValue = id;
    this.applyStyleFx();
    this.rebook();
    this.warmMeasured();
  }

  setLoop(loop: { fromBar: number; toBar: number } | null): void {
    if (this.disposedValue) return;
    if (!this.songValue) throw new Error('no song loaded');
    this.loopValue = loop === null ? null : loopRegion(this.songValue, loop.fromBar, loop.toBar);
    this.rebook();
  }

  setLayerVolume(layer: string, value: number, fadeSeconds = 0): void {
    if (this.disposedValue) return;
    const level = Math.min(Math.max(value, 0), 1);
    this.layerVolumes.set(layer, level);
    const now = this.ctx.currentTime;
    for (const channel of this.channels) {
      if (channel.track.layer !== layer) continue;
      const gain = channel.layerGain.gain;
      if (typeof gain.cancelAndHoldAtTime === 'function') gain.cancelAndHoldAtTime(now);
      else {
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(gain.value, now);
      }
      gain.linearRampToValueAtTime(level, now + Math.max(fadeSeconds, VOLUME_GLIDE));
    }
  }

  /**
   * Restarts booking at the current song position without stopping sounding voices. Used when a
   * style or loop changes, so already-booked notes after now can be replaced.
   */
  private rebook(): void {
    if (!this.timelineValue) return;
    const now = this.ctx.currentTime;
    const from = this.position;
    for (const [voice, start] of this.voices) {
      if (start > now) {
        voice.stop(now);
        this.voices.delete(voice);
      }
    }
    this.startPos = from;
    this.startCtx = now;
    this.scheduledUntil = from;
    this.scheduleTrackVolumes(now, from, this.playingValue);
    if (!this.playingValue || this.timer === null) return;
    this.tick();
  }

  /**
   * Renders the loaded song's measured-instrument notes in the background, earliest first, a few ms at a
   * time, so a note's first play does not stall the scheduler. A note played before its turn is
   * rendered when it is scheduled, as before.
   */
  private warmMeasured(): void {
    const timeline = this.timelineValue;
    if (!timeline) return;
    const def = STYLE_DEFS[this.styleValue];
    const seen = new Set<string>();
    this.warmQueue = [];
    for (const note of timeline.notes) {
      const channel = this.channels[note.track];
      if (!channel) continue;
      const patch = resolvePatch(def, channel.track);
      if (patch.kind !== 'synth' || !measuredPart(patch)) continue;
      for (const midi of note.pitches) {
        const key = `${note.track}:${midi}:${note.velocity}`;
        if (seen.has(key)) continue;
        seen.add(key);
        this.warmQueue.push({ patch, midi, velocity: note.velocity });
      }
    }
    if (this.warmQueue.length > 0 && this.warmTimer === null) this.warmTimer = setTimeout(() => this.warmStep(), 0);
  }

  private warmStep(): void {
    this.warmTimer = null;
    if (this.disposedValue) return;
    const until = Date.now() + 8;
    while (this.warmQueue.length > 0 && Date.now() < until) {
      const { patch, midi, velocity } = this.warmQueue.shift()!;
      warmMeasuredNote(this.voiceKit, patch, midi, velocity);
    }
    if (this.warmQueue.length > 0) this.warmTimer = setTimeout(() => this.warmStep(), 0);
  }

  /** The virtual playback clock: song seconds since playback began, plus the start position. */
  private virtualTime(): number {
    return this.startPos + Math.max(0, this.ctx.currentTime - this.startCtx);
  }

  /** @internal Books the loaded song for an offline render; used by `renderSong`. */
  bookOffline(ctx: OfflineAudioContext, onProgress?: (fraction: number) => void): void {
    const timeline = this.timelineValue;
    if (!timeline) return;
    const duration = timeline.duration;
    this.startPos = 0;
    this.startCtx = 0;
    this.scheduleTrackVolumes(0, 0, true);

    for (const [buffer, gain] of [[this.crackleBuffer, this.crackleGain], [this.airBuffer, this.airGain]] as const) {
      const bed = ctx.createBufferSource();
      bed.buffer = buffer;
      bed.loop = true;
      bed.connect(gain);
      bed.start(0);
      bed.stop(ctx.length / ctx.sampleRate);
    }

    const book = (from: number, to: number): void => {
      for (const note of notesBetween(timeline, from, to)) this.scheduleNote(note);
      // An offline render never stops voices early, so don't keep them: holding every voice of a
      // long song would keep all of its nodes in memory.
      this.voices.clear();
    };

    // Book the first windows now; then book one more each time the render reaches a chunk boundary,
    // so every note is booked at least RENDER_CHUNK ahead and a long song never holds every voice.
    book(0, RENDER_CHUNK);
    book(RENDER_CHUNK, RENDER_CHUNK * 2);

    if (typeof ctx.suspend !== 'function') {
      book(RENDER_CHUNK * 2, duration);
      return;
    }

    for (let k = 0; (k + 2) * RENDER_CHUNK < duration; k += 1) {
      const from = (k + 2) * RENDER_CHUNK;
      const to = (k + 3) * RENDER_CHUNK;
      void ctx.suspend(k * RENDER_CHUNK).then(() => {
        book(from, to);
        onProgress?.((k * RENDER_CHUNK) / duration);
        return ctx.resume();
      });
    }
  }

  /**
   * Books one part of a cue into an offline context: the notes written in bars `fromBar` to
   * `toBar`, timed so the part's first bar starts at `preroll` seconds. Notes a micro-timing offset
   * pulls early land in the preroll; release and reverb ring on after the part. Loops and the
   * crackle and air beds are left out. With `layer`, only that layer's tracks are booked.
   * `bakeCue()` uses it for each intro, loop and ending stem.
   */
  bookOfflinePart(
    ctx: OfflineAudioContext,
    fromBar: number,
    toBar: number,
    preroll: number,
    layer?: string,
  ): void {
    const song = this.songValue;
    const timeline = this.timelineValue;
    if (!song || !timeline) throw new Error('no song loaded');
    const region = loopRegion(song, fromBar, toBar);
    const fromTick = song.bars.find((bar) => bar.number === fromBar)!.startTick;
    const last = song.bars.find((bar) => bar.number === toBar)!;
    const toTick = last.startTick + last.ticks;
    this.startPos = region.start - preroll;
    this.startCtx = 0;
    this.scheduleTrackVolumes(0, this.startPos, true);

    const notes = timeline.notes.filter(
      (note) =>
        note.tick >= fromTick &&
        note.tick < toTick &&
        (layer === undefined || song.tracks[note.track]?.layer === layer),
    );
    const book = (from: number, to: number): void => {
      for (const note of notes) {
        const at = note.start - this.startPos;
        if (at >= from && at < to) this.scheduleNote(note);
      }
      this.voices.clear();
    };
    const length = ctx.length / ctx.sampleRate;
    book(-Infinity, RENDER_CHUNK * 2);
    if (typeof ctx.suspend !== 'function') {
      book(RENDER_CHUNK * 2, Infinity);
      return;
    }
    for (let k = 0; (k + 2) * RENDER_CHUNK < length; k += 1) {
      const from = (k + 2) * RENDER_CHUNK;
      const to = (k + 3) * RENDER_CHUNK;
      void ctx.suspend(k * RENDER_CHUNK).then(() => {
        book(from, to);
        return ctx.resume();
      });
    }
  }

  play(): void {
    if (this.disposedValue || !this.songValue || this.playingValue) return;
    if (this.positionValue >= this.duration) this.positionValue = 0;
    this.playingValue = true;
    this.startPos = this.positionValue;
    this.startCtx = this.ctx.currentTime;
    this.scheduledUntil = this.positionValue;

    const begin = (): void => {
      if (!this.playingValue || this.timer !== null) return;
      // Start a moment ahead, so the first notes are booked in the future and get their full
      // attack instead of starting late, already at full level, with a click.
      this.startCtx = this.ctx.currentTime + START_LEAD;
      this.scheduledUntil = this.startPos;
      this.scheduleTrackVolumes(this.startCtx, this.startPos, true);
      // The beds fade in and out with play so starting and stopping them never clicks.
      const now = this.ctx.currentTime;
      for (const [buffer, gain] of [[this.crackleBuffer, this.crackleGain], [this.airBuffer, this.airGain]] as const) {
        const source = this.ctx.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        const fade = this.ctx.createGain();
        fade.gain.setValueAtTime(0, now);
        fade.gain.linearRampToValueAtTime(1, now + STOP_FADE);
        source.connect(fade);
        fade.connect(gain);
        this.ownedNodes.add(fade);
        source.onended = () => {
          fade.disconnect();
          source.disconnect();
          this.ownedNodes.delete(fade);
        };
        source.start();
        this.beds.push({ source, fade });
      }
      this.timer = setInterval(() => this.tick(), TICK_MS);
      this.startClock();
      this.tick();
    };

    if (this.ctx.state === 'suspended') void (this.ctx as AudioContext).resume().then(begin);
    else begin();
  }

  pause(): void {
    if (this.disposedValue || !this.playingValue) return;
    this.positionValue = Math.min(this.position, this.duration);
    this.playingValue = false;
    this.scheduledUntil = this.positionValue;
    this.stopAll();
    this.scheduleTrackVolumes(this.ctx.currentTime, this.positionValue, false);
  }

  seek(seconds: number): void {
    if (this.disposedValue) return;
    const wasPlaying = this.playingValue;
    const clamped = Math.min(Math.max(seconds, 0), this.duration);
    this.positionValue = clamped;
    this.playingValue = false;
    this.scheduledUntil = clamped;
    this.stopAll();
    if (wasPlaying) this.play();
    else this.scheduleTrackVolumes(this.ctx.currentTime, clamped, false);
  }

  setVolume(value: number): void {
    if (this.disposedValue) return;
    this.volumeValue = Math.min(Math.max(value, 0), 1);
    this.master.gain.setTargetAtTime(this.volumeValue, this.ctx.currentTime, 0.05);
  }

  /** Stops timers, voices and beds and disconnects every node this engine created. Idempotent. */
  dispose(): void {
    if (this.disposedValue) return;
    this.disposedValue = true;
    this.stopAll();
    if (this.warmTimer !== null) clearTimeout(this.warmTimer);
    this.warmTimer = null;
    this.warmQueue = [];
    for (const timer of this.channelTimers) clearTimeout(timer);
    this.channelTimers.clear();
    for (const entry of this.choruses) {
      entry.stopped = true;
      try {
        entry.chorus.lfo.stop();
      } catch {
        // Already stopped.
      }
    }
    this.choruses.clear();
    for (const node of this.channelNodes) node.disconnect();
    this.channelNodes.clear();
    this.channels = [];
    for (const node of this.ownedNodes) node.disconnect();
    this.ownedNodes.clear();
    this.onEnded = null;
  }

  levels(): [number, number] {
    if (!this.leftAnalyser || !this.rightAnalyser || !this.leftData || !this.rightData) return [0, 0];
    return [this.rms(this.leftAnalyser, this.leftData), this.rms(this.rightAnalyser, this.rightData)];
  }

  private rms(analyser: AnalyserNode, data: Float32Array<ArrayBuffer>): number {
    analyser.getFloatTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i += 1) sum += data[i] * data[i];
    return Math.min(1, Math.sqrt(sum / data.length));
  }

  private buildChannels(song: Song): void {
    // The old channels stay connected a moment, so voices still fading out of them finish their fade
    // instead of being cut off.
    const old = this.channels;
    if (old.length > 0) {
      const timer = setTimeout(() => {
        this.channelTimers.delete(timer);
        for (const channel of old) {
          for (const node of [channel.gain, channel.layerGain, channel.pan, channel.reverbSend, channel.delaySend]) {
            node.disconnect();
            this.channelNodes.delete(node);
          }
        }
      }, CHANNEL_GRACE_MS);
      this.channelTimers.add(timer);
      for (const channel of old) {
        if (channel.chorus) this.retireChorus(channel.chorus, CHANNEL_GRACE_MS / 1000);
      }
    }
    this.channels = [];

    for (const track of song.tracks) {
      const curve = volumeCurve(song, track.volumeChanges);
      const gain = this.ctx.createGain();
      gain.gain.value = trackVolume(track, song.meta.style) * volumeAt(curve, 0);
      const layerGain = this.ctx.createGain();
      layerGain.gain.value = this.layerVolumes.get(track.layer) ?? 1;
      const pan = this.ctx.createStereoPanner();
      pan.pan.value = track.pan;
      gain.connect(layerGain);
      layerGain.connect(pan);
      pan.connect(this.mix);

      const reverbSend = this.ctx.createGain();
      reverbSend.gain.value = 0;
      layerGain.connect(reverbSend);
      reverbSend.connect(this.reverb);

      const delaySend = this.ctx.createGain();
      delaySend.gain.value = 0;
      layerGain.connect(delaySend);
      delaySend.connect(this.delay);

      for (const node of [gain, layerGain, pan, reverbSend, delaySend]) this.channelNodes.add(node);
      this.channels.push({ track, curve, gain, layerGain, pan, reverbSend, delaySend });
    }
  }

  /**
   * Sets each track's fader for song position `from` at context time `now`: its volume in the
   * current style times its `vol@` curve. While playing it also books the rest of the curve.
   */
  private scheduleTrackVolumes(now: number, from: number, playing: boolean): void {
    for (const channel of this.channels) {
      const volume = trackVolume(channel.track, this.styleValue);
      const gain = channel.gain.gain;
      if (typeof gain.cancelAndHoldAtTime === 'function') gain.cancelAndHoldAtTime(now);
      else {
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(gain.value, now);
      }
      gain.linearRampToValueAtTime(volume * volumeAt(channel.curve, from), now + VOLUME_GLIDE);
      if (!playing) continue;
      for (const point of channel.curve) {
        if (point.time <= from + VOLUME_GLIDE) continue;
        gain.linearRampToValueAtTime(volume * point.factor, now + point.time - from);
      }
    }
  }

  private applyStyleFx(): void {
    const def = STYLE_DEFS[this.styleValue];
    const fx = def.fx;
    const now = this.ctx.currentTime;
    const tempo = this.songValue?.meta.tempo ?? 120;

    this.reverb.buffer = this.reverbImpulse(Math.min(fx.reverbSeconds, this.reverbMaxSeconds));
    this.delay.delayTime.setTargetAtTime(
      Math.min(2, (fx.delayBeats * 60) / tempo),
      now,
      0.05,
    );
    this.delayFeedback.gain.setTargetAtTime(fx.delayFeedback, now, 0.05);
    this.dryGain.gain.setTargetAtTime(1 - fx.crush, now, 0.05);
    this.wetGain.gain.setTargetAtTime(fx.crush, now, 0.05);
    this.lowpass.frequency.setTargetAtTime(fx.lowpassHz, now, 0.05);
    this.crackleGain.gain.setTargetAtTime(fx.crackle, now, 0.05);
    this.airGain.gain.setTargetAtTime(fx.air, now, 0.5);

    for (const channel of this.channels) {
      const patch = resolvePatch(def, channel.track);
      channel.reverbSend.gain.setTargetAtTime(fx.reverbSend * patch.sends.reverb, now, 0.05);
      channel.delaySend.gain.setTargetAtTime(fx.delaySend * patch.sends.delay, now, 0.05);
    }
  }

  private reverbImpulse(seconds: number): AudioBuffer {
    const cached = this.reverbImpulses.get(seconds);
    if (cached) return cached;
    const length = Math.max(1, Math.floor(this.ctx.sampleRate * seconds));
    const impulse = this.ctx.createBuffer(2, length, this.ctx.sampleRate);
    for (let channel = 0; channel < 2; channel += 1) {
      const data = impulse.getChannelData(channel);
      for (let i = 0; i < data.length; i += 1) {
        const decayValue = Math.exp((-4 * i) / data.length);
        data[i] = (Math.random() * 2 - 1) * decayValue;
      }
    }
    this.reverbImpulses.set(seconds, impulse);
    return impulse;
  }

  /**
   * Books one loop pass's `vol@` curve at the context time where that pass starts. This cancels the
   * curve already booked for the previous pass, and skips the loop end so the next pass can reset.
   */
  private scheduleLoopVolumes(segment: PlaySegment, region: LoopRegion): void {
    const at = this.startCtx + (segment.songFrom + segment.offset - this.startPos);
    for (const channel of this.channels) {
      const volume = trackVolume(channel.track, this.styleValue);
      const gain = channel.gain.gain;
      gain.cancelScheduledValues(at);
      gain.setValueAtTime(volume * volumeAt(channel.curve, segment.songFrom), at);
      for (const point of channel.curve) {
        if (point.time <= segment.songFrom + VOLUME_GLIDE) continue;
        if (point.time >= region.end) break;
        gain.linearRampToValueAtTime(volume * point.factor, at + point.time - segment.songFrom);
      }
    }
  }

  private tick(): void {
    if (!this.playingValue || !this.timelineValue) return;
    const v = this.virtualTime();
    const position = loopedPosition(v, this.startPos, this.loopValue);
    const now = this.ctx.currentTime;

    const lookahead = this.lookahead();
    if (v + lookahead > this.scheduledUntil) {
      const from = Math.max(this.scheduledUntil, v - LATE_OK);
      const to = v + lookahead;
      const segments = playSegments(from, to, this.startPos, this.loopValue, this.timelineValue.duration);
      for (const segment of segments) {
        // Book a pass's `vol@` curve once, when that pass starts, not on every tick inside it.
        if (
          segment.offset > 0 &&
          this.loopValue &&
          segment.songFrom === this.loopValue.start
        ) {
          this.scheduleLoopVolumes(segment, this.loopValue);
        }
        for (const note of notesBetween(this.timelineValue, segment.songFrom, segment.songTo)) {
          this.scheduleNote(note, segment.offset);
        }
      }
      this.scheduledUntil = to;
    }

    for (const voice of this.voices.keys()) {
      if (voice.end < now) this.voices.delete(voice);
    }

    const looping = this.loopValue !== null && this.startPos < this.loopValue.end;
    if (!looping && position >= this.timelineValue.duration + 0.5) {
      this.positionValue = this.timelineValue.duration;
      this.playingValue = false;
      this.scheduledUntil = this.positionValue;
      // The same cleanup as pause, so the looping vinyl bed stops when nothing plays next.
      this.stopAll();
      const ended = this.onEnded;
      if (ended) ended();
    }
  }

  private scheduleNote(note: ScheduledNote, offset = 0): void {
    const song = this.songValue;
    const channel = this.channels[note.track];
    if (!song || !channel) return;
    const patch = resolvePatch(STYLE_DEFS[this.styleValue], channel.track);
    const gain = noteGain(patch.gain, note.velocity, note.pitches.length);
    const when = this.startCtx + (note.start + offset - this.startPos);
    const chorusIn =
      patch.kind === 'synth' && patch.chorus ? this.sharedChorus(channel, patch.chorus) : undefined;
    for (let index = 0; index < note.pitches.length; index += 1) {
      const pitch = note.pitches[index];
      const bends = (note.bends ?? []).map((bend) => {
        const voiceBend: { time: number; pitch: number; glide?: number } = {
          time: bend.time,
          pitch: bend.pitches ? bend.pitches[index] : bend.pitch,
        };
        if (bend.glide !== undefined) voiceBend.glide = bend.glide;
        return voiceBend;
      });
      const voice =
        patch.kind === 'drums'
          ? playDrum(this.voiceKit, patch, pitch, when, gain, channel.gain)
          : playSynth(
              this.voiceKit,
              patch,
              pitch,
              when,
              note.duration,
              gain,
              channel.gain,
              bends,
              note.velocity,
              chorusIn,
            );
      this.voices.set(voice, when);
    }
  }

  /** Returns the channel's shared chorus input, building or replacing its graph as needed. */
  private sharedChorus(
    channel: TrackChannel,
    settings: NonNullable<SynthPatch['chorus']>,
  ): AudioNode {
    const key = `${settings.rate}:${settings.depth}:${settings.mix}`;
    if (channel.chorus && channel.chorus.key === key) return channel.chorus.chorus.input;
    if (channel.chorus) this.retireChorus(channel.chorus, 2);
    const chorus = createChorus(this.ctx, settings, channel.gain);
    for (const node of chorus.nodes) this.channelNodes.add(node);
    const entry: SharedChorus = { key, chorus, stopped: false };
    this.choruses.add(entry);
    channel.chorus = entry;
    return chorus.input;
  }

  /** Stops a shared chorus after `tailSeconds`, then disconnects its graph. */
  private retireChorus(entry: SharedChorus, tailSeconds: number): void {
    if (entry.stopped) return;
    entry.stopped = true;
    const chorus = entry.chorus;
    try {
      chorus.lfo.stop(this.ctx.currentTime + tailSeconds);
    } catch {
      // Already stopped.
    }
    chorus.lfo.onended = () => {
      this.choruses.delete(entry);
      for (const node of chorus.nodes) {
        node.disconnect();
        this.channelNodes.delete(node);
      }
    };
  }

  /** How far ahead to book: longer while the page is hidden, where timers are throttled. */
  private lookahead(): number {
    return typeof document !== 'undefined' && document.hidden ? HIDDEN_LOOKAHEAD : LOOKAHEAD;
  }

  /**
   * Starts the audio-thread clock that calls tick() about every 20 ms, so booking keeps up when the
   * browser throttles setInterval (background tab, screen off). The interval stays as a fallback;
   * extra ticks are cheap. Only for a live context with the worklet module loaded.
   */
  private startClock(): void {
    if (this.clock || !this.voiceKit.measuredWorklet) return;
    if (typeof (this.ctx as OfflineAudioContext).startRendering === 'function') return;
    try {
      const node = new AudioWorkletNode(this.ctx, CLOCK_PROCESSOR, { numberOfInputs: 0, numberOfOutputs: 1 });
      // A silent path to the destination, so the audio thread keeps running the clock.
      const sink = this.ctx.createGain();
      sink.gain.value = 0;
      node.connect(sink);
      sink.connect(this.ctx.destination);
      node.port.onmessage = () => this.tick();
      this.clock = { node, sink };
    } catch {
      this.clock = null;
    }
  }

  private stopClock(): void {
    if (!this.clock) return;
    const { node, sink } = this.clock;
    node.port.onmessage = null;
    node.port.postMessage({ stop: true });
    node.disconnect();
    sink.disconnect();
    this.clock = null;
  }

  private stopAll(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.stopClock();
    const now = this.ctx.currentTime;
    for (const { source, fade } of this.beds) {
      fade.gain.cancelScheduledValues(now);
      fade.gain.setValueAtTime(fade.gain.value, now);
      fade.gain.linearRampToValueAtTime(0, now + STOP_FADE);
      source.stop(now + STOP_FADE + 0.02);
    }
    this.beds = [];
    for (const voice of this.voices.keys()) voice.stop(now);
    this.voices.clear();
  }
}

/** Renders a whole song in a style, offline, with the same voices and mix as live play. */
export async function renderSong(
  song: Song,
  style: StyleId,
  onProgress?: (fraction: number) => void,
): Promise<AudioBuffer> {
  const duration = buildTimeline(song).duration;
  const ctx = new OfflineAudioContext(
    2,
    Math.ceil((duration + RENDER_TAIL) * RENDER_RATE),
    RENDER_RATE,
  );
  const engine = new Engine(ctx);
  engine.load(song);
  engine.setStyle(style);
  await engine.ready();
  engine.bookOffline(ctx, onProgress);
  const buffer = await ctx.startRendering();
  onProgress?.(1);
  return buffer;
}
