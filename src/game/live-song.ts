// Plays a song with the synth, for a song that has not been baked. This is the only file here that
// uses the engine, and song-files.ts imports it on demand, so a shipped game never downloads it.
import { Engine, START_LEAD } from '../audio/engine';
import { gameLoop } from '../music/cue';
import { parseSong } from '../music/song';
import type { GameSong } from './song';

/** Parses the song and builds its engine. `level` is what its last bake turned it to. Throws with the parser's messages when it has mistakes. */
export function liveSong(ctx: BaseAudioContext, text: string, level = 1): GameSong {
  const parsed = parseSong(text);
  if (!parsed.ok) throw new Error(parsed.errors.join('\n'));
  const { song } = parsed;
  const output = ctx.createGain();
  output.gain.value = level;
  const engine = new Engine(ctx, { destination: output, masterChain: false, meters: false });
  engine.load(song);
  engine.setLoop(gameLoop(song));
  return {
    source: 'live',
    layers: [...new Set(song.tracks.map((track) => track.layer))],
    output,
    start() {
      engine.pause();
      engine.seek(0);
      engine.play();
      return ctx.currentTime + START_LEAD;
    },
    fadeLayer: (layer, level, seconds) => engine.setLayerVolume(layer, level, seconds),
    stop: () => engine.pause(),
    dispose() {
      engine.dispose();
      output.disconnect();
    },
  };
}
