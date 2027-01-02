// The parts of `toneweft bake` that need no browser: its options, file names, manifest and the check
// for songs that changed since they were baked. Tested by tests/bake-files.test.mjs.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { STYLES } from './styles.mjs';

const FORMATS = ['mp3', 'wav'];
/**
 * How loud every song plays in a game, in LUFS, before `GameAudio`'s music bus. Every song is measured and
 * brought here, as `song-levels` does for a music app, so nobody sets volumes by hand. It is the level the
 * mixes of EmberSwarm's songs were accepted at, just under the sound effects (a mono file counted from both speakers).
 */
const LOUDNESS = -31;
/** Memory one song may take in a game, in MB: a minute's loop with a boss layer fits in stereo. */
const MAX_MB = 50;
/**
 * The two ways to bake. `game` is light on the player's device, and its limits are there for that. `full` is for the
 * best sound, whatever it costs, and has none. Each setting can be changed by itself with its own option.
 */
export const QUALITIES = {
  game: { bitrate: 96, maxMb: MAX_MB, maxSources: 200 },
  full: { bitrate: 256, maxMb: Infinity, maxSources: Infinity },
};
const ONE_TARGET = 'give one .song or .sfx file, or a folder of them';

const isBakeable = (file) => ['.song', '.sfx'].includes(extname(file));
export const isSounds = (file) => extname(file) === '.sfx';

/** Reads the command line; throws an Error with a message for the user when it makes no sense. */
export function parseBakeArgs(argv) {
  const values = {};
  const flags = new Set();
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) positional.push(arg);
    else if (['--mono', '--force', '--check'].includes(arg)) flags.add(arg);
    else if (['--out', '--format', '--bitrate', '--style', '--max-mb', '--reverb', '--loudness', '--quality', '--max-sources'].includes(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value`);
      values[arg] = value;
      i += 1;
    } else throw new Error(`unknown option ${arg}`);
  }
  if (positional.length !== 1) throw new Error(ONE_TARGET);
  const format = values['--format'] ?? 'mp3';
  if (!FORMATS.includes(format)) throw new Error(`--format must be ${FORMATS.join(' or ')}`);
  const quality = values['--quality'] ?? 'game';
  if (!Object.hasOwn(QUALITIES, quality)) throw new Error(`--quality must be ${Object.keys(QUALITIES).join(' or ')}`);
  const preset = QUALITIES[quality];
  const bitrate = Number(values['--bitrate'] ?? preset.bitrate);
  if (!Number.isInteger(bitrate) || bitrate < 32 || bitrate > 320) throw new Error('--bitrate needs kbps from 32 to 320');
  const maxMb = Number(values['--max-mb'] ?? preset.maxMb);
  if (!(maxMb > 0)) throw new Error('--max-mb needs a number above 0');
  const maxSources = Number(values['--max-sources'] ?? preset.maxSources);
  if (!(maxSources > 0)) throw new Error('--max-sources needs a number above 0');
  const reverb = Number(values['--reverb'] ?? 2.8);
  if (!(reverb >= 0 && reverb <= 10)) throw new Error('--reverb needs seconds from 0 to 10');
  const loudness = Number(values['--loudness'] ?? LOUDNESS);
  if (!Number.isFinite(loudness)) throw new Error('--loudness needs a number of LUFS');
  const style = values['--style'] ?? null;
  if (style !== null && !STYLES.includes(style)) throw new Error(`unknown style ${style}; use ${STYLES.join(', ')}`);
  return {
    target: resolve(positional[0]),
    /** Null for the songs' own folder, where GameAudio looks. */
    out: values['--out'] === undefined ? null : resolve(values['--out']),
    format,
    bitrate,
    maxMb,
    maxSources,
    loudness,
    /** For sounds: the game's `reverbSeconds`. */
    reverb,
    style,
    mono: flags.has('--mono'),
    force: flags.has('--force'),
    check: flags.has('--check'),
  };
}

/** The files to bake: the one named, or every `.song` and `.sfx` directly in the folder. */
export function songFiles(target) {
  if (!existsSync(target)) throw new Error(`nothing at ${target}`);
  if (statSync(target).isDirectory()) {
    const songs = readdirSync(target).filter(isBakeable).sort();
    if (songs.length === 0) throw new Error(`no .song or .sfx files in ${target}`);
    return songs.map((file) => join(target, file));
  }
  if (!isBakeable(target)) throw new Error(ONE_TARGET);
  return [target];
}

/** Identifies a bake: the same text, options and Toneweft version give the same files. */
export function sourceHash(text, options, version, sounds = false) {
  const { format, bitrate, style, mono, maxSources, loudness } = options;
  const settings = [version, format, format === 'mp3' ? bitrate : null, sounds ? options.reverb : style, mono, ...(sounds ? [] : [String(maxSources), loudness])];
  return createHash('sha256').update(JSON.stringify(settings)).update(text.replaceAll('\r\n', '\n')).digest('hex').slice(0, 16);
}

/** Sounds keep their ending, so `boss.song` and `boss.sfx` never write the same files. */
export const songId = (file) => (isSounds(file) ? basename(file) : basename(file, extname(file)));
export const stemFile = (id, part, layer, format) => `${id}.${part}.${layer}.${format}`;

/** Beside the song, and named so it can't be mistaken for a game's own JSON. */
export const manifestFile = (id) => `${id}.baked.json`;

/** Every audio file a manifest names. */
export function manifestFiles(manifest) {
  if (manifest?.file) return [manifest.file];
  return [manifest?.intro, manifest?.loop].flatMap((part) => Object.values(part?.files ?? {}));
}

/** The manifest already in `out` for a song, or null when there is none that can be read. */
export function readManifest(out, id) {
  try {
    const manifest = JSON.parse(readFileSync(join(out, manifestFile(id)), 'utf8'));
    return ['toneweft-cue', 'toneweft-sounds'].includes(manifest?.format) ? manifest : null;
  } catch {
    return null;
  }
}

/** Whether a song's files are all there and match this song, these options and this version. */
export function isCurrent(out, id, hash) {
  const manifest = readManifest(out, id);
  return manifest?.source === hash && manifestFiles(manifest).length > 0 && manifestFiles(manifest).every((file) => existsSync(join(out, file)));
}

/** ffmpeg arguments that read a WAV on stdin and write an MP3 for looping. */
export function stemArgs(bitrate, out) {
  return ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'wav', '-i', 'pipe:0', '-map_metadata', '-1',
    '-c:a', 'libmp3lame', '-b:a', `${bitrate}k`, '-f', 'mp3', out];
}
