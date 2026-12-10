// Shared steps of the fetch scripts: download a file, convert it to a mono 48 kHz WAV (a whole
// file, or one note trimmed to its strike), join the parts into one take, and write takes.json.
// Needs curl, ffmpeg and ffprobe. Dev-only: nothing here ships in the package.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

/** The rate every converted part and take is written at. */
export const RATE = 48000;

/**
 * Makes `outDir`, runs `work` with a fresh download folder inside it, and deletes that folder
 * afterwards, whether or not `work` succeeded.
 */
export function inWorkDir(outDir: string, work: (dir: string, out: string) => void): void {
  const out = resolve(outDir);
  mkdirSync(out, { recursive: true });
  const dir = mkdtempSync(join(out, 'download-'));
  try {
    work(dir, out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Downloads `url` to `file`. A missing file is warned about and skipped: returns false. */
export function download(url: string, file: string, timeout = 300_000): boolean {
  try {
    execFileSync('curl', ['-sfL', '--retry', '3', '-o', file, url], { timeout });
  } catch {
    console.warn(`missing ${basename(file)}: left out of the take`);
  }
  return existsSync(file);
}

/** A double high-pass at `hz`, which clears room rumble below the lowest fundamental. */
export function highpass(hz: number): string {
  return `highpass=f=${hz},highpass=f=${hz}`;
}

/** Converts a whole file to mono 48 kHz float, through `filter` when given. No trimming. */
export function toWav(input: string, wav: string, filter?: string): void {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', input, '-ac', '1', '-ar', String(RATE),
    ...(filter ? ['-af', filter] : []), '-c:a', 'pcm_f32le', wav]);
}

/**
 * Converts one recorded note to mono 48 kHz float: the lead-in trimmed up to the strike (20 dB
 * under the file's own peak, as the room noise before a soft note is not far below it), cut to
 * `seconds` with a short fade so the next note starts over the end of this one's ring, as when
 * someone plays a list. `before` is a filter to apply first (a high-pass), if any.
 */
export function toNoteWav(input: string, wav: string, seconds: number, before?: string): void {
  const report = spawnSync('ffmpeg', ['-hide_banner', '-i', input, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const peak = Number(/max_volume: (-?[\d.]+) dB/.exec(report)?.[1] ?? -20);
  const trim = `silenceremove=start_periods=1:start_threshold=${peak - 20}dB:start_silence=0.01,apad,atrim=0:${seconds},afade=t=out:st=${seconds - 0.3}:d=0.3`;
  toWav(input, wav, before ? `${before},${trim}` : trim);
}

/** A WAV file's length in samples (ffprobe's duration_ts for a PCM stream). */
function sampleCount(file: string): number {
  return Number(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=duration_ts', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim());
}

/**
 * Joins `parts` (WAVs at RATE) into one 24-bit take at `out`, with `gapSeconds` of digital silence
 * between them, then deletes the parts. Returns the sample where each part starts in the take.
 */
export function joinTake(parts: string[], out: string, dir: string, gapSeconds = 0): number[] {
  const gap = Math.round(gapSeconds * RATE);
  const silence = join(dir, 'silence.wav');
  if (gap > 0 && !existsSync(silence)) {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `anullsrc=r=${RATE}:cl=mono`,
      '-t', String(gapSeconds), '-c:a', 'pcm_f32le', silence]);
  }
  const starts: number[] = [];
  const entries: string[] = [];
  let at = 0;
  parts.forEach((part, i) => {
    if (i > 0 && gap > 0) {
      entries.push(`file '${silence}'`);
      at += gap;
    }
    starts.push(at);
    at += sampleCount(part);
    entries.push(`file '${part}'`);
  });
  const list = join(dir, `${basename(out, '.wav')}.txt`);
  writeFileSync(list, entries.join('\n'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c:a', 'pcm_s24le', out]);
  for (const part of parts) rmSync(part);
  return starts;
}

/** Writes takes.json: the notes each take holds, plus any splitting hints (groups, starts). */
export function writeTakes(out: string, takes: object): void {
  writeFileSync(join(out, 'takes.json'), `${JSON.stringify(takes, null, 2)}\n`);
}
