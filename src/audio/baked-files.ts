// Loads a cue that `npx toneweft bake` turned into audio files, so a shipped game plays finished
// audio and never runs the synth. The files and their manifest are described in docs/baked-files.md.
import { isStyle } from '../music/roles';
import type { StyleId } from '../music/roles';
import type { BakedCue, BakedPart } from './bake';

/** One part of a baked cue: its length in seconds and one audio file per layer, beside the manifest. */
export interface BakedFilesPart {
  seconds: number;
  files: Record<string, string>;
}

/** The `<song>.json` that `toneweft bake` writes. */
export interface BakedManifest {
  format: 'toneweft-cue';
  version: 1;
  title: string;
  style: StyleId;
  /** Seconds of lead-in at the start of every file, before the part's first bar. */
  preroll: number;
  layers: string[];
  intro: BakedFilesPart | null;
  loop: BakedFilesPart;
  ending: BakedFilesPart | null;
  /** Hash of the song and the options it was baked with, so `toneweft bake` can skip it unchanged. */
  source: string;
}

export interface LoadBakedCueOptions {
  /** Replaces `fetch`, for a game that packs its files or tracks its downloads. */
  fetch?: (url: string) => Promise<Response>;
}

function isPart(value: unknown, layers: readonly string[]): value is BakedFilesPart {
  const part = value as BakedFilesPart | null;
  return typeof part === 'object' && part !== null && part.seconds > 0 && typeof part.files === 'object' &&
    part.files !== null && layers.every((layer) => typeof part.files[layer] === 'string');
}

/** Checks a manifest read from JSON; throws an Error that says what is wrong with it. */
export function readBakedManifest(data: unknown): BakedManifest {
  const manifest = data as BakedManifest | null;
  if (typeof manifest !== 'object' || manifest === null || manifest.format !== 'toneweft-cue') {
    throw new Error('not a manifest written by `toneweft bake`');
  }
  if (manifest.version !== 1) throw new Error(`manifest version ${String(manifest.version)} needs a newer Toneweft`);
  const { layers } = manifest;
  if (
    !Array.isArray(layers) || layers.length === 0 || !isStyle(manifest.style) || !(manifest.preroll >= 0) ||
    !isPart(manifest.loop, layers) ||
    (manifest.intro !== null && !isPart(manifest.intro, layers)) ||
    (manifest.ending !== null && !isPart(manifest.ending, layers))
  ) {
    throw new Error('the manifest is incomplete; bake the song again');
  }
  return manifest;
}

/**
 * Downloads and decodes a baked cue for `BakedPlayer.play()`. `url` is the manifest's address; the
 * audio files are read from the same folder. It keeps the audio in memory (about 21 MB a minute per
 * layer in stereo), so load the songs a scene needs and drop them afterwards.
 */
export async function loadBakedCue(
  ctx: BaseAudioContext,
  url: string,
  options: LoadBakedCueOptions = {},
): Promise<BakedCue> {
  const get = async (address: string): Promise<Response> => {
    const response = await (options.fetch ?? fetch)(address);
    if (!response.ok) throw new Error(`could not load ${address}: ${response.status}`);
    return response;
  };
  const response = await get(url);
  let manifest: BakedManifest;
  try {
    manifest = readBakedManifest(await response.json());
  } catch (error) {
    // A dev server often answers a wrong address with a web page, which fails here, not above.
    throw new Error(`${url}: ${error instanceof SyntaxError ? 'not JSON; is the address right?' : (error as Error).message}`);
  }

  const folder = url.slice(0, url.replace(/[?#].*$/, '').lastIndexOf('/') + 1);
  let bytes = 0;
  let channels: 1 | 2 = 1;
  const load = async (name: BakedPart['name'], part: BakedFilesPart | null): Promise<BakedPart | null> => {
    if (!part) return null;
    const stems: Record<string, AudioBuffer> = {};
    await Promise.all(
      manifest.layers.map(async (layer) => {
        const address = folder + encodeURIComponent(part.files[layer]);
        const audio = await (await get(address)).arrayBuffer();
        let buffer: AudioBuffer;
        try {
          buffer = await ctx.decodeAudioData(audio);
        } catch {
          throw new Error(`could not decode ${address}`);
        }
        stems[layer] = buffer;
        bytes += buffer.length * buffer.numberOfChannels * 4;
        if (buffer.numberOfChannels > 1) channels = 2;
      }),
    );
    return { name, seconds: part.seconds, stems };
  };
  const [intro, loop, ending] = await Promise.all([
    load('intro', manifest.intro),
    load('loop', manifest.loop),
    load('ending', manifest.ending),
  ]);
  const first = loop!.stems[manifest.layers[0]];
  return {
    title: manifest.title,
    style: manifest.style,
    quality: {
      sampleRate: first.sampleRate,
      channels,
      reverbMaxSeconds: Infinity,
      tailSeconds: Math.max(0, first.duration - manifest.preroll - loop!.seconds),
    },
    preroll: manifest.preroll,
    layers: manifest.layers,
    intro,
    loop: loop!,
    ending,
    bytes,
  };
}
