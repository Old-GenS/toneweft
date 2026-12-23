// The parts of `toneweft render` that need no browser: its options and the ffmpeg arguments.
// Tested by tests/render.test.mjs.
import { basename, dirname, extname, join, resolve } from 'node:path';
import { DEFAULT_TARGET_LUFS } from './song-levels-table.mjs';

export const STYLES = ['synthwave', 'chiptune', 'orchestral', 'techno', 'lofi', 'cinematic', 'altrock', 'ambient', 'studio'];

/** Reads the command line; throws an Error with a message for the user when it makes no sense. */
export function parseRenderArgs(argv) {
  const values = {};
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    if (!['--out', '--style', '--target'].includes(arg)) throw new Error(`unknown option ${arg}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value`);
    values[arg] = value;
    i += 1;
  }
  if (positional.length !== 1 || extname(positional[0]).toLowerCase() !== '.song') throw new Error('give one .song file');
  const song = resolve(positional[0]);
  const out = resolve(values['--out'] ?? `${basename(song, extname(song))}.mp3`);
  const format = extname(out).slice(1).toLowerCase();
  if (format !== 'mp3' && format !== 'wav') throw new Error('--out must end in .mp3 or .wav');
  const style = values['--style'] ?? null;
  if (style !== null && !STYLES.includes(style)) throw new Error(`unknown style ${style}; use ${STYLES.join(', ')}`);
  const target = values['--target'] === undefined ? DEFAULT_TARGET_LUFS : Number(values['--target']);
  if (!Number.isFinite(target) || target >= 0) throw new Error('--target needs a loudness in LUFS below 0, such as -14');
  return { song, out, format, style, target };
}

/** The same path with a .wav ending, used when there is no MP3 encoder. */
export function wavPath(out) {
  return join(dirname(out), `${basename(out, extname(out))}.wav`);
}

/** ffmpeg arguments that read a WAV on stdin and write a tagged MP3. */
export function ffmpegArgs(meta, out) {
  const tags = { title: meta.title, artist: meta.arranger ?? meta.composer, composer: meta.composer, date: meta.year };
  return [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'wav', '-i', 'pipe:0',
    '-c:a', 'libmp3lame', '-b:a', '192k',
    ...Object.entries(tags).filter(([, value]) => value).flatMap(([key, value]) => ['-metadata', `${key}=${value}`]),
    '-f', 'mp3', out,
  ];
}
