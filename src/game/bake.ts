// Renders a song's intro and loop once per layer, and a game's sounds into one stretch of audio. Only `toneweft bake` uses it, on the developer's
// machine; it is not part of the package's API, so a game never makes its players wait for a render.
import { Engine } from '../audio/engine';
import { cuePlan, GAME_CUE_QUALITY } from '../music/cue';
import type { CuePart } from '../music/cue';
import type { StyleId } from '../music/roles';
import type { Song } from '../music/song';
import type { SfxBank } from '../sfx/parse';
import type { BakedCue, BakedPart } from './baked-song';
import { RENDER_RATE, Sfx } from './sfx';
import type { BakedSound } from './sound-files';

export interface BakeOptions {
  /** Defaults to the song's own style. */
  style?: StyleId;
  /** Half the memory in the game. */
  mono?: boolean;
  /** The most synth sources sounding at once; none left out unless set. */
  maxSources?: number;
}

// Fade the last 0.25 s of a stem, so a delay echo still ringing at the end of the tail stops
// without a click.
function fadeTail(buffer: AudioBuffer): void {
  const length = Math.min(buffer.length, Math.round(0.25 * buffer.sampleRate));
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    const from = data.length - length;
    for (let i = 0; i < length; i += 1) data[from + i] *= 1 - (i + 1) / length;
  }
}

/** Needs `OfflineAudioContext`, so it runs in a browser. Throws for a song without bars. */
export async function bakeCue(song: Song, options: BakeOptions = {}): Promise<BakedCue> {
  const plan = cuePlan(song);
  if (!plan) throw new Error('the song has no bars to loop');
  const { sampleRate, tailSeconds } = GAME_CUE_QUALITY;
  const channels = options.mono ? 1 : GAME_CUE_QUALITY.channels;
  const layers = [...new Set(song.tracks.map((track) => track.layer))];

  const bakePart = async (part: CuePart): Promise<BakedPart> => {
    const stems: Record<string, AudioBuffer> = {};
    const length = Math.ceil((plan.preroll + part.seconds + tailSeconds) * sampleRate);
    for (const layer of layers) {
      const ctx = new OfflineAudioContext(channels, length, sampleRate);
      const engine = new Engine(ctx, { masterChain: false, meters: false, maxSources: options.maxSources ?? Infinity });
      try {
        engine.load(song);
        engine.setStyle(options.style ?? song.meta.style);
        await engine.ready();
        const booked = engine.bookOfflinePart(ctx, part.fromBar, part.toBar, plan.preroll, layer);
        [stems[layer]] = await Promise.all([ctx.startRendering(), booked]);
      } finally {
        engine.dispose();
      }
      fadeTail(stems[layer]);
    }
    return { seconds: part.seconds, stems };
  };

  const intro = plan.intro && (await bakePart(plan.intro));
  return { preroll: plan.preroll, layers, intro, loop: await bakePart(plan.loop) };
}

/** Silence around every sound, so an MP3's smear never reaches the next one. */
const SOUND_GAP = 0.1;
/** 16-bit files clip above full scale, and an MP3 can overshoot its source a little. */
const SOUND_PEAK = 0.8;

/** Renders every sound one after another, each as loud as the file allows, and says where each is. */
export async function bakeSounds(bank: SfxBank, reverbSeconds: number, mono = false): Promise<{ channels: Float32Array[]; sounds: BakedSound[] }> {
  const rendered = new Map<string, AudioBuffer>();
  const ctx = new OfflineAudioContext(1, 1, RENDER_RATE);
  await new Sfx(ctx, { destination: ctx.destination, reverbSeconds }).load(bank, rendered);
  let end = Math.round(SOUND_GAP * RENDER_RATE);
  const placed = bank.sounds.map((sound) => {
    const buffer = rendered.get(sound.name)!;
    const data = Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel));
    const parts = mono && data.length > 1 ? [data[0].map((x, i) => (x + data[1][i]) / 2)] : data;
    const start = end;
    end += buffer.length + Math.round(SOUND_GAP * RENDER_RATE);
    let peak = 1e-6;
    for (const part of parts) for (const x of part) peak = Math.max(peak, Math.abs(x));
    return { sound, parts, start, gain: SOUND_PEAK / peak };
  });
  const channels = Array.from({ length: Math.max(...placed.map(({ parts }) => parts.length)) }, () => new Float32Array(end));
  for (const { parts, start, gain } of placed) {
    channels.forEach((out, channel) => out.set(parts[Math.min(channel, parts.length - 1)].map((x) => x * gain), start));
  }
  return {
    channels,
    sounds: placed.map(({ sound: { name, type, length, vary, voices, gap }, parts, start, gain }) => ({
      name, type, length, vary, voices, gap, at: start / RENDER_RATE, seconds: parts[0].length / RENDER_RATE, channels: parts.length, level: 1 / gain,
    })),
  };
}
