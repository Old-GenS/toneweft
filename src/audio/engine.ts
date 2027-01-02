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
import {
  bankableMeasured,
  bankableVoice,
  budgetedVoice,
  createChorus,
  createOfflineMeasuredBank,
  createVoiceKit,
  disposeMeasuredBanks,
  makeRoom,
  measuredPlanFor,
  playDrum,
  playSynth,
  warmMeasuredNote,
} from './voices';
import { measuredPart, type SynthPatch } from './patches';
import type { MeasuredVoice } from './measured';
import { TICKER_PROCESSOR, warnWorkletFallback, type BankVoiceRecord } from './measured-worklet';
import type { BudgetedVoice, Chorus, LiveNote, Voice, VoiceKit } from './voices';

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
/** A note missed by a late tick still plays if it is at most this late (inaudible in a song). Notes
 * missed by more, after a real freeze, are skipped, so they don't all start at once in a burst. */
const LATE_OK = 0.3;
const MAKEUP_GAIN = 1;
/** How long the vinyl bed fades when play starts or stops. */
const STOP_FADE = 0.03;
/** How long old track channels stay connected after a station change, so fading voices finish. */
const CHANNEL_GRACE_MS = 200;
/** How far ahead playback starts after play, a seek, or a station change. */
export const START_LEAD = 0.3;
/** Extra time rendered after the song, so reverb and delay tails finish. */
const RENDER_TAIL = 3;
const RENDER_RATE = 44100;
/** How much of an offline render is booked at once, in seconds. */
const RENDER_CHUNK = 2;

/** Toneweft's final compressor, makeup gain, limiter and soft clip, wired in that order. */
interface MasterChain {
  compressor: DynamicsCompressorNode;
  makeup: GainNode;
  limiter: DynamicsCompressorNode;
  clip: WaveShaperNode;
  /** Connect the mix here. */
  input: AudioNode;
  /** Connect this to the output. */
  output: AudioNode;
}

function createMasterChain(ctx: BaseAudioContext): MasterChain {
  // A gentle glue compressor: it only catches peaks (2:1 above -14 dBFS) and lets attacks through
  // (20 ms), so songs keep their dynamics. Loudness between songs is matched before the master with
  // Engine.setTrim(), not by squashing. (DynamicsCompressorNode also adds its own makeup gain.)
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 6;
  compressor.ratio.value = 2;
  compressor.attack.value = 0.02;
  compressor.release.value = 0.25;

  const makeup = ctx.createGain();
  makeup.gain.value = MAKEUP_GAIN;

  // The safety ceiling: catches what gets past the compressor at -1 dBFS.
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.1;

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
  /** The most synth sources sounding at once; past it the quietest older notes fade. Defaults to `OSCILLATOR_BUDGET`
   *  (200), which a phone keeps up with. Raise it where sound matters more than speed. */
  maxSources?: number;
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
  /** A song's level trim before the master, from setTrim(): matches loudness between songs. */
  private readonly trimGain: GainNode;
  private trimValue = 0;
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
  /** Piano notes still to render ahead of playback, earliest first, and the timer rendering them. */
  private warmQueue: { patch: SynthPatch; midi: number; velocity: number }[] = [];
  private warmTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly airBuffer: AudioBuffer;
  private readonly airGain: GainNode;
  // The looping beds (vinyl crackle, air) while playing, each with the fade it starts and stops on.
  private beds: { source: AudioBufferSourceNode; fade: GainNode }[] = [];
  /** Every sounding or booked voice, with the time it starts. */
  private readonly voices = new Map<Voice, number>();
  /** Offline measured-voice bank nodes created by bookOffline/bookOfflinePart. */
  private readonly offlineBankNodes: AudioWorkletNode[] = [];
  /** Set once an offline render has banked its measured voices; scheduleNote then keeps the
   * budget bookkeeping without creating nodes for them. */
  private offlineBanked = false;
  /** The audio-thread scheduler clock: posts a tick about every 25 ms while playing, so hidden
   * pages (which Chromium timer-throttles) keep booking notes on time. */
  private tickerNode: AudioWorkletNode | null = null;
  private tickerGain: GainNode | null = null;
  private tickerRunning = false;

  onEnded: (() => void) | null = null;

  constructor(ctx: BaseAudioContext, options: EngineOptions = {}) {
    this.ctx = ctx;
    this.voiceKit = createVoiceKit(ctx);
    if (options.maxSources !== undefined) this.voiceKit.oscillatorBudget = options.maxSources;
    // If playback started on the interval before the worklet module loaded, switch to the
    // audio-thread ticker once it is ready.
    void this.voiceKit.measuredWorkletLoad.then((loaded) => {
      if (this.disposedValue) return;
      if (!loaded) {
        warnWorkletFallback();
        return;
      }
      if (this.playingValue && this.timer !== null) {
        clearInterval(this.timer);
        this.timer = null;
        this.startClock();
      }
    });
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
    this.trimGain = own(ctx.createGain());
    this.lowpass.connect(this.trimGain);
    if (masterChain) {
      this.trimGain.connect(this.compressor);
      this.clip.connect(this.master);
    } else {
      this.trimGain.connect(this.master);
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

  /** The level trim from setTrim(), in dB; 0 until set. */
  get trim(): number {
    return this.trimValue;
  }

  /**
   * Sets the song's level trim in dB (clamped to ±24), applied before the master chain, so songs
   * of different loudness play at the same level without being squashed. Hosts set it per song
   * and style from a measured table; it glides over 50 ms unless `immediate` is true, which sets
   * the level at once (baking offline steps need that: a glide from time 0 would fade in every
   * rendered part).
   */
  setTrim(db: number, immediate = false): void {
    if (this.disposedValue) return;
    this.trimValue = Math.min(Math.max(Number.isFinite(db) ? db : 0, -24), 24);
    const gain = 10 ** (this.trimValue / 20);
    if (immediate) this.trimGain.gain.setValueAtTime(gain, this.ctx.currentTime);
    else this.trimGain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.05);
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
    if (!this.playingValue || !this.clockRunning()) return;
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

  /**
   * Books one note into `live`: adds its budget entry and fades the oldest sounding notes first
   * when the oscillator budget is full. `onStop` runs when a later note stops this entry.
   */
  private bookLive(live: LiveNote[], when: number, spec: BudgetedVoice, onStop?: (at: number) => void): void {
    const booked: LiveNote = {
      start: when,
      end: spec.end,
      count: spec.count,
      level: spec.level,
      stop(at: number): void {
        if (onStop) onStop(at);
        booked.end = Math.min(booked.end, at + STOP_FADE + 0.02);
      },
    };
    for (const toStop of makeRoom(live, when, spec.count, this.voiceKit.oscillatorBudget)) toStop.stop(when);
    live.push(booked);
  }

  /**
   * Simulates offline booking in advance to build the measured voice banks: the budget decisions
   * (makeRoom) depend on every track's voices in booking order, so this walks the same notes the
   * chunked booking will walk and records the banked measured voices with their stop times, so the
   * whole schedule can go into each bank node's processorOptions before rendering starts.
   */
  private prebookOfflineBanks(
    ctx: OfflineAudioContext,
    entries: { track: number; note: ScheduledNote; when: number }[],
  ): void {
    const kit = this.voiceKit;
    if (!kit.measuredWorklet) return;
    const drafts = new Map<number, { patch: SynthPatch; voices: { plan: MeasuredVoice; record: BankVoiceRecord }[] }>();
    const simLive: LiveNote[] = [];
    for (const { track, note, when } of entries) {
      const channel = this.channels[track];
      if (!channel) continue;
      const patch = resolvePatch(STYLE_DEFS[this.styleValue], channel.track);
      if (patch.kind !== 'synth') continue;
      const gain = noteGain(patch.gain, note.velocity, note.pitches.length);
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
        if (bankableMeasured(patch)) {
          const bankable = bankableVoice(kit, patch, pitch, when, note.duration, gain, note.velocity, bends);
          if (bankable) {
            let draft = drafts.get(track);
            if (!draft) {
              draft = { patch, voices: [] };
              drafts.set(track, draft);
            }
            draft.voices.push({ plan: bankable.plan, record: bankable.record });
            this.bookLive(simLive, when, bankable.spec, (at) => {
              if (bankable.record.stopAt === null || at < bankable.record.stopAt) bankable.record.stopAt = at;
            });
            continue;
          }
        }
        const plan = measuredPlanFor(kit, patch, pitch, note.velocity);
        const spec = budgetedVoice(patch, pitch, when, note.duration, gain, plan, 0);
        this.bookLive(simLive, when, spec);
      }
    }
    for (const [track, draft] of drafts) {
      const channel = this.channels[track];
      if (!channel) continue;
      const node = createOfflineMeasuredBank(ctx, draft.patch, channel.gain, draft.voices);
      this.offlineBankNodes.push(node);
    }
    if (drafts.size > 0) this.offlineBanked = true;
  }

  /**
   * Books an offline render in windows of RENDER_CHUNK seconds up to `length`. The first three are
   * booked now; then the render pauses at each chunk boundary to book one more, so every note is
   * booked at least RENDER_CHUNK ahead and a long song never holds every voice. (Pausing at time 0
   * to book the third is not allowed by the Web Audio spec.) The promise resolves once everything is
   * booked, and rejects if a window could not be; the render still runs to its end.
   */
  private async bookWindows(
    ctx: OfflineAudioContext,
    length: number,
    book: (from: number, to: number) => void,
    onProgress?: (fraction: number) => void,
  ): Promise<void> {
    book(-Infinity, RENDER_CHUNK * 2);
    if (typeof ctx.suspend !== 'function') {
      book(RENDER_CHUNK * 2, Infinity);
      return;
    }
    const pauses: Promise<void>[] = [];
    for (let k = 0; (k + 2) * RENDER_CHUNK < length; k += 1) {
      const from = (k + 2) * RENDER_CHUNK;
      const to = from + RENDER_CHUNK;
      if (k === 0) {
        book(from, to);
        continue;
      }
      pauses.push(
        ctx.suspend(k * RENDER_CHUNK).then(() => {
          try {
            book(from, to);
            onProgress?.((k * RENDER_CHUNK) / length);
          } finally {
            // Without this a failed booking would leave the render paused for ever.
            void ctx.resume();
          }
        }),
      );
    }
    await Promise.all(pauses);
  }

  /**
   * @internal Books the loaded song for an offline render; used by `renderSong`. The promise rejects
   * if some notes could not be booked.
   */
  async bookOffline(ctx: OfflineAudioContext, onProgress?: (fraction: number) => void): Promise<void> {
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

    const entries: { track: number; note: ScheduledNote; when: number }[] = [];
    const collect = (from: number, to: number): void => {
      for (const note of notesBetween(timeline, from, to)) entries.push({ track: note.track, note, when: note.start });
    };
    collect(0, RENDER_CHUNK);
    collect(RENDER_CHUNK, RENDER_CHUNK * 2);
    if (typeof ctx.suspend !== 'function') {
      collect(RENDER_CHUNK * 2, Infinity);
    } else {
      for (let k = 0; (k + 2) * RENDER_CHUNK < duration; k += 1) {
        collect((k + 2) * RENDER_CHUNK, (k + 3) * RENDER_CHUNK);
      }
    }
    this.prebookOfflineBanks(ctx, entries);

    const book = (from: number, to: number): void => {
      for (const note of notesBetween(timeline, from, to)) this.scheduleNote(note);
      // An offline render never stops voices early, so don't keep them: holding every voice of a
      // long song would keep all of its nodes in memory.
      this.voices.clear();
    };

    await this.bookWindows(ctx, duration, book, onProgress);
  }

  /**
   * Books one part of a cue into an offline context: the notes written in bars `fromBar` to
   * `toBar`, timed so the part's first bar starts at `preroll` seconds. Notes a micro-timing offset
   * pulls early land in the preroll; release and reverb ring on after the part. Loops and the
   * crackle and air beds are left out. With `layer`, only that layer's tracks are booked.
   * `bakeCue()` uses it for each intro and loop stem. Await the promise along with the
   * render: it rejects if some notes could not be booked.
   */
  async bookOfflinePart(
    ctx: OfflineAudioContext,
    fromBar: number,
    toBar: number,
    preroll: number,
    layer?: string,
  ): Promise<void> {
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
    const entries: { track: number; note: ScheduledNote; when: number }[] = [];
    const collectPart = (from: number, to: number): void => {
      for (const note of notes) {
        const at = note.start - this.startPos;
        if (at >= from && at < to) entries.push({ track: note.track, note, when: at });
      }
    };
    collectPart(-Infinity, RENDER_CHUNK * 2);
    if (typeof ctx.suspend !== 'function') {
      collectPart(RENDER_CHUNK * 2, Infinity);
    } else {
      for (let k = 0; (k + 2) * RENDER_CHUNK < length; k += 1) {
        collectPart((k + 2) * RENDER_CHUNK, (k + 3) * RENDER_CHUNK);
      }
    }
    this.prebookOfflineBanks(ctx, entries);
    await this.bookWindows(ctx, length, book);
  }

  play(): void {
    if (this.disposedValue || !this.songValue || this.playingValue) return;
    if (this.positionValue >= this.duration) this.positionValue = 0;
    this.playingValue = true;
    this.startPos = this.positionValue;
    this.startCtx = this.ctx.currentTime;
    this.scheduledUntil = this.positionValue;

    const begin = (): void => {
      if (!this.playingValue || this.clockRunning()) return;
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
    // Also cancels a play() still waiting for a suspended context to resume.
    this.positionValue = Math.min(this.position, this.duration);
    this.playingValue = false;
    this.stopAll();
    if (this.tickerNode) {
      this.tickerNode.port.onmessage = null;
      try {
        // Let the processor return false from process(), so a disconnected node stops running.
        this.tickerNode.port.postMessage({ type: 'stop' });
      } catch {
        // Already closed.
      }
      try {
        this.tickerNode.disconnect();
      } catch {
        // Already disconnected.
      }
      this.tickerNode = null;
    }
    if (this.tickerGain) {
      this.tickerGain.disconnect();
      this.tickerGain = null;
    }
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
    for (const node of this.offlineBankNodes) {
      try {
        node.port.postMessage({ type: 'dispose' });
      } catch {
        // Already closed.
      }
      try {
        node.disconnect();
      } catch {
        // Already disconnected.
      }
    }
    this.offlineBankNodes.length = 0;
    disposeMeasuredBanks(this.voiceKit);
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
          disposeMeasuredBanks(this.voiceKit, channel.gain);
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

    if (v + LOOKAHEAD > this.scheduledUntil) {
      const from = Math.max(this.scheduledUntil, v - LATE_OK);
      const to = v + LOOKAHEAD;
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
      // Offline renders already scheduled the banked measured voices in their bank node; keep the
      // budget bookkeeping (source counts and levels) identical to the pre-pass, but build no
      // nodes for them.
      if (this.offlineBanked && patch.kind === 'synth' && this.voiceKit.measuredWorklet && bankableMeasured(patch)) {
        const bankable = bankableVoice(this.voiceKit, patch, pitch, when, note.duration, gain, note.velocity, bends);
        if (bankable) {
          this.bookLive(this.voiceKit.live, when, bankable.spec);
          continue;
        }
      }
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

  /** Whether the booking clock is running (the audio-thread ticker or the interval fallback). */
  private clockRunning(): boolean {
    return this.timer !== null || this.tickerRunning;
  }

  /**
   * Starts the booking clock. When the worklet module is loaded the ticks come from an
   * AudioWorklet processor on the audio thread: its messages keep arriving when the page is
   * hidden, unlike setInterval, which Chromium clamps to about once a second in a minimized
   * window. Without the worklet (insecure page, old browser) the 25 ms interval is used.
   */
  private startClock(): void {
    if (this.voiceKit.tickerAvailable && typeof AudioWorkletNode !== 'undefined') {
      if (!this.tickerNode) {
        const node = new AudioWorkletNode(this.ctx, TICKER_PROCESSOR, {
          numberOfInputs: 0,
          outputChannelCount: [1],
          processorOptions: { sampleRate: this.ctx.sampleRate, interval: TICK_MS / 1000 },
        });
        const gain = this.ctx.createGain();
        gain.gain.value = 0;
        node.connect(gain);
        gain.connect(this.ctx.destination);
        node.port.onmessage = () => {
          if (this.playingValue && this.tickerRunning) this.tick();
        };
        this.tickerNode = node;
        this.tickerGain = gain;
      } else {
        this.tickerNode.connect(this.tickerGain!);
      }
      this.tickerRunning = true;
      return;
    }
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  /** Stops the booking clock (both timers and the ticker node's connection). */
  private stopClock(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.tickerRunning) {
      this.tickerRunning = false;
      if (this.tickerNode) {
        try {
          this.tickerNode.disconnect();
        } catch {
          // Already disconnected.
        }
      }
    }
  }

  private stopAll(): void {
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
  try {
    engine.load(song);
    engine.setStyle(style);
    await engine.ready();
    const booked = engine.bookOffline(ctx, onProgress);
    const [buffer] = await Promise.all([ctx.startRendering(), booked]);
    onProgress?.(1);
    return buffer;
  } finally {
    engine.dispose();
  }
}
