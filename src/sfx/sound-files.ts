// Finds a game's sounds: the audio `npx toneweft bake` made, or, when there is none or the sounds changed
// since, the `.sfx` text, made into audio on the player's device. The files are described in docs/games.md.
import { textHash } from '../game/text-hash';
import type { SfxType } from './parse';
import type { PlayedSound } from './player';
import { readText } from '../game/song-files';

/** One sound in the baked audio: where it starts, how long it is, and the gain that brings back its own level. */
export interface BakedSound extends PlayedSound {
  at: number;
  seconds: number;
  channels: number;
  level: number;
}

/** The `<file>.sfx.baked.json` that `toneweft bake` writes beside the sounds. */
export interface BakedSoundsManifest {
  format: 'toneweft-sounds';
  version: 2;
  /** `textHash()` of the `.sfx` text, which tells whether it changed since. */
  text: string;
  /** The `reverbSeconds` the sounds ring in. */
  reverb: number;
  /** The audio file with every sound, one after another. */
  file: string;
  types: SfxType[];
  sounds: BakedSound[];
  /** Hash of the text, the bake options and the Toneweft version, so `bake` can skip it unchanged. */
  source: string;
}

export interface GameSounds {
  types: readonly SfxType[];
  sounds: readonly PlayedSound[];
  /** The audio by name. */
  rendered: ReadonlyMap<string, AudioBuffer>;
  /** Sounds with a mistake in the text, and what the mistakes are. */
  broken: readonly string[];
  errors: readonly string[];
}

/** Any offline context can decode and hold audio, before the click that a game's own context waits for. */
const RATE = 44100;

async function openBaked(address: string, manifest: BakedSoundsManifest): Promise<GameSounds> {
  const file = address.replace(/[^/]*$/, encodeURIComponent(manifest.file));
  const response = await fetch(file).catch(() => null);
  if (!response?.ok) throw new Error(`${file} is missing`);
  const ctx = new OfflineAudioContext(1, 1, RATE);
  const all = await ctx.decodeAudioData(await response.arrayBuffer()).catch(() => {
    throw new Error(`${file} is not audio this browser can play`);
  });
  const rendered = new Map(manifest.sounds.map(({ name, at, seconds, channels, level }) => {
    const start = Math.round(at * RATE);
    const buffer = ctx.createBuffer(channels, Math.round(seconds * RATE), RATE);
    for (let channel = 0; channel < channels; channel += 1) {
      const data = all.getChannelData(Math.min(channel, all.numberOfChannels - 1)).subarray(start, start + buffer.length);
      buffer.copyToChannel(data.map((x) => x * level), channel);
    }
    return [name, buffer];
  }));
  return { types: manifest.types, sounds: manifest.sounds, rendered, broken: [], errors: [] };
}

/** Loads the sounds at an address. Throws when there are none. */
export async function loadSounds(address: string, reverbSeconds: number): Promise<GameSounds> {
  const [text, json] = await Promise.all([
    readText(address, true),
    // A bundler's blob: or renamed address has no files beside it.
    address.endsWith('.sfx') ? readText(`${address}.baked.json`) : null,
  ]);
  let reason = 'they have not been baked';
  if (json !== null) {
    try {
      const manifest = JSON.parse(json) as BakedSoundsManifest;
      if (manifest.format !== 'toneweft-sounds' || manifest.version !== 2) throw new Error('another Toneweft baked them');
      if (manifest.text !== textHash(text!)) throw new Error('they changed since they were baked');
      if (manifest.reverb !== reverbSeconds) throw new Error(`they were baked with --reverb ${manifest.reverb}, and the game's reverbSeconds is ${reverbSeconds}`);
      return await openBaked(address, manifest);
    } catch (error) {
      reason = (error as Error).message;
    }
  }
  const { liveSounds } = await import('./live-sounds');
  console.info(`toneweft: the sounds are made on this device, because ${reason}. That is fine while you work on them; run \`npx toneweft bake <file.sfx>\` before you ship.`);
  return liveSounds(text!, reverbSeconds);
}
