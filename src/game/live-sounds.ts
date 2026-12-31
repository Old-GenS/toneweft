// Makes a game's sounds from their `.sfx` text, for sounds that have not been baked. sound-files.ts imports it on
// demand, so a shipped game never downloads the parser or the sound maker.
import { parseSfx } from '../sfx/parse';
import { RENDER_RATE, Sfx } from './sfx';
import type { GameSounds } from './sound-files';

/** Parses the text and renders every sound that has no mistake. */
export async function liveSounds(text: string, reverbSeconds: number): Promise<GameSounds> {
  const parsed = parseSfx(text);
  const rendered = new Map<string, AudioBuffer>();
  const ctx = new OfflineAudioContext(1, 1, RENDER_RATE);
  await new Sfx(ctx, { destination: ctx.destination, reverbSeconds }).load(parsed.bank, rendered);
  return { sounds: parsed.bank.sounds, rendered, ...(parsed.ok ? { broken: [], errors: [] } : parsed) };
}
