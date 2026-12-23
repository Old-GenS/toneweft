// `toneweft check`: parses every song in a folder (or one song) and prints each one's length,
// clashes (a long note a semitone from the pad or bass under it) and off-chord notes, then a summary.
// Clashes and off-chord notes are a report, not a failure; parse errors fail.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseSfx } from '../../src/sfx/parse';
import { cueLines } from '../check/cue';
import { analyzeSong } from '../check/analyze';
import { resolvePatch, STYLE_DEFS, withBankInstruments } from '../../src/audio/styles';
import type { CueLimits } from '../../src/music/cue';
import type { StyleId } from '../../src/music/roles';
import type { Song } from '../../src/music/song';

export interface CheckResult {
  code: number;
  output: string;
}

/** One song's row in the `--siblings` list: its key, tempo, length and the instruments it uses. */
function siblingRow(file: string, song: Song, mins: string): string {
  const tracks = withBankInstruments(song).tracks;
  const patch = (track: (typeof tracks)[number]) => resolvePatch(STYLE_DEFS[song.meta.style], track).name;
  const first = (role: string) => {
    const track = tracks.find((one) => one.role === role);
    return track ? patch(track) : '—';
  };
  const parts = [...new Set(tracks.map(patch))].join(', ');
  return `${file.padEnd(30)} ${song.meta.key.padEnd(5)} ${`${song.meta.tempo} BPM`.padEnd(8)} ${String(song.bars.length).padStart(4)}  ${mins.padStart(5)}  kit: ${first('drums').padEnd(18)}  bass: ${first('bass').padEnd(18)}  lead: ${first('lead').padEnd(18)}  parts: ${parts}${song.meta.hidden ? '  hidden' : ''}`;
}

/** Checks a folder (every `*.song` and `*.sfx` directly in it, sorted) or one song or sfx file. */
export function runCheck(
  target: string,
  options: { detail?: boolean; limits?: Partial<CueLimits>; siblings?: StyleId } = {},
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
  const siblings: string[] = [];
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
    if (options.siblings === song.meta.style) siblings.push(siblingRow(file, song, mins));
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
  if (options.siblings) lines.push('', `Songs in ${options.siblings}:`, ...siblings, '');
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
