// Makes the sounds of a `.sfx` bank. `load()` renders each sound, with its reverb, into a buffer, so a play
// costs one buffer source and no reverb runs in the game: a live one cost more than everything else
// together. Until a sound is rendered it is built from oscillators as it plays, without reverb. A shipped game
// plays baked files and never downloads this: only live-sounds.ts, on demand, and the bake import it.
import { driveMakeup, driveNode } from '../drive';
import { BAND_Q, bandGain, bandNoise, squashed } from '../sfx/band';
import type { Range, SfxBank, SfxLayer, SfxSound } from '../sfx/parse';
import { SfxPlayer, TAIL } from './sfx-player';

export interface SfxOptions {
  destination: AudioNode;
  /** Length in seconds of the hall that layers with `verb` ring in; default 0, none. */
  reverbSeconds?: number;
  random?: () => number;
}

export const RENDER_RATE = 44100;
/** Level of the hall next to the dry sound, for `verb=1`. */
const HALL_LEVEL = 0.9;
/** The hall is cut where it falls this far below the sound's peak (-40 dB): unheard, but it costs CPU. */
const UNHEARD = 0.01;
/** A sound's own tail is part of it, so it is cut much lower (-54 dB). */
const UNHEARD_TAIL = 0.002;
const CUT_FADE = 0.05;

export class Sfx extends SfxPlayer<SfxSound> {
  private readonly reverbSeconds: number;
  private hall: AudioBuffer | null = null;
  private readonly noise: AudioBuffer;
  private bandNoise: AudioBuffer | null = null;
  private bank: SfxBank | null = null;

  constructor(ctx: BaseAudioContext, options: SfxOptions) {
    super(ctx, options.destination, options.random);
    this.reverbSeconds = options.reverbSeconds ?? 0;
    const length = Math.floor(1.5 * ctx.sampleRate);
    this.noise = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
  }

  /**
   * Replaces the loaded bank, and resolves once every sound is rendered, which fills `rendered`. Sounds play
   * before that too.
   */
  async load(bank: SfxBank, rendered = new Map<string, AudioBuffer>()): Promise<void> {
    this.bank = bank;
    this.use(bank, rendered);
    for (const sound of bank.sounds) {
      const buffer = await this.render(sound);
      if (this.isDisposed || this.bank !== bank) return;
      rendered.set(sound.name, buffer);
    }
  }

  private async render(sound: SfxSound): Promise<AudioBuffer> {
    const wet = this.reverbSeconds > 0 && sound.layers.some((layer) => layer.verb > 0);
    const seconds = sound.length + TAIL + (wet ? this.reverbSeconds : 0);
    const ctx = new OfflineAudioContext(wet ? 2 : 1, Math.ceil(seconds * RENDER_RATE), RENDER_RATE);
    let send: AudioNode | undefined;
    if (wet) {
      const reverb = ctx.createConvolver();
      this.hall ??= hall(ctx, this.reverbSeconds);
      reverb.buffer = this.hall;
      send = ctx.createGain();
      (send as GainNode).gain.value = HALL_LEVEL;
      send.connect(reverb).connect(ctx.destination);
    }
    const renderer = new Sfx(ctx, { destination: squashInto(ctx.destination, sound, 1) });
    renderer.bandNoise = this.bandNoise;
    for (const layer of sound.layers) renderer.playLayer(layer, 0, 1, 1, send);
    this.bandNoise = renderer.bandNoise;
    const buffer = await ctx.startRendering();
    return trimTail(ctx, buffer, wet ? UNHEARD : UNHEARD_TAIL);
  }

  protected override playUnrendered(sound: SfxSound, destination: AudioNode, t: number, pitch: number, volume: number): boolean {
    const out = squashInto(destination, sound, volume);
    for (const layer of sound.layers) this.playLayer(layer, t, pitch, sound.squash === null ? volume : 1, undefined, out);
    return true;
  }

  private playLayer(layer: SfxLayer, t: number, pitchMul: number, volMul: number, reverb?: AudioNode, out = this.destination): void {
    const { ctx } = this;
    const peak = layer.vol * volMul;
    const s = t + layer.at;
    const end = s + layer.dur;
    const stop = end + TAIL;
    const swept = Math.min(end, s + (layer.sweep ?? layer.dur));
    const gain = ctx.createGain();
    const nodes: AudioNode[] = [gain];
    let source: AudioScheduledSourceNode;

    if (layer.kind === 'tone') {
      const osc = ctx.createOscillator();
      osc.type = layer.wave ?? 'sine';
      glide(osc.frequency, layer, pitchMul, s, end, 20);
      // As in a music instrument: the wave, then its distortion, then the filter that takes the edge off.
      let node: AudioNode = osc;
      if (layer.drive > 0) nodes.push(node = node.connect(driveNode(ctx, layer.drive)));
      if (layer.lowpass) nodes.push(node = node.connect(this.filter('lowpass', layer.q, layer.lowpass, pitchMul, s, swept)));
      node.connect(gain);
      nodes.push(osc, ...this.wobble(layer, osc.detune, s, pitchMul));
      const { fm, from, to } = layer;
      if (fm) nodes.push(...this.shake(osc.frequency, { from: from * fm.ratio, to: to * fm.ratio }, { from: from * fm.from, to: to * fm.to }, pitchMul, s, layer.dur));
      source = osc;
    } else {
      const noise = ctx.createBufferSource();
      if (layer.points) {
        if (!this.bandNoise) {
          const samples = bandNoise(RENDER_RATE);
          this.bandNoise = ctx.createBuffer(1, samples.length, RENDER_RATE);
          this.bandNoise.copyToChannel(samples, 0);
        }
        noise.buffer = this.bandNoise;
        noise.playbackRate.value = pitchMul;
      } else {
        noise.buffer = this.noise;
        noise.loop = true;
      }
      let node: AudioNode = noise;
      // A band goes through its filter twice.
      for (let i = layer.points ? 0 : 1; i < 2; i += 1) {
        const filter = this.filter(layer.filter ?? 'bandpass', layer.points ? BAND_Q : layer.q, layer, pitchMul, s, swept);
        nodes.push(node, ...this.wobble(layer, filter.detune, s, pitchMul));
        node = node.connect(filter);
      }
      nodes.push(node);
      if (layer.drive > 0) {
        // Filtered noise is quiet, and drive would make it much louder.
        const level = ctx.createGain();
        level.gain.value = driveMakeup(layer.drive);
        nodes.push(node = node.connect(driveNode(ctx, layer.drive)));
        nodes.push(node = node.connect(level));
      }
      node.connect(gain);
      source = noise;
    }

    // The attack must end before the decay does. Web Audio sorts events by time, so a later attack
    // would play after the decay and leave the sound at full level until the source stops.
    if (layer.points) {
      const full = peak * bandGain(layer.from * pitchMul, RENDER_RATE);
      gain.gain.value = 0;
      layer.points.forEach(([at, level], i) => {
        const value = full * 10 ** (level / 20);
        if (i === 0) gain.gain.setValueAtTime(value, s + at);
        else gain.gain.exponentialRampToValueAtTime(value, s + at);
      });
      gain.gain.linearRampToValueAtTime(0, stop);
    } else {
      const attack = layer.attack < layer.dur ? layer.attack : layer.dur / 2;
      gain.gain.setValueAtTime(0.0001, s);
      if (attack > 0) gain.gain.linearRampToValueAtTime(peak, s + attack);
      else gain.gain.setValueAtTime(peak, s);
      if (layer.decay > 0) gain.gain.exponentialRampToValueAtTime(peak * layer.sustain, s + attack + layer.decay);
      if (layer.hold > 0) gain.gain.setValueAtTime(peak * layer.sustain, s + attack + layer.decay + layer.hold);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
    }

    gain.connect(out);
    if (layer.verb > 0 && reverb) {
      const send = ctx.createGain();
      send.gain.value = layer.verb;
      gain.connect(send);
      send.connect(reverb);
      nodes.push(send);
    }

    this.track({ source, nodes });
    source.start(s);
    source.stop(stop);
  }

  private filter(type: BiquadFilterType, q: number, cutoff: Range, pitchMul: number, start: number, end: number): BiquadFilterNode {
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    glide(filter.frequency, cutoff, pitchMul, start, end, 40);
    return filter;
  }

  /** The oscillator that shakes a layer's pitch or filter, if it has a wobble. */
  private wobble({ wobble, dur }: SfxLayer, detune: AudioParam, start: number, pitchMul: number): AudioNode[] {
    if (!wobble) return [];
    const cents = wobble.semitones * 100;
    return this.shake(detune, wobble, { from: cents, to: cents }, pitchMul, start, dur, 1);
  }

  /** A sine that moves a value up and down, `rate` times a second and by `depth`, for `wobble` and `fm`. */
  private shake(param: AudioParam, rate: Range, depth: Range, pitchMul: number, start: number, dur: number, depthMul = pitchMul): AudioNode[] {
    const osc = this.ctx.createOscillator();
    glide(osc.frequency, rate, pitchMul, start, start + dur, 0);
    const amount = this.ctx.createGain();
    // A glide to nothing would be over at once. A music instrument's FM falls to this share too.
    glide(amount.gain, depth, depthMul, start, start + dur, depth.from * depthMul * 0.05);
    osc.connect(amount).connect(param);
    osc.start(start);
    osc.stop(start + dur + TAIL);
    return [osc, amount];
  }
}

/** Sets a frequency at `start`, and glides it to its last by `end`, no lower than `lowest`. */
function glide(param: AudioParam, { from, to }: Range, pitchMul: number, start: number, end: number, lowest: number): void {
  param.setValueAtTime(from * pitchMul, start);
  if (to !== from) param.exponentialRampToValueAtTime(Math.max(lowest, to * pitchMul), end);
}

/** Where a sound's layers go to be squashed, if it is, on the way to `destination` at `volume`. */
function squashInto(destination: AudioNode, { squash }: SfxSound, volume: number): AudioNode {
  if (squash === null) return destination;
  const { context: ctx } = destination;
  // Layers can add up past full scale, where a shaper's curve ends, so it gets a quarter of their level.
  const shaper = ctx.createWaveShaper();
  shaper.curve = Float32Array.from({ length: 8193 }, (_, i) => volume * squashed(i / 1024 - 4, 10 ** (squash / 20)));
  const input = ctx.createGain();
  input.gain.value = 0.25;
  input.connect(shaper).connect(destination);
  return input;
}

/** A hall made of decaying noise. */
function hall(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2.2;
  }
  return buffer;
}

/** The buffer up to its last audible sample, with a short fade so the cut makes no click. */
function trimTail(ctx: BaseAudioContext, buffer: AudioBuffer, unheard: number): AudioBuffer {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  let peak = 0;
  for (const data of channels) for (const x of data) peak = Math.max(peak, Math.abs(x));
  let end = buffer.length;
  while (end > 1 && channels.every((data) => Math.abs(data[end - 1]) < peak * unheard)) end -= 1;
  const fade = Math.round(CUT_FADE * buffer.sampleRate);
  const length = Math.min(buffer.length, end + fade);
  const trimmed = ctx.createBuffer(channels.length, length, buffer.sampleRate);
  channels.forEach((data, index) => {
    const kept = data.slice(0, length);
    for (let i = end; i < length; i += 1) kept[i] *= 1 - (i - end + 1) / fade;
    trimmed.copyToChannel(kept, index);
  });
  return trimmed;
}
