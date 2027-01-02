// Finds and opens one song of a game: the files `npx toneweft bake` made, or, when there are none or
// the song changed since, the `.song` text, played live. The files are described in docs/games.md.
import { BakedSong } from './baked-song';
import type { BakedPart } from './baked-song';
import type { GameSong } from './song';
import { textHash } from './text-hash';

/** One part of a baked song: its length in seconds and one audio file per layer. */
export interface BakedFilesPart {
  seconds: number;
  files: Record<string, string>;
}

/** The `<song>.baked.json` that `toneweft bake` writes beside the audio files. */
export interface BakedManifest {
  format: 'toneweft-cue';
  version: 1;
  /** `textHash()` of the song, which tells whether it changed since. */
  song: string;
  /** Seconds of lead-in at the start of every file, before the part's first bar. */
  preroll: number;
  /** Turns the files, saved as loud as they can be, to the loudness that every song plays at. */
  level: number;
  /** What `bake` changed the song's own level by to get there, in dB. */
  matchDb?: number;
  layers: string[];
  intro: BakedFilesPart | null;
  loop: BakedFilesPart;
  /** Hash of the song, the bake options and the Toneweft version, so `bake` can skip it unchanged. */
  source: string;
}

/** A song's downloads. They need no audio context, so they can start before the player clicks. */
export interface SongFiles {
  name: string;
  address: string;
  /** The `.song` text, or null when the game shipped without it. */
  text: string | null;
  baked: { manifest: BakedManifest; audio: Map<string, ArrayBuffer> } | null;
  /** Why the song plays live. */
  reason: string;
  /** What the last bake changed the song's level by, so it plays as loud live, while it is edited, as it ships. */
  matchDb: number;
}

/** The text at an address. When there is none it is null, or an Error that says why if the text is needed. */
export async function readText(address: string, needed = false): Promise<string | null> {
  try {
    const response = await fetch(address);
    if (!response.ok) throw new Error(`the server answered ${response.status}`);
    const text = await response.text();
    // Dev servers often answer a missing file with the game's page.
    if (text.trimStart().startsWith('<')) throw new Error('the server answered with a web page');
    return text;
  } catch (error) {
    if (needed) throw error;
    return null;
  }
}

function isPart(value: unknown, layers: readonly string[]): boolean {
  const part = value as BakedFilesPart | null | undefined;
  return !!part && part.seconds > 0 && layers.every((layer) => typeof part.files?.[layer] === 'string');
}

/** A manifest read from JSON; throws an Error that says what is wrong with it. */
export function readBakedManifest(text: string): BakedManifest {
  let manifest: BakedManifest | null;
  try {
    manifest = JSON.parse(text) as BakedManifest | null;
  } catch {
    manifest = null;
  }
  if (manifest?.format !== 'toneweft-cue') throw new Error('its .baked.json was not written by toneweft bake');
  if (manifest.version !== 1) throw new Error('its files were baked by a newer Toneweft');
  const { layers, intro, loop, preroll, level } = manifest;
  if (
    !Array.isArray(layers) || layers.length === 0 || !(preroll >= 0) || !(level > 0) ||
    !isPart(loop, layers) || (intro !== null && !isPart(intro, layers))
  ) {
    throw new Error('its .baked.json is incomplete');
  }
  return manifest;
}

async function downloadAudio(folder: string, manifest: BakedManifest): Promise<Map<string, ArrayBuffer>> {
  const files = [manifest.intro, manifest.loop].flatMap((part) => Object.values(part?.files ?? {}));
  const audio = new Map<string, ArrayBuffer>();
  await Promise.all(files.map(async (file) => {
    const response = await fetch(folder + encodeURIComponent(file)).catch(() => null);
    if (!response?.ok) throw new Error(`${folder}${file} is missing`);
    audio.set(file, await response.arrayBuffer());
  }));
  return audio;
}

/** Downloads a song. Throws when there is neither a song nor files. */
export async function downloadSong(folder: string, name: string): Promise<SongFiles> {
  const address = `${folder}${encodeURIComponent(name)}`;
  const [text, json] = await Promise.all([readText(`${address}.song`), readText(`${address}.baked.json`)]);
  let baked: SongFiles['baked'] = null;
  let reason = 'it has not been baked';
  let matchDb = 0;
  if (json !== null) {
    try {
      const manifest = readBakedManifest(json);
      matchDb = manifest.matchDb ?? 0;
      if (text !== null && manifest.song !== textHash(text)) throw new Error('it changed since it was baked');
      baked = { manifest, audio: await downloadAudio(folder, manifest) };
    } catch (error) {
      reason = (error as Error).message;
      if (text === null) throw new Error(`the song '${name}' can't play: ${reason}`);
    }
  }
  if (text === null && !baked) {
    throw new Error(`no song called '${name}': there is no ${address}.song. Is it in the folder, and spelled the same?`);
  }
  return { name, address, text, baked, reason, matchDb };
}

async function openBaked(ctx: BaseAudioContext, { manifest, audio }: NonNullable<SongFiles['baked']>): Promise<GameSong> {
  const decode = async (part: BakedFilesPart): Promise<BakedPart> => {
    const stems = await Promise.all(manifest.layers.map(async (layer) => {
      const file = part.files[layer];
      try {
        return [layer, await ctx.decodeAudioData(audio.get(file)!)] as const;
      } catch {
        throw new Error(`${file} is not audio this browser can play`);
      }
    }));
    return { seconds: part.seconds, stems: Object.fromEntries(stems) };
  };
  const [intro, loop] = await Promise.all([manifest.intro && decode(manifest.intro), decode(manifest.loop)]);
  return new BakedSong(ctx, { preroll: manifest.preroll, layers: manifest.layers, intro, loop }, manifest.level);
}

/** Makes a downloaded song ready to play: from its files when they are there and right, else live. */
export async function openSong(ctx: BaseAudioContext, files: SongFiles): Promise<GameSong> {
  let { reason } = files;
  if (files.baked) {
    try {
      return await openBaked(ctx, files.baked);
    } catch (error) {
      reason = (error as Error).message;
    }
  }
  if (files.text === null) throw new Error(`the song '${files.name}' can't play: ${reason}`);
  const { liveSong } = await import('./live-song');
  let song: GameSong;
  try {
    song = liveSong(ctx, files.text, 10 ** (files.matchDb / 20));
  } catch (error) {
    throw new Error(`${files.address}.song has mistakes:\n${(error as Error).message}`);
  }
  console.info(`toneweft: '${files.name}' plays live, because ${reason}. That is fine while you work on it; run \`npx toneweft bake <music folder>\` before you ship, since live music costs far more CPU.`);
  return song;
}
