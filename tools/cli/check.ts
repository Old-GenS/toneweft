// `toneweft check`: parses every song in a folder (or one song) and prints the same length, clash
// and off-chord report as `npm run check:songs`, plus a final summary line.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseSfx } from '../../src/sfx/parse';
import { cueLines } from '../check/cue';
import { analyzeSong } from '../check/analyze';
import type { CueLimits } from '../../src/music/cue';

export interface CheckResult {
  code: number;
  output: string;
}

/** Checks a folder (every `*.song` and `*.sfx` directly in it, sorted) or one song or sfx file. */
export function runCheck(
  target: string,
  options: { detail?: boolean; limits?: Partial<CueLimits> } = {},
): CheckResult {
  const path = resolve(target);
  const lines: string[] = [];
  let songs: string[];
  let sfxFiles: string[];
  let folder: string;
  if (!existsSync(path)) {
    return { code: 1, output: `no song folder or file at ${path}` };
  }
  if (statSync(path).isDirectory()) {
    folder = path;
    const entries = readdirSync(folder);
    songs = entries.filter((file) => file.endsWith('.song')).sort();
    sfxFiles = entries.filter((file) => file.endsWith('.sfx')).sort();
  } else {
    folder = resolve(path, '..');
    const file = basename(path);
    songs = file.endsWith('.sfx') ? [] : [file];
    sfxFiles = file.endsWith('.sfx') ? [file] : [];
  }
  let parseErrors = 0;
  let chordErrors = 0;
  for (const file of songs) {
    const text = readFileSync(join(folder, file), 'utf8');
    const result = analyzeSong(text);
    if (!result.ok) {
      parseErrors += 1;
      lines.push(`${file}: PARSE ERROR ${result.errors.join('; ')}`);
      continue;
    }
    if (result.chordError) chordErrors += 1;
    const song = result.song;
    if (!song) continue;
    const total = Math.round(result.seconds);
    const mins = `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
    const breakdown = song.tracks
      .map((track) => [track.id, result.clashByTrack[track.id]] as const)
      .filter(([, count]) => count !== undefined)
      .map(([id, count]) => `${id} ${count}`);
    const clashCount = `${result.clashes} clashes${result.explained ? ` (+${result.explained} explained)` : ''}`;
    const clashText = breakdown.length ? `${clashCount} [${breakdown.join(', ')}]` : clashCount;
    const offBreakdown = song.tracks
      .map((track) => [track.id, result.offChordByTrack[track.id]] as const)
      .filter(([, count]) => count !== undefined)
      .map(([id, count]) => `${id} ${count}`);
    const offCount = `${result.offChord} off-chord${result.explainedOffChord ? ` (+${result.explainedOffChord} explained)` : ''}`;
    const offText = result.offChord !== null
      ? ` · ${offCount}${offBreakdown.length ? ` [${offBreakdown.join(', ')}]` : ''}`
      : '';
    const errorText = result.chordError ? ` CHORD MAP ERROR ${result.chordError}` : '';
    lines.push(
      `${file.padEnd(30)} ${mins.padStart(5)}  ${clashText}${result.clashAt.length ? ` (at ${result.clashAt.join(', ')})` : ''}${offText}${errorText}`,
    );
    lines.push(...cueLines(song, options.limits));
    if (options.detail) {
      lines.push(...result.details);
      for (const unused of result.unusedOk) lines.push(`  ${unused}`);
    }
  }
  for (const file of sfxFiles) {
    const text = readFileSync(join(folder, file), 'utf8');
    const result = parseSfx(text);
    if (!result.ok) {
      parseErrors += 1;
      lines.push(`${file}: PARSE ERROR ${result.errors.join('; ')}`);
      continue;
    }
    lines.push(`${file.padEnd(30)} ${result.bank.sounds.length} sounds`);
  }
  if (songs.length === 0 && sfxFiles.length === 0) lines.push(`no songs in ${folder}`);
  if (sfxFiles.length === 0) {
    lines.push(`${songs.length} songs, ${parseErrors} parse errors`);
  } else {
    lines.push(`${songs.length} songs, ${sfxFiles.length} sfx files, ${parseErrors} parse errors`);
  }
  return {
    code: parseErrors > 0 || chordErrors > 0 || (songs.length === 0 && sfxFiles.length === 0) ? 1 : 0,
    output: lines.join('\n'),
  };
}
