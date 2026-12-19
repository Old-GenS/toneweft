import { attackTime, audibleOsc, bendRamp, driveCurve, driveMakeup, fmIndex, pulseCoefficients, velocityFilterAmount } from './curves';
import { midiToFreq } from '../music/pitch';
import { kitClap, kitCowbell, kitToms, measuredPart, type MeasuredPart } from './patches';
import type { DrumKit, Osc, SynthPatch, Wave } from './styles';
import { pluckSamples } from './strings';
import { DEFAULT_PIANO, measuredVelocityStep, measuredVoice, type MeasuredVoice } from './measured';
import { loadMeasuredWorklet, MEASURED_BANK_PROCESSOR, MEASURED_PROCESSOR } from './measured-worklet';
import type { BankConfig, BankPlanTemplate, BankVoiceRecord } from './measured-worklet';
import { seededNoise } from './noise';

export interface Voice {
  end: number;
  stop(at: number): void;
}

export interface VoiceKit {
  ctx: BaseAudioContext;
  noise: { white: AudioBuffer; chip: AudioBuffer; metal: AudioBuffer };
  pulse12: PeriodicWave;
  pulse25: PeriodicWave;
  /** Drive curves built per amount, so a patch's curve is only made once. */
  driveCurves: Map<number, Float32Array<ArrayBuffer>>;
  /** Rendered plucked-string buffers, keyed by sample rate, pitch, and string spec. */
  strings: Map<string, AudioBuffer>;
  /** Live voice plans for measured notes (numbers, not audio), keyed by sample rate, model, pitch
   *  and velocity step. */
  measured: Map<string, MeasuredVoice>;
  /** Synth notes booked so far that may still sound, in booking (time) order; see makeRoom. */
  live: LiveNote[];
  /** The most synth sources (oscillators, noise) sounding at once; OSCILLATOR_BUDGET unless changed. */
  oscillatorBudget: number;
  /** Whether the measured-note AudioWorklet is loaded and usable; false until it is. */
  measuredWorklet: boolean;
  /** Whether the worklet module loaded, so the audio-thread scheduler ticker is available. */
  tickerAvailable: boolean;
  /** Resolves once the worklet has loaded, or false if this context cannot use it. */
  measuredWorkletLoad: Promise<boolean>;
  /** Live measured-voice banks: one node per (patch, destination) holding that track's voices. */
  banks: MeasuredBank[];
}

/** One live measured voice bank: a persistent AudioWorkletNode replacing a node per note. */
export interface MeasuredBank {
  patch: SynthPatch;
  out: AudioNode;
  node: AudioWorkletNode;
  nextId: number;
  nextPlanId: number;
  planIds: Map<MeasuredVoice, number>;
  /** Context time after which no post message voice is expected to sound. */
  busyUntil: number;
  timer: ReturnType<typeof setTimeout> | null;
}

/**
 * The most synth sources (oscillators and noise) that may sound at once, across every track. A
 * measured note is an oscillator per partial (about 24 for a piano note), so a slow pedalled piece
 * can stack 600 of them, more than a phone's audio thread renders in time (crackles); a dense synth
 * arrangement can pile up too. Past the budget the quietest sounding notes fade out first: by then
 * they are long-decayed tails under the new notes. Drum hits are short and not counted.
 */
export const OSCILLATOR_BUDGET = 200;

/** A booked synth note: when it sounds, how many sources it holds, and how loud it is at t. */
export interface LiveNote {
  start: number;
  end: number;
  count: number;
  level(t: number): number;
  stop(at: number): void;
}

/**
 * Which booked notes to fade at `time` so a new note of `need` oscillators fits the budget: the
 * quietest first, never one starting at `time` itself (a chord stays whole). Notes that have
 * ended are dropped from `live`. Returns the notes to stop; may leave the total over budget when
 * only simultaneous notes remain.
 */
export function makeRoom(live: LiveNote[], time: number, need: number, budget = OSCILLATOR_BUDGET): LiveNote[] {
  for (let i = live.length - 1; i >= 0; i -= 1) if (live[i].end <= time) live.splice(i, 1);
  let sounding = 0;
  for (const note of live) if (note.start <= time) sounding += note.count;
  if (sounding + need <= budget) return [];
  const older = live.filter((note) => note.start < time).sort((a, b) => a.level(time) - b.level(time));
  const stopped: LiveNote[] = [];
  for (const note of older) {
    if (sounding + need <= budget) break;
    stopped.push(note);
    sounding -= note.count;
  }
  return stopped;
}

const CHIP_NOISE_HOLD = 14;
// The six square-wave oscillators of the classic TR-808/606 metallic voice: nominal documented
// frequencies (the last two are factory trimmer-set, 540 and 800 Hz). Inharmonic on purpose.
const METAL_HZ = [205.3, 304.4, 369.6, 522.7, 540, 800];

export function createVoiceKit(ctx: BaseAudioContext): VoiceKit {
  const length = Math.max(1, Math.floor(ctx.sampleRate));

  const white = ctx.createBuffer(1, length, ctx.sampleRate);
  const whiteData = white.getChannelData(0);
  for (let i = 0; i < whiteData.length; i += 1) whiteData[i] = Math.random() * 2 - 1;

  const chipRandom = seededNoise(7);
  const chip = ctx.createBuffer(1, length, ctx.sampleRate);
  const chipData = chip.getChannelData(0);
  let held = 0;
  for (let i = 0; i < chipData.length; i += 1) {
    if (i % CHIP_NOISE_HOLD === 0) held = chipRandom() * 2 - 1;
    chipData[i] = held;
  }

  const metal = ctx.createBuffer(1, length, ctx.sampleRate);
  const metalData = metal.getChannelData(0);
  for (let i = 0; i < metalData.length; i += 1) {
    let sum = 0;
    for (const hz of METAL_HZ) {
      sum += Math.sign(Math.sin((2 * Math.PI * hz * i) / ctx.sampleRate));
    }
    metalData[i] = sum / METAL_HZ.length;
  }

  // Enough harmonics for a low pulse note to reach Nyquist (about 340 at 65 Hz); 32 stopped at
  // ~2 kHz on bass notes and sounded dull.
  const first = pulseCoefficients(0.125, 256);
  const second = pulseCoefficients(0.25, 256);

  const kit: VoiceKit = {
    ctx,
    noise: { white, chip, metal },
    pulse12: ctx.createPeriodicWave(first.real, first.imag),
    pulse25: ctx.createPeriodicWave(second.real, second.imag),
    driveCurves: new Map(),
    strings: new Map(),
    measured: new Map(),
    live: [],
    oscillatorBudget: OSCILLATOR_BUDGET,
    measuredWorklet: false,
    tickerAvailable: false,
    measuredWorkletLoad: Promise.resolve(false),
    banks: [],
  };
  kit.measuredWorkletLoad = loadMeasuredWorklet(ctx).then((loaded) => {
    kit.measuredWorklet = loaded;
    kit.tickerAvailable = loaded;
    return loaded;
  });
  return kit;
}

function setWave(kit: VoiceKit, osc: OscillatorNode, wave: Wave): void {
  if (wave === 'pulse12') osc.setPeriodicWave(kit.pulse12);
  else if (wave === 'pulse25') osc.setPeriodicWave(kit.pulse25);
  else osc.type = wave;
}

interface SourceSpec {
  node: AudioScheduledSourceNode;
  offset?: number;
  /** Set when the source was already started (a shared chorus LFO starts with its graph). */
  started?: boolean;
}

interface Part {
  nodes: AudioNode[];
  sources: SourceSpec[];
  /** Nodes that stop without an `ended` event, such as the measured-note worklet; called with a stop time. */
  stoppers: ((at: number) => void)[];
}

function part(): Part {
  return { nodes: [], sources: [], stoppers: [] };
}

/** How long a voice cut short (by a seek, pause or station change) takes to fade out. */
const STOP_FADE = 0.03;

// Starts every source at `at`, stops them at `end`, and disconnects the whole voice once the last
// source has ended. `fade` is the gain the voice fades through when it is stopped early.
function makeVoice(
  end: number,
  fade: GainNode | null,
  collected: Part,
  at: number,
): Voice {
  let remaining = collected.sources.length;
  // The fade gain's plain value (it has no automation until a stop), and the start of its fade.
  const level = fade ? fade.gain.value : 1;
  let fadingFrom: number | null = null;
  const cleanup = () => {
    for (const node of collected.nodes) node.disconnect();
  };
  for (const source of collected.sources) {
    source.node.onended = () => {
      remaining -= 1;
      if (remaining <= 0) cleanup();
    };
    if (source.started) {
      // Already running; only its booked stop applies.
    } else if (source.offset !== undefined) (source.node as AudioBufferSourceNode).start(at, source.offset);
    else source.node.start(at);
    source.node.stop(end);
  }
  return {
    end,
    stop(stopAt: number): void {
      // A voice booked ahead that hasn't started yet just never sounds.
      if (at >= stopAt) {
        for (const source of collected.sources) source.node.stop(at);
        // The worklet's stopper adds the voice's fade; undo that here, because this voice was
        // never meant to sound at all.
        for (const stopper of collected.stoppers) stopper(stopAt - STOP_FADE - 0.02);
        return;
      }
      // A sounding voice fades through `fade`, a gain with no automation of its own (for a synth
      // voice the cut gain after its envelope), so its value is plain: pin it at the stop and ramp
      // to zero. Without the pinned point the ramp would run from the last event, or from the time
      // of the call, so the note faded out long before the stop. An earlier stop wins.
      if (fade && (fadingFrom === null || stopAt < fadingFrom)) {
        const gain = fade.gain;
        gain.cancelScheduledValues(stopAt);
        gain.setValueAtTime(level, stopAt);
        gain.linearRampToValueAtTime(0, stopAt + STOP_FADE);
        fadingFrom = stopAt;
      }
      for (const source of collected.sources) source.node.stop(stopAt + STOP_FADE + 0.02);
      for (const stopper of collected.stoppers) stopper(stopAt);
    },
  };
}

// Noise loops, so a tail longer than the one-second buffer (a crash's decay) never runs out; every
// voice stops its sources at its end.
function noiseSpec(kit: VoiceKit, kind: 'white' | 'chip' | 'metal', offsetMax = 0.5): SourceSpec {
  const node = kit.ctx.createBufferSource();
  node.buffer = kit.noise[kind];
  node.loop = true;
  return { node, offset: Math.random() * offsetMax };
}

function clampLevel(value: number): number {
  return Math.max(0.0001, value);
}

export interface Chorus {
  /** Voices connect their envelope output here. */
  input: AudioNode;
  /** Every node the chorus graph owns, for cleanup. */
  nodes: AudioNode[];
  /** The modulation oscillator, already started. */
  lfo: OscillatorNode;
}

// A stereo chorus: two short delay lines modulated in opposite directions, panned left and right,
// summed under a dry centre. The LFO starts with the graph; callers stop it when the graph retires.
export function createChorus(
  ctx: BaseAudioContext,
  settings: NonNullable<SynthPatch['chorus']>,
  out: AudioNode,
): Chorus {
  const mix = Math.max(0, Math.min(1, settings.mix));
  const rate = Math.max(0.01, settings.rate);
  const depth = Math.max(0, settings.depth) / 1000;
  const base = 0.018;

  const input = ctx.createGain();
  input.gain.value = 1;
  const dry = ctx.createGain();
  dry.gain.value = 1 - mix * 0.35;
  const dryPan = ctx.createStereoPanner();
  dryPan.pan.value = 0;
  input.connect(dry);
  dry.connect(dryPan);

  const wet = ctx.createGain();
  wet.gain.value = mix * 0.7;
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = rate;
  const plus = ctx.createGain();
  plus.gain.value = depth;
  const minus = ctx.createGain();
  minus.gain.value = -depth;
  lfo.connect(plus);
  lfo.connect(minus);

  const delayL = ctx.createDelay(0.05);
  const delayR = ctx.createDelay(0.05);
  delayL.delayTime.value = base;
  delayR.delayTime.value = base;
  plus.connect(delayL.delayTime);
  minus.connect(delayR.delayTime);
  input.connect(delayL);
  input.connect(delayR);

  const panL = ctx.createStereoPanner();
  panL.pan.value = -0.75;
  const panR = ctx.createStereoPanner();
  panR.pan.value = 0.75;
  delayL.connect(panL);
  delayR.connect(panR);
  panL.connect(wet);
  panR.connect(wet);

  // The dry and wet panners each lose level when their stereo output is summed back to the track.
  // This makeup keeps a chorus patch close to the same RMS as its unprocessed version.
  const makeup = ctx.createGain();
  makeup.gain.value = 1.45;
  dryPan.connect(makeup);
  wet.connect(makeup);
  makeup.connect(out);

  const nodes: AudioNode[] = [
    input, dry, dryPan, wet, lfo, plus, minus, delayL, delayR, panL, panR, makeup,
  ];
  // Start now, not at time 0: a start time in the past reads as a late note to the scheduler checks.
  lfo.start(ctx.currentTime);
  return { input, nodes, lfo };
}

// The per-voice chorus: the voice's own stage, stopped with the voice.
function chorusStage(
  ctx: BaseAudioContext,
  input: AudioNode,
  out: AudioNode,
  settings: NonNullable<SynthPatch['chorus']>,
  collected: Part,
): void {
  const chorus = createChorus(ctx, settings, out);
  input.connect(chorus.input);
  collected.nodes.push(...chorus.nodes);
  collected.sources.push({ node: chorus.lfo, started: true });
}

/** Whether the measured patch can play through the per-track voice bank: no native oscillators,
 * strings, breath, formants, FM, chorus, highpass or drive, and at most a lowpass filter. Returns
 * the measured part when bankable, null otherwise. */
export function bankableMeasured(patch: SynthPatch): MeasuredPart | null {
  if (patch.kind !== 'synth') return null;
  const part = measuredPart(patch);
  if (!part) return null;
  if (patch.oscs.length > 0 || patch.string || patch.breath) return null;
  if (patch.formants && patch.formants.length > 0) return null;
  if (patch.fm || patch.chorus || patch.highpass) return null;
  if ((patch.drive ?? 0) > 0) return null;
  if (patch.filter && patch.filter.type !== 'lowpass') return null;
  return part;
}

/** Whether `ctx` is a live AudioContext rather than an OfflineAudioContext. */
function isLiveContext(ctx: BaseAudioContext): boolean {
  return typeof (ctx as OfflineAudioContext).startRendering !== 'function';
}

/** The measured note plan for a patch's written `midi` and `velocity`, or null for a non-measured patch. */
export function measuredPlanFor(kit: VoiceKit, patch: SynthPatch, midi: number, velocity: number): MeasuredVoice | null {
  const part = measuredPart(patch);
  if (!part) return null;
  return measuredPlan(kit, part, midi + 12 * (part.octave ?? 0), velocity);
}

export interface BudgetedVoice {
  count: number;
  end: number;
  level(t: number): number;
}

/** The note's budget description as playSynth books it: source count, end time and level at t. */
export function budgetedVoice(
  patch: SynthPatch,
  midi: number,
  time: number,
  duration: number,
  gain: number,
  plan: MeasuredVoice | null,
  extraSources = 0,
): BudgetedVoice {
  const freq = midiToFreq(midi);
  const { decay, sustain, release } = patch.env;
  const attack = attackTime(patch.env.attack, freq);
  const relStart = time + Math.max(duration, attack);
  const end = relStart + release * 2 + 0.05;
  const ln1000 = Math.log(1000);
  if (plan) {
    const strongest = [...plan.oscillators].sort((a, b) => b.early + b.late - (a.early + a.late)).slice(0, 4);
    const scale = gain * (measuredPart(patch)?.level ?? 1);
    const held = (t: number): number => {
      const age = Math.max(0, t - time);
      let sum = 0;
      for (const o of strongest) sum += o.early * Math.exp((-age * ln1000) / o.earlyDecay) + o.late * Math.exp((-age * ln1000) / o.lateDecay);
      return scale * sustain * sum;
    };
    return {
      count: plan.oscillators.length,
      end,
      level(t: number): number {
        if (t <= relStart) return held(t);
        return held(relStart) * Math.exp(-(t - relStart) / Math.max(0.001, release / 4));
      },
    };
  }
  let count = extraSources;
  for (const spec of patch.oscs) if (audibleOsc(freq, spec.octave)) count += 1;
  if (patch.string && audibleOsc(freq, patch.string.octave)) count += 1;
  if (patch.breath && patch.breath.level > 0) count += 1;
  if (patch.vibrato) count += 1;
  if (patch.fm) count += 1;
  const held = (t: number): number => {
    const age = Math.max(0, t - time);
    if (age < attack) return gain * (age / attack);
    return gain * (sustain + (1 - sustain) * Math.exp(-(age - attack) / Math.max(0.001, decay / 3)));
  };
  return {
    count,
    end,
    level(t: number): number {
      if (t <= relStart) return held(t);
      return held(relStart) * Math.exp(-(t - relStart) / Math.max(0.001, release / 4));
    },
  };
}

/** The bank's fixed settings for a bankable measured patch. */
export function bankConfigFor(patch: SynthPatch): BankConfig {
  const part = measuredPart(patch);
  return {
    decayTau: Math.max(0.001, patch.env.decay / 3),
    sustain: patch.env.sustain,
    releaseTau: Math.max(0.001, patch.env.release / 4),
    releaseEnd: patch.env.release * 2 + 0.05,
    level: part?.level ?? 1,
    vibrato: patch.vibrato ? { rate: patch.vibrato.rate, cents: patch.vibrato.cents, delay: patch.vibrato.delay } : null,
    filter: patch.filter ? { hz: patch.filter.hz, q: patch.filter.q, tau: Math.max(0.001, patch.filter.envDecay / 3) } : null,
  };
}

export function bankPlanFor(plan: MeasuredVoice): BankPlanTemplate {
  return {
    partials: plan.oscillators.map((o) => ({
      hz: o.hz,
      early: o.early,
      late: o.late,
      earlyDecay: o.earlyDecay,
      lateDecay: o.lateDecay,
    })),
    knock: plan.hammer.level > 0 ? { level: plan.hammer.level, hz: plan.hammer.hz, decay: plan.hammer.decay } : null,
  };
}

export interface BankableVoice {
  plan: MeasuredVoice;
  /** Bank voice record without the bank-local `id` / `plan` index. */
  record: BankVoiceRecord;
  spec: BudgetedVoice;
}

/** Everything one measured note needs to play in the voice bank, or null when the patch is not
 * bankable (the caller then uses the single-note worklet or oscillator path). */
export function bankableVoice(
  kit: VoiceKit,
  patch: SynthPatch,
  midi: number,
  time: number,
  duration: number,
  gain: number,
  velocity: number,
  bends: { time: number; pitch: number; glide?: number }[],
  plan?: MeasuredVoice | null,
): BankableVoice | null {
  if (!bankableMeasured(patch)) return null;
  const chosen = plan ?? measuredPlanFor(kit, patch, midi, velocity);
  if (!chosen) return null;
  const freq = midiToFreq(midi);
  const attack = attackTime(patch.env.attack, freq);
  let filterStart: number | null = null;
  if (patch.filter) {
    const envelope = patch.velFilter
      ? velocityFilterAmount(patch.filter.envAmount, velocity, patch.velFilter)
      : patch.filter.envAmount;
    filterStart = Math.min(patch.filter.hz * envelope, 18000);
  }
  return {
    plan: chosen,
    record: {
      seed: midi,
      start: time,
      gain,
      attack,
      relAt: Math.max(duration, attack),
      filterStart,
      bends: bendRamp(bends, midi, duration, 0),
      stopAt: null,
    },
    spec: budgetedVoice(patch, midi, time, duration, gain, chosen),
  };
}

function registerBankPlan(bank: MeasuredBank, plan: MeasuredVoice): number {
  const existing = bank.planIds.get(plan);
  if (existing !== undefined) return existing;
  const id = bank.nextPlanId++;
  bank.planIds.set(plan, id);
  bank.node.port.postMessage({ type: 'plan', id, plan: bankPlanFor(plan) });
  return id;
}

/** Retires a bank node: disconnects it and removes it from the kit. */
function retireBank(kit: VoiceKit, bank: MeasuredBank): void {
  if (bank.timer !== null) {
    clearTimeout(bank.timer);
    bank.timer = null;
  }
  try {
    // Tell the processor to retire too: a disconnected worklet node keeps getting process()
    // calls in Chromium until its processor returns false.
    bank.node.port.postMessage({ type: 'dispose' });
  } catch {
    // Already closed.
  }
  try {
    bank.node.disconnect();
  } catch {
    // Already disconnected.
  }
  bank.planIds.clear();
  const index = kit.banks.indexOf(bank);
  if (index >= 0) kit.banks.splice(index, 1);
}

function touchBank(kit: VoiceKit, bank: MeasuredBank, until: number): void {
  if (until > bank.busyUntil) bank.busyUntil = until;
  if (bank.timer !== null) clearTimeout(bank.timer);
  const delay = Math.max(0.1, bank.busyUntil - kit.ctx.currentTime + 0.25);
  bank.timer = setTimeout(() => {
    bank.timer = null;
    if (kit.ctx.currentTime < bank.busyUntil) {
      touchBank(kit, bank, bank.busyUntil);
      return;
    }
    retireBank(kit, bank);
  }, delay * 1000);
}

function getLiveBank(kit: VoiceKit, patch: SynthPatch, out: AudioNode): MeasuredBank {
  for (const bank of kit.banks) if (bank.patch === patch && bank.out === out) return bank;
  const node = new AudioWorkletNode(kit.ctx, MEASURED_BANK_PROCESSOR, {
    numberOfInputs: 0,
    outputChannelCount: [1],
    processorOptions: { sampleRate: kit.ctx.sampleRate, config: bankConfigFor(patch), plans: [], schedule: null },
  });
  node.connect(out);
  const bank: MeasuredBank = {
    patch,
    out,
    node,
    nextId: 1,
    nextPlanId: 0,
    planIds: new Map(),
    busyUntil: 0,
    timer: null,
  };
  kit.banks.push(bank);
  return bank;
}

function playBankedVoice(kit: VoiceKit, patch: SynthPatch, out: AudioNode, time: number, bankable: BankableVoice): Voice {
  const bank = getLiveBank(kit, patch, out);
  const id = bank.nextId++;
  const planId = registerBankPlan(bank, bankable.plan);
  bank.node.port.postMessage({ type: 'start', voice: { id, plan: planId, ...bankable.record } });
  touchBank(kit, bank, Math.max(bankable.spec.end, time + 0.05));
  const spec = bankable.spec;
  const booked: LiveNote = {
    start: time,
    end: spec.end,
    count: spec.count,
    level: spec.level,
    stop(at: number): void {
      bank.node.port.postMessage({ type: 'stop', id, at });
      booked.end = Math.min(booked.end, at + STOP_FADE + 0.02);
      touchBank(kit, bank, at + STOP_FADE + 0.02);
    },
  };
  for (const note of makeRoom(kit.live, time, spec.count, kit.oscillatorBudget)) note.stop(time);
  kit.live.push(booked);
  return { end: spec.end, stop: booked.stop };
}

/** Stops and disconnects live measured banks (all, or only those attached to `out`). */
export function disposeMeasuredBanks(kit: VoiceKit, out?: AudioNode): void {
  for (let i = kit.banks.length - 1; i >= 0; i -= 1) {
    const bank = kit.banks[i];
    if (out && bank.out !== out) continue;
    retireBank(kit, bank);
  }
}

/** Creates an offline measured bank node with its whole schedule in processorOptions: offline
 * port messages are not reliably delivered before rendering starts. */
export function createOfflineMeasuredBank(
  ctx: BaseAudioContext,
  patch: SynthPatch,
  out: AudioNode,
  voices: { plan: MeasuredVoice; record: BankVoiceRecord }[],
): AudioWorkletNode {
  const planIndex = new Map<MeasuredVoice, number>();
  const plans: BankPlanTemplate[] = [];
  const schedule: BankVoiceRecord[] = [];
  let id = 1;
  for (const { plan, record } of voices) {
    let index = planIndex.get(plan);
    if (index === undefined) {
      index = plans.length;
      planIndex.set(plan, index);
      plans.push(bankPlanFor(plan));
    }
    schedule.push({
      id: id++,
      plan: index,
      seed: record.seed,
      start: record.start,
      gain: record.gain,
      attack: record.attack,
      relAt: record.relAt,
      filterStart: record.filterStart,
      bends: record.bends,
      stopAt: record.stopAt ?? null,
    });
  }
  const node = new AudioWorkletNode(ctx, MEASURED_BANK_PROCESSOR, {
    numberOfInputs: 0,
    outputChannelCount: [1],
    processorOptions: { sampleRate: ctx.sampleRate, config: bankConfigFor(patch), plans, schedule },
  });
  node.connect(out);
  return node;
}

export function playSynth(
  kit: VoiceKit,
  patch: SynthPatch,
  midi: number,
  time: number,
  duration: number,
  gain: number,
  out: AudioNode,
  bends: { time: number; pitch: number; glide?: number }[] = [],
  velocity = 127,
  chorusIn?: AudioNode,
): Voice {
  const { ctx } = kit;
  const freq = midiToFreq(midi);
  if (kit.measuredWorklet && isLiveContext(ctx) && bankableMeasured(patch)) {
    const bankable = bankableVoice(kit, patch, midi, time, duration, gain, velocity, bends);
    if (bankable) return playBankedVoice(kit, patch, out, time, bankable);
  }
  const collected = part();

  // Apply the bend events in order: hold the previous detune, then glide to the next target.
  const scheduleBends = (param: AudioParam, baseDetune: number): void => {
    for (const event of bendRamp(bends, midi, duration, baseDetune)) {
      if (event.ramp) param.linearRampToValueAtTime(event.value, time + event.time);
      else param.setValueAtTime(event.value, time + event.time);
    }
  };

  const env = ctx.createGain();
  const { decay, sustain, release } = patch.env;
  const attack = attackTime(patch.env.attack, freq);
  env.gain.setValueAtTime(0, time);
  env.gain.linearRampToValueAtTime(gain, time + attack);
  env.gain.setTargetAtTime(gain * sustain, time + attack, Math.max(0.001, decay / 3));
  const relStart = time + Math.max(duration, attack);
  // A time constant of release/4 and a stop at 2 × release leave the voice at about 0.03% of its
  // level when it is cut, so notes end without a click.
  env.gain.setTargetAtTime(0, relStart, Math.max(0.001, release / 4));
  // The chorus sits after the envelope, so the whole voice is widened, not just the raw source.
  // With a shared per-track chorus the voice feeds that instead of building its own.
  // A gain after the envelope used only to cut the note short (pause, seek, a style change, the
  // oscillator budget). Holding and ramping the envelope itself is unreliable: after its
  // setTargetAtTime curves, cancelAndHoldAtTime could hold at 0, so a cut note dropped to silence in
  // one sample, a click. This gain has no other automation, so its fade is always clean.
  const cut = ctx.createGain();
  env.connect(cut);
  if (patch.chorus && chorusIn) cut.connect(chorusIn);
  else if (patch.chorus) chorusStage(ctx, cut, out, patch.chorus, collected);
  else cut.connect(out);
  collected.nodes.push(env, cut);

  let destination: AudioNode = env;
  if (patch.filter) {
    const filter = ctx.createBiquadFilter();
    filter.type = patch.filter.type;
    filter.Q.value = patch.filter.q;
    const envelope = patch.velFilter
      ? velocityFilterAmount(patch.filter.envAmount, velocity, patch.velFilter)
      : patch.filter.envAmount;
    filter.frequency.setValueAtTime(Math.min(patch.filter.hz * envelope, 18000), time);
    filter.frequency.setTargetAtTime(patch.filter.hz, time, Math.max(0.001, patch.filter.envDecay / 3));
    filter.connect(env);
    collected.nodes.push(filter);
    destination = filter;
  }
  if (patch.highpass) {
    const highpass = ctx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = patch.highpass.hz;
    highpass.Q.value = patch.highpass.q;
    highpass.connect(destination);
    collected.nodes.push(highpass);
    destination = highpass;
  }

  let oscTarget: AudioNode = destination;
  const drive = patch.drive ?? 0;
  if (drive > 0) {
    const shaper = ctx.createWaveShaper();
    shaper.oversample = '2x';
    let curve = kit.driveCurves.get(drive);
    if (!curve) {
      curve = driveCurve(drive);
      kit.driveCurves.set(drive, curve);
    }
    shaper.curve = curve;
    shaper.connect(destination);
    collected.nodes.push(shaper);
    oscTarget = shaper;
  }

  // Formants: the sources feed parallel band-pass bands, each with its own level, and the bands sum
  // back into one node. The peaks sit at fixed frequencies, so the vowel stays the same at any pitch.
  const formants = patch.formants;
  if (formants && formants.length > 0) {
    const formantIn = ctx.createGain();
    formantIn.gain.value = 1;
    collected.nodes.push(formantIn);
    for (const formant of formants) {
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = formant.hz;
      band.Q.value = formant.q;
      const level = ctx.createGain();
      level.gain.value = formant.gain;
      formantIn.connect(band);
      band.connect(level);
      level.connect(oscTarget);
      collected.nodes.push(band, level);
    }
    oscTarget = formantIn;
  }

  const oscillators: OscillatorNode[] = [];
  // One entry per patch oscillator, in order, so `fm.targets` can name them; undefined when the
  // oscillator was skipped as inaudible.
  const oscBySpec: (OscillatorNode | undefined)[] = [];
  for (const spec of patch.oscs) {
    if (!audibleOsc(freq, spec.octave)) {
      oscBySpec.push(undefined);
      continue;
    }
    const osc = ctx.createOscillator();
    setWave(kit, osc, spec.wave);
    osc.frequency.value = freq * 2 ** spec.octave;
    if (bends.length > 0) scheduleBends(osc.detune, spec.detune);
    else osc.detune.value = spec.detune;
    const level = ctx.createGain();
    level.gain.value = spec.level;
    osc.connect(level);
    level.connect(oscTarget);
    collected.nodes.push(osc, level);
    collected.sources.push({ node: osc });
    oscillators.push(osc);
    oscBySpec.push(osc);
  }

  // The plucked string is voiced with the oscillators: it goes through the same drive, filter, and
  // envelope, and its detune takes the same bends and vibrato.
  const detuneTargets: AudioParam[] = [];
  const string = patch.string;
  if (string && audibleOsc(freq, string.octave)) {
    const stringFreq = freq * 2 ** string.octave;
    const key = `${ctx.sampleRate}:${stringFreq.toFixed(3)}:${string.decay}:${string.brightness}:${string.pick}`;
    let buffer = kit.strings.get(key);
    if (!buffer) {
      const samples = pluckSamples(ctx.sampleRate, stringFreq, string);
      buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
      buffer.copyToChannel(samples, 0);
      kit.strings.set(key, buffer);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const level = ctx.createGain();
    level.gain.value = string.level;
    source.connect(level);
    level.connect(oscTarget);
    if (bends.length > 0) scheduleBends(source.detune, 0);
    collected.nodes.push(source, level);
    collected.sources.push({ node: source });
    detuneTargets.push(source.detune);
  }

  // A measured instrument plays live: one AudioWorkletNode per note when the module is loaded
  // (all partials and the knock inside it), or an oscillator per partial with an early and a late
  // fading stage as the fallback. The audio thread generates it, so nothing is rendered ahead and
  // nothing can be late.
  const measured = measuredPart(patch);
  let measuredPlanned: MeasuredVoice | null = null;
  let measuredWorkletNode: AudioWorkletNode | null = null;
  const end = relStart + release * 2 + 0.05;
  if (measured) {
    const plan = measuredPlan(kit, measured, midi + 12 * (measured.octave ?? 0), velocity);
    measuredPlanned = plan;
    const sum = ctx.createGain();
    sum.gain.value = measured.level;
    sum.connect(oscTarget);
    collected.nodes.push(sum);
    if (kit.measuredWorklet) {
      const { level, hz, decay } = plan.hammer;
      const node = new AudioWorkletNode(ctx, MEASURED_PROCESSOR, {
        numberOfInputs: 0,
        outputChannelCount: [1],
        processorOptions: {
          start: time,
          end,
          rise: 0.002,
          partials: plan.oscillators,
          knock: level > 0 ? { level, hz, decay, seed: midi } : null,
          sampleRate: ctx.sampleRate,
          // Relative to the note start, for the processor's partial gating and early stop. The
          // native env below still applies this envelope to the sound.
          env: {
            attack,
            decayTau: Math.max(0.001, decay / 3),
            sustain,
            releaseAt: Math.max(duration, attack),
            releaseTau: Math.max(0.001, release / 4),
          },
        },
      });
      node.connect(sum);
      collected.nodes.push(node);
      const detune = node.parameters.get('detune');
      if (detune) {
        scheduleBends(detune, 0);
        detuneTargets.push(detune);
      }
      collected.stoppers.push((at) => node.port.postMessage({ stop: at + STOP_FADE + 0.02 }));
      measuredWorkletNode = node;
    } else {
      const rise = time + 0.002;
      for (const o of plan.oscillators) {
        const osc = ctx.createOscillator();
        osc.frequency.value = o.hz;
        if (bends.length > 0) scheduleBends(osc.detune, 0);
        detuneTargets.push(osc.detune);
        collected.nodes.push(osc);
        collected.sources.push({ node: osc });
        for (const [level, decay] of [[o.early, o.earlyDecay], [o.late, o.lateDecay]] as const) {
          if (level < 1e-5) continue;
          const stage = ctx.createGain();
          // Silent from creation, not only from `time`: a gain starts at 1, and when the note starts
          // between two samples the oscillator's first sample can pass at that level (a one-sample
          // spike, heard as a click on some notes).
          stage.gain.value = 0;
          stage.gain.setValueAtTime(0, time);
          stage.gain.linearRampToValueAtTime(level, rise);
          // A decay time is the fall to -60 dB, a factor of 1000: time constant = decay / ln 1000.
          stage.gain.setTargetAtTime(0, rise, decay / Math.log(1000));
          osc.connect(stage);
          stage.connect(sum);
          collected.nodes.push(stage);
        }
      }
      const { level, hz, decay } = plan.hammer;
      if (level > 0) {
        const noise = ctx.createBufferSource();
        noise.buffer = kit.noise.white;
        noise.loop = true;
        // The same one-pole low-pass the rendered model uses: y = (1 - a)x + a·y[-1].
        const a = Math.exp((-2 * Math.PI * hz) / ctx.sampleRate);
        const low = ctx.createIIRFilter([1 - a], [1, -a]);
        // A 1.5 ms rise: switched on at full level, the noise steps from silence in one sample,
        // a click on some notes (whichever noise sample it lands on). The strike stays sharp.
        const knock = ctx.createGain();
        const struck = time + 0.0015;
        knock.gain.value = 0;
        knock.gain.setValueAtTime(0, time);
        knock.gain.linearRampToValueAtTime(level, struck);
        knock.gain.setTargetAtTime(0, struck, decay / Math.log(1000));
        noise.connect(low);
        low.connect(knock);
        knock.connect(sum);
        collected.nodes.push(noise, low, knock);
        collected.sources.push({ node: noise });
      }
    }
  }

  // Breath: band-passed white noise mixed in with the oscillators and string, through the same
  // formants, drive, filter, and envelope, for a flute's air or a breathy pad.
  const breath = patch.breath;
  if (breath && breath.level > 0) {
    const spec = noiseSpec(kit, 'white');
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = breath.hz;
    band.Q.value = breath.q;
    const level = ctx.createGain();
    level.gain.value = breath.level;
    spec.node.connect(band);
    band.connect(level);
    level.connect(oscTarget);
    collected.nodes.push(band, level);
    collected.sources.push(spec);
  }

  if (patch.vibrato) {
    const lfo = ctx.createOscillator();
    lfo.frequency.value = patch.vibrato.rate;
    const depth = ctx.createGain();
    depth.gain.setValueAtTime(0, time);
    depth.gain.setValueAtTime(0, time + patch.vibrato.delay);
    depth.gain.linearRampToValueAtTime(patch.vibrato.cents, time + patch.vibrato.delay + 0.2);
    lfo.connect(depth);
    for (const osc of oscillators) depth.connect(osc.detune);
    for (const target of detuneTargets) depth.connect(target);
    collected.nodes.push(lfo, depth);
    collected.sources.push({ node: lfo });
  }

  if (patch.fm) {
    const { peak, floor } = fmIndex(patch.fm, velocity);
    const attack = patch.fm.attack ?? 0;
    const modulator = ctx.createOscillator();
    modulator.type = 'sine';
    modulator.frequency.value = freq * patch.fm.ratio;
    if (bends.length > 0) scheduleBends(modulator.detune, 0);
    const depth = ctx.createGain();
    if (attack > 0) {
      depth.gain.setValueAtTime(freq * floor, time);
      depth.gain.linearRampToValueAtTime(freq * peak, time + attack);
      depth.gain.setTargetAtTime(freq * floor, time + attack, Math.max(0.001, patch.fm.decay / 3));
    } else {
      depth.gain.setValueAtTime(freq * peak, time);
      depth.gain.setTargetAtTime(freq * floor, time, Math.max(0.001, patch.fm.decay / 3));
    }
    modulator.connect(depth);
    const targets = patch.fm.targets;
    if (targets === undefined) {
      for (const osc of oscillators) depth.connect(osc.frequency);
    } else {
      for (const index of targets) {
        const osc = oscBySpec[index];
        if (osc) depth.connect(osc.frequency);
      }
    }
    collected.nodes.push(modulator, depth);
    collected.sources.push({ node: modulator });
  }

  // The worklet node is not a scheduled source, so a voice with nothing else sounding keeps a
  // silent ConstantSourceNode running to the same end: its `ended` event runs the usual cleanup.
  if (measuredWorkletNode && collected.sources.length === 0) {
    const keep = ctx.createConstantSource();
    keep.offset.value = 0;
    keep.connect(oscTarget);
    collected.nodes.push(keep);
    collected.sources.push({ node: keep });
  }

  const voice = makeVoice(end, cut, collected, time);

  // Book the note against the oscillator budget, fading the quietest older notes if it would not
  // fit. A measured note counts its plan's oscillators on both paths, so switching paths does not
  // change what the budget does.
  const extraSources = patch.chorus && !chorusIn ? 1 : 0;
  const spec = budgetedVoice(patch, midi, time, duration, gain, measuredPlanned, extraSources);
  for (const note of makeRoom(kit.live, time, spec.count, kit.oscillatorBudget)) note.stop(time);
  const booked: LiveNote = {
    start: time,
    end: spec.end,
    count: spec.count,
    level: spec.level,
    stop(at: number): void {
      voice.stop(at);
      booked.end = Math.min(booked.end, at + STOP_FADE + 0.02);
    },
  };
  kit.live.push(booked);
  return { end: spec.end, stop: booked.stop };
}

/** A number per model object, so two models that share a name never share rendered notes. */
const MODEL_IDS = new WeakMap<object, number>();
let nextModelId = 0;
function modelId(model: object): number {
  let id = MODEL_IDS.get(model);
  if (id === undefined) {
    id = nextModelId++;
    MODEL_IDS.set(model, id);
  }
  return id;
}

/** A measured note's live voice plan (small numbers, not audio), made once per pitch and velocity step. */
function measuredPlan(kit: VoiceKit, part: MeasuredPart, midi: number, velocity: number): MeasuredVoice {
  const { ctx } = kit;
  const model = part.model ?? DEFAULT_PIANO;
  const step = measuredVelocityStep(velocity);
  const key = `${ctx.sampleRate}:${modelId(model)}:${midi}:${step}`;
  let plan = kit.measured.get(key);
  if (!plan) {
    plan = measuredVoice(ctx.sampleRate, midi, step, model);
    kit.measured.set(key, plan);
  }
  return plan;
}

/**
 * Prepares a measured patch's note (its small live voice plan) ahead of time. Returns false
 * for a patch without a measured instrument. It takes well under a millisecond.
 */
export function warmMeasuredNote(kit: VoiceKit, patch: SynthPatch, midi: number, velocity: number): boolean {
  const part = measuredPart(patch);
  if (!part) return false;
  measuredPlan(kit, part, midi + 12 * (part.octave ?? 0), velocity);
  return true;
}

function silentVoice(time: number): Voice {
  return { end: time, stop(): void {} };
}

export function playDrum(
  kit: VoiceKit,
  drums: DrumKit,
  gm: number,
  time: number,
  gain: number,
  dest: AudioNode,
): Voice {
  const { ctx } = kit;
  const level = clampLevel(gain);
  const collected = part();
  // Every drum voice goes through its own gain, so a hit cut short can fade instead of snapping off.
  const out = ctx.createGain();
  collected.nodes.push(out);

  // The kit's output chain: drive then low-pass, either or both. `out` stays the gain the voice
  // fades through, and with neither stage set the chain is exactly out → dest.
  let chain: AudioNode = out;
  const drive = drums.drive ?? 0;
  if (drive > 0) {
    const shaper = ctx.createWaveShaper();
    shaper.oversample = '2x';
    let curve = kit.driveCurves.get(drive);
    if (!curve) {
      curve = driveCurve(drive);
      kit.driveCurves.set(drive, curve);
    }
    shaper.curve = curve;
    // The curve multiplies quiet input by k / tanh(k); undo that, so drive adds grit and squashes
    // the peaks of a hit without making the whole kit louder.
    const makeup = ctx.createGain();
    makeup.gain.value = driveMakeup(drive);
    chain.connect(shaper);
    shaper.connect(makeup);
    collected.nodes.push(shaper, makeup);
    chain = makeup;
  }
  if (drums.lowpassHz !== undefined) {
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = drums.lowpassHz;
    lowpass.Q.value = 0.7;
    chain.connect(lowpass);
    collected.nodes.push(lowpass);
    chain = lowpass;
  }
  chain.connect(dest);

  switch (gm) {
    case 36: {
      const { kick } = drums;
      const osc = ctx.createOscillator();
      osc.type = kick.wave;
      osc.frequency.setValueAtTime(kick.hz * kick.sweep, time);
      osc.frequency.exponentialRampToValueAtTime(kick.hz, time + kick.sweepTime);
      const body = ctx.createGain();
      body.gain.setValueAtTime(level, time);
      body.gain.exponentialRampToValueAtTime(0.001, time + kick.decay);
      osc.connect(body);
      body.connect(out);
      collected.nodes.push(osc, body);
      collected.sources.push({ node: osc });
      let longest = kick.decay;

      // The shell's thud: a fixed sine under the swept body, at the kit's own pitch.
      if (kick.body) {
        const shell = ctx.createOscillator();
        shell.type = 'sine';
        shell.frequency.value = kick.body.hz;
        const shellGain = ctx.createGain();
        shellGain.gain.setValueAtTime(clampLevel(level * kick.body.level), time);
        shellGain.gain.exponentialRampToValueAtTime(0.001, time + kick.body.decay);
        shell.connect(shellGain);
        shellGain.connect(out);
        collected.nodes.push(shell, shellGain);
        collected.sources.push({ node: shell });
        longest = Math.max(longest, kick.body.decay);
      }

      if (kick.click > 0) {
        const noise = noiseSpec(kit, 'white');
        const highpass = ctx.createBiquadFilter();
        highpass.type = 'highpass';
        highpass.frequency.value = 2500;
        const clickGain = ctx.createGain();
        clickGain.gain.setValueAtTime(clampLevel(level * kick.click), time);
        clickGain.gain.exponentialRampToValueAtTime(0.001, time + 0.005);
        noise.node.connect(highpass);
        highpass.connect(clickGain);
        clickGain.connect(out);
        collected.nodes.push(highpass, clickGain);
        collected.sources.push(noise);
        longest = Math.max(longest, 0.005);
      }
      return makeVoice(time + longest + 0.05, out, collected, time);
    }
    case 38: {
      const { snare } = drums;
      const noise = noiseSpec(kit, snare.noise);
      const filter = ctx.createBiquadFilter();
      filter.type = snare.filter;
      filter.frequency.value = snare.hz;
      filter.Q.value = 0.8;
      const body = ctx.createGain();
      // The crack: band-passed noise that decays naturally. `noiseDecay` lets it fade on its own
      // clock, separate from the drum's tuned partials (as on the TR-909).
      const noiseDecay = snare.noiseDecay ?? snare.decay;
      body.gain.setValueAtTime(clampLevel(level * 0.8), time);
      body.gain.exponentialRampToValueAtTime(0.001, time + noiseDecay);
      noise.node.connect(filter);
      filter.connect(body);
      body.connect(out);
      collected.nodes.push(filter, body);
      collected.sources.push(noise);
      let longest = noiseDecay;

      // A gated snare adds the 80s gated-reverb tail under the crack: darker noise (400 Hz to 3.5 kHz)
      // that blooms in, holds a little under the crack, then is cut off by the "gate" over 40 ms.
      if (snare.gate !== undefined) {
        const tailNoise = noiseSpec(kit, 'white');
        const highpass = ctx.createBiquadFilter();
        highpass.type = 'highpass';
        highpass.frequency.value = 400;
        const lowpass = ctx.createBiquadFilter();
        lowpass.type = 'lowpass';
        lowpass.frequency.value = 3500;
        const tail = ctx.createGain();
        tail.gain.setValueAtTime(0.0001, time);
        tail.gain.linearRampToValueAtTime(clampLevel(level * 0.32), time + 0.012);
        tail.gain.linearRampToValueAtTime(clampLevel(level * 0.24), time + snare.gate);
        tail.gain.linearRampToValueAtTime(0.0001, time + snare.gate + 0.04);
        tailNoise.node.connect(highpass);
        highpass.connect(lowpass);
        lowpass.connect(tail);
        tail.connect(out);
        collected.nodes.push(highpass, lowpass, tail);
        collected.sources.push(tailNoise);
        longest = Math.max(longest, snare.gate + 0.04);
      }

      const tones = snare.tones ?? (snare.toneHz > 0 ? [snare.toneHz] : []);
      const toneDecay = snare.toneDecay ?? snare.decay * 0.5;
      for (let i = 0; i < tones.length; i += 1) {
        const toneHz = tones[i];
        const decay = snare.toneDecays?.[i] ?? toneDecay;
        const toneLevel = snare.toneLevels?.[i] ?? 1;
        const tone = ctx.createOscillator();
        tone.type = 'triangle';
        tone.frequency.value = toneHz;
        const toneGain = ctx.createGain();
        toneGain.gain.setValueAtTime(
          clampLevel((level * 0.5 * toneLevel) / Math.sqrt(tones.length)),
          time,
        );
        toneGain.gain.exponentialRampToValueAtTime(0.001, time + decay);
        tone.connect(toneGain);
        toneGain.connect(out);
        collected.nodes.push(tone, toneGain);
        collected.sources.push({ node: tone });
        longest = Math.max(longest, decay);
      }
      return makeVoice(time + longest + 0.05, out, collected, time);
    }
    case 42:
    case 46: {
      const { hat } = drums;
      const decay = gm === 46 ? hat.decay * 6 : hat.decay;
      const noise = noiseSpec(kit, hat.noise);
      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = hat.hz;
      const body = ctx.createGain();
      body.gain.setValueAtTime(clampLevel(level * 0.45), time);
      body.gain.exponentialRampToValueAtTime(0.001, time + decay);
      if (hat.noise === 'metal') {
        // The documented TR-808/606 path: the six squares go through a bandpass (~7.1 kHz) before
        // the high-pass, which is what gives the metal its bright sizzle without the low buzz.
        const bandpass = ctx.createBiquadFilter();
        bandpass.type = 'bandpass';
        bandpass.frequency.value = 7100;
        bandpass.Q.value = 1;
        noise.node.connect(bandpass);
        bandpass.connect(highpass);
        collected.nodes.push(bandpass);
      } else {
        noise.node.connect(highpass);
      }
      highpass.connect(body);
      body.connect(out);
      collected.nodes.push(highpass, body);
      collected.sources.push(noise);
      return makeVoice(time + decay + 0.05, out, collected, time);
    }
    case 49: {
      // The documented 808 cymbal metal path: the six squares through two parallel bandpasses
      // (~7.1 kHz and ~3.44 kHz) so the shimmer has both a bright top and a lower ring, mixed under
      // the wide high-passed white noise.
      const white = noiseSpec(kit, 'white');
      const metal = noiseSpec(kit, 'metal');
      const whiteGain = ctx.createGain();
      whiteGain.gain.value = 0.5;
      const upperGain = ctx.createGain();
      upperGain.gain.value = 0.4;
      const lowerGain = ctx.createGain();
      lowerGain.gain.value = 0.2;
      const highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = 5000;
      const upper = ctx.createBiquadFilter();
      upper.type = 'bandpass';
      upper.frequency.value = 7100;
      upper.Q.value = 1;
      const lower = ctx.createBiquadFilter();
      lower.type = 'bandpass';
      lower.frequency.value = 3440;
      lower.Q.value = 1;
      const body = ctx.createGain();
      body.gain.setValueAtTime(clampLevel(level * 0.5), time);
      body.gain.exponentialRampToValueAtTime(0.001, time + drums.crashDecay);
      white.node.connect(highpass);
      highpass.connect(whiteGain);
      metal.node.connect(upper);
      upper.connect(upperGain);
      metal.node.connect(lower);
      lower.connect(lowerGain);
      whiteGain.connect(body);
      upperGain.connect(body);
      lowerGain.connect(body);
      body.connect(out);
      collected.nodes.push(whiteGain, upperGain, lowerGain, highpass, upper, lower, body);
      collected.sources.push(white, metal);
      return makeVoice(time + drums.crashDecay + 0.05, out, collected, time);
    }
    case 51: {
      const metal = noiseSpec(kit, 'metal');
      const bandpass = ctx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.frequency.value = 7000;
      bandpass.Q.value = 1;
      const body = ctx.createGain();
      body.gain.setValueAtTime(clampLevel(level * 0.3), time);
      body.gain.exponentialRampToValueAtTime(0.001, time + 0.6);
      metal.node.connect(bandpass);
      bandpass.connect(body);
      body.connect(out);
      collected.nodes.push(bandpass, body);
      collected.sources.push(metal);
      return makeVoice(time + 0.65, out, collected, time);
    }
    case 41:
    case 45:
    case 50: {
      const toms = kitToms(drums);
      const hz = gm === 41 ? toms.hz[0] : gm === 45 ? toms.hz[1] : toms.hz[2];
      const osc = ctx.createOscillator();
      osc.type = toms.wave;
      osc.frequency.setValueAtTime(hz * toms.sweep, time);
      osc.frequency.exponentialRampToValueAtTime(hz, time + toms.sweepTime);
      const body = ctx.createGain();
      body.gain.setValueAtTime(level, time);
      body.gain.exponentialRampToValueAtTime(0.001, time + toms.decay);
      osc.connect(body);
      body.connect(out);
      collected.nodes.push(osc, body);
      collected.sources.push({ node: osc });
      return makeVoice(time + toms.decay + 0.05, out, collected, time);
    }
    case 39: {
      const clap = kitClap(drums);
      const noise = noiseSpec(kit, 'white');
      const bandpass = ctx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.frequency.value = clap.hz;
      bandpass.Q.value = clap.q;
      const body = ctx.createGain();
      const peak = clampLevel(level);
      body.gain.setValueAtTime(peak * 0.7, time);
      body.gain.exponentialRampToValueAtTime(peak * 0.07, time + 0.008);
      body.gain.setValueAtTime(peak * 0.7, time + 0.01);
      body.gain.exponentialRampToValueAtTime(peak * 0.07, time + 0.018);
      body.gain.setValueAtTime(peak * 0.7, time + 0.02);
      body.gain.exponentialRampToValueAtTime(peak * 0.07, time + 0.028);
      body.gain.setValueAtTime(peak * 0.7, time + 0.03);
      body.gain.exponentialRampToValueAtTime(0.001, time + clap.decay);
      noise.node.connect(bandpass);
      bandpass.connect(body);
      body.connect(out);
      collected.nodes.push(bandpass, body);
      collected.sources.push(noise);
      return makeVoice(time + clap.decay + 0.05, out, collected, time);
    }
    case 37: {
      // A rimshot: a short, narrow burst of noise for the stick on the rim, plus a quick low knock
      // for the drum shell. A pure tone here sounds like a cowbell.
      const noise = noiseSpec(kit, 'white');
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 2500;
      filter.Q.value = 3;
      const body = ctx.createGain();
      body.gain.setValueAtTime(clampLevel(level * 0.9), time);
      body.gain.exponentialRampToValueAtTime(0.001, time + 0.035);
      noise.node.connect(filter);
      filter.connect(body);
      body.connect(out);
      const knock = ctx.createOscillator();
      knock.type = 'triangle';
      knock.frequency.value = 450;
      const knockGain = ctx.createGain();
      knockGain.gain.setValueAtTime(clampLevel(level * 0.35), time);
      knockGain.gain.exponentialRampToValueAtTime(0.001, time + 0.025);
      knock.connect(knockGain);
      knockGain.connect(out);
      collected.nodes.push(filter, body, knock, knockGain);
      collected.sources.push(noise, { node: knock });
      return makeVoice(time + 0.08, out, collected, time);
    }
    case 56: {
      // Cowbell: the TR-808's 540 and 800 Hz square oscillators through a bright bandpass.
      const cowbell = kitCowbell(drums);
      const bandpass = ctx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.frequency.value = 1100;
      bandpass.Q.value = 1.4;
      const body = ctx.createGain();
      body.gain.setValueAtTime(clampLevel(level * 0.55), time);
      body.gain.exponentialRampToValueAtTime(0.001, time + cowbell.decay);
      for (const hz of cowbell.hz) {
        const osc = ctx.createOscillator();
        osc.type = 'square';
        osc.frequency.value = hz;
        const mix = ctx.createGain();
        mix.gain.value = 0.5;
        osc.connect(mix);
        mix.connect(bandpass);
        collected.nodes.push(osc, mix);
        collected.sources.push({ node: osc });
      }
      bandpass.connect(body);
      body.connect(out);
      collected.nodes.push(bandpass, body);
      return makeVoice(time + cowbell.decay + 0.05, out, collected, time);
    }
    default:
      out.disconnect();
      return silentVoice(time);
  }
}
