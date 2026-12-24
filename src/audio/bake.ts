// Game mode: bake a cue (a song with a `loop:` header) into audio buffers once, so a game plays
// buffers instead of running the synth. See docs/game-mode.md.
import { cuePlan } from '../music/cue';
import type { CuePart } from '../music/cue';
import type { StyleId } from '../music/roles';
import type { Song } from '../music/song';
import { Engine } from './engine';

export interface BakeQualitySettings {
  sampleRate: number;
  channels: 1 | 2;
  /** Cap on the convolution reverb, in seconds. */
  reverbMaxSeconds: number;
  /** Seconds rendered after each part for release and reverb. */
  tailSeconds: number;
}

export type BakeQuality = 'game' | 'game-stereo' | 'full' | BakeQualitySettings;

export const BAKE_QUALITIES: Record<'game' | 'game-stereo' | 'full', BakeQualitySettings> = {
  game: { sampleRate: 22050, channels: 1, reverbMaxSeconds: 1.5, tailSeconds: 2 },
  'game-stereo': { sampleRate: 22050, channels: 2, reverbMaxSeconds: 1.5, tailSeconds: 2 },
  full: { sampleRate: 44100, channels: 2, reverbMaxSeconds: Infinity, tailSeconds: 3 },
};

/** One baked part: one buffer per layer, all the same length, each starting `preroll` early. */
export interface BakedPart {
  name: CuePart['name'];
  /** Seconds from the part's first bar to the end of its last bar; the next part starts here. */
  seconds: number;
  stems: Record<string, AudioBuffer>;
}

export interface BakedCue {
  title: string;
  style: StyleId;
  quality: BakeQualitySettings;
  /** Seconds of lead-in at the start of every buffer, before the part's first bar. */
  preroll: number;
  layers: string[];
  intro: BakedPart | null;
  loop: BakedPart;
  ending: BakedPart | null;
  /** Total bytes of every buffer. */
  bytes: number;
}

export interface BakeOptions {
  /** Defaults to the song's own style. */
  style?: StyleId;
  /** Defaults to `game`. */
  quality?: BakeQuality;
  /** Called with 0 to 1 as each stem finishes. */
  onProgress?: (fraction: number) => void;
  /** Level trim in dB (see `Engine.setTrim`), baked into every stem, so cues of different loudness
   *  play at the same level; defaults to 0. */
  trim?: number;
}

export function resolveBakeQuality(quality: BakeQuality = 'game'): BakeQualitySettings {
  return typeof quality === 'string' ? BAKE_QUALITIES[quality] : quality;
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

/**
 * Bakes a cue: renders its intro, loop and ending once per layer at the chosen quality. Needs
 * `OfflineAudioContext`, so it runs in a browser. Throws for a song without a `loop:` header.
 */
export async function bakeCue(song: Song, options: BakeOptions = {}): Promise<BakedCue> {
  const plan = cuePlan(song);
  if (!plan) throw new Error('bakeCue needs a song with a loop: header');
  const quality = resolveBakeQuality(options.quality);
  const style = options.style ?? song.meta.style;
  const layers = [...new Set(song.tracks.map((track) => track.layer))];
  const total = plan.parts.length * layers.length;
  let done = 0;
  let bytes = 0;

  const bakePart = async (part: CuePart): Promise<BakedPart> => {
    const stems: Record<string, AudioBuffer> = {};
    const length = Math.ceil((plan.preroll + part.seconds + quality.tailSeconds) * quality.sampleRate);
    for (const layer of layers) {
      const ctx = new OfflineAudioContext(quality.channels, length, quality.sampleRate);
      const engine = new Engine(ctx, {
        masterChain: false,
        meters: false,
        reverbMaxSeconds: quality.reverbMaxSeconds,
      });
      let buffer: AudioBuffer;
      try {
        engine.load(song);
        engine.setStyle(style);
        engine.setTrim(options.trim ?? 0, true);
        await engine.ready();
        const booked = engine.bookOfflinePart(ctx, part.fromBar, part.toBar, plan.preroll, layer);
        [buffer] = await Promise.all([ctx.startRendering(), booked]);
      } finally {
        engine.dispose();
      }
      fadeTail(buffer);
      stems[layer] = buffer;
      bytes += buffer.length * buffer.numberOfChannels * 4;
      done += 1;
      options.onProgress?.(done / total);
    }
    return { name: part.name, seconds: part.seconds, stems };
  };

  const baked: Partial<Record<CuePart['name'], BakedPart>> = {};
  for (const part of plan.parts) baked[part.name] = await bakePart(part);
  return {
    title: song.meta.title,
    style,
    quality,
    preroll: plan.preroll,
    layers,
    intro: baked.intro ?? null,
    loop: baked.loop!,
    ending: baked.ending ?? null,
    bytes,
  };
}
