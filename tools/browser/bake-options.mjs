// The parts of `toneweft bake` that need no browser: its options, file names, manifest and the check
// for songs that changed since they were baked. Tested by tests/bake-files.test.mjs.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { STYLES } from './styles.mjs';

const FORMATS = ['mp3', 'wav'];
/** Memory one song may take in a game, in MB: a minute's loop with a boss layer fits in stereo. */
const MAX_MB = 50;

/** Reads the command line; throws an Error with a message for the user when it makes no sense. */
export function parseBakeArgs(argv) {
  const values = {};
  const flags = new Set();
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) positional.push(arg);
    else if (['--mono', '--force', '--check'].includes(arg)) flags.add(arg);
    else if (['--out', '--format', '--bitrate', '--style', '--max-mb'].includes(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value`);
      values[arg] = value;
      i += 1;
    } else throw new Error(`unknown option ${arg}`);
  }
  if (positional.length !== 1) throw new Error('give one .song file or a folder of them');
  const format = values['--format'] ?? 'mp3';
  if (!FORMATS.includes(format)) throw new Error(`--format must be ${FORMATS.join(' or ')}`);
  const bitrate = Number(values['--bitrate'] ?? 96);
  if (!Number.isInteger(bitrate) || bitrate < 32 || bitrate > 320) throw new Error('--bitrate needs kbps from 32 to 320');
  const maxMb = Number(values['--max-mb'] ?? MAX_MB);
  if (!(maxMb > 0)) throw new Error('--max-mb needs a number above 0');
  const style = values['--style'] ?? null;
  if (style !== null && !STYLES.includes(style)) throw new Error(`unknown style ${style}; use ${STYLES.join(', ')}`);
  return {
    target: resolve(positional[0]),
    /** Null for the songs' own folder, where GameAudio looks. */
    out: values['--out'] === undefined ? null : resolve(values['--out']),
    format,
    bitrate,
    maxMb,
    style,
    mono: flags.has('--mono'),
    force: flags.has('--force'),
    check: flags.has('--check'),
  };
}

/** The songs to bake: the one named, or every `.song` directly in the folder. */
export function songFiles(target) {
  if (!existsSync(target)) throw new Error(`nothing at ${target}`);
  if (statSync(target).isDirectory()) {
    const songs = readdirSync(target).filter((file) => file.endsWith('.song')).sort();
    if (songs.length === 0) throw new Error(`no .song files in ${target}`);
    return songs.map((file) => join(target, file));
  }
  if (extname(target) !== '.song') throw new Error('give one .song file or a folder of them');
  return [target];
}

/** Identifies a bake: the same song, options and Toneweft version give the same files. */
export function sourceHash(text, options, version) {
  const { format, bitrate, style, mono } = options;
  const settings = [version, format, format === 'mp3' ? bitrate : null, style, mono];
  return createHash('sha256').update(JSON.stringify(settings)).update(text.replaceAll('\r\n', '\n')).digest('hex').slice(0, 16);
}

export const songId = (song) => basename(song, extname(song));
export const stemFile = (id, part, layer, format) => `${id}.${part}.${layer}.${format}`;

/** Beside the song, and named so it can't be mistaken for a game's own JSON. */
export const manifestFile = (id) => `${id}.baked.json`;

/** Every audio file a manifest names. */
export function manifestFiles(manifest) {
  return [manifest?.intro, manifest?.loop].flatMap((part) => Object.values(part?.files ?? {}));
}

/** The manifest already in `out` for a song, or null when there is none that can be read. */
export function readManifest(out, id) {
  try {
    const manifest = JSON.parse(readFileSync(join(out, manifestFile(id)), 'utf8'));
    return manifest?.format === 'toneweft-cue' ? manifest : null;
  } catch {
    return null;
  }
}

/** Whether a song's files are all there and match this song, these options and this version. */
export function isCurrent(out, id, hash) {
  const manifest = readManifest(out, id);
  return manifest?.source === hash && manifestFiles(manifest).every((file) => existsSync(join(out, file)));
}

/** ffmpeg arguments that read a WAV on stdin and write an MP3 for looping. */
export function stemArgs(bitrate, out) {
  return ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'wav', '-i', 'pipe:0', '-map_metadata', '-1',
    '-c:a', 'libmp3lame', '-b:a', `${bitrate}k`, '-f', 'mp3', out];
}
