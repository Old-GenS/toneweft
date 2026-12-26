// Renders a song's intro and loop once per layer. Only `toneweft bake` uses it, on the developer's
// machine; it is not part of the package's API, so a game never makes its players wait for a render.
import { Engine } from '../audio/engine';
import { cuePlan, GAME_CUE_QUALITY } from '../music/cue';
import type { CuePart } from '../music/cue';
import type { StyleId } from '../music/roles';
import type { Song } from '../music/song';
import type { BakedCue, BakedPart } from './baked-song';

export interface BakeOptions {
  /** Defaults to the song's own style. */
  style?: StyleId;
  /** Half the memory in the game. */
  mono?: boolean;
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
      const engine = new Engine(ctx, { masterChain: false, meters: false });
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
