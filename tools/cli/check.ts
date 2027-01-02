// `toneweft check`. It says what is broken, and what music theory would question in case it wasn't meant. It has no
// opinion on the music. --detail adds the numbers: loudness, density, rests, how the tune moves.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseSfx } from '../../src/sfx/parse';
import { cueLine } from '../check/cue';
import { analyzeSong } from '../check/analyze';
import type { SongAnalysis } from '../check/analyze';
import { silences } from '../check/heard';
import { energyTable, levelTable } from '../check/levels';
import type { MeasuredSong } from '../check/levels';
import { noteProblems } from '../check/notes';
import { partTable } from '../check/stats';
import { resolvePatch, STYLE_DEFS, withBankInstruments } from '../../src/audio/styles';
import { cueWarnings } from '../../src/music/cue';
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

const minutes = (seconds: number): string => {
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

/** A song's line: its length, clashes and off-chord notes, counted by track. */
function songLine(file: string, song: Song, result: SongAnalysis): string {
  const byTrack = (counts: Record<string, number>): string => {
    const parts = song.tracks.filter((track) => counts[track.id] !== undefined).map((track) => `${track.id} ${counts[track.id]}`);
    return parts.length ? ` [${parts.join(', ')}]` : '';
  };
  const explained = (count: number): string => (count ? ` (+${count} explained)` : '');
  const clashes = `${result.clashes} clashes${explained(result.explained)}${byTrack(result.clashByTrack)}`;
  const at = result.clashAt.length ? ` (at ${result.clashAt.join(', ')})` : '';
  const offChord = result.offChord === null ? ''
    : ` · ${result.offChord} off-chord${explained(result.explainedOffChord)}${byTrack(result.offChordByTrack)}`;
  const error = result.chordError ? ` CHORD MAP ERROR ${result.chordError}` : '';
  return `${file.padEnd(30)} ${minutes(result.seconds).padStart(5)}  ${clashes}${at}${offChord}${error}`;
}

export interface SongCheckOptions {
  /** Renders the song and measures its parts: `measureTracks()` in tools/browser/track-levels.mjs. */
  measure: (text: string, options: { styles: (StyleId | null)[] }) => Promise<MeasuredSong[]>;
  /** The styles to check it in; null is its own. */
  styles?: (StyleId | null)[];
  detail?: boolean;
}

/**
 * Checks one song. What is broken fails: it can't play as written. Clashes and notes outside the chord are music
 * theory, so they are said once, in case they weren't meant. The rest, such as how loud each part is, where nothing
 * plays and how the tune moves, are numbers for whoever asks (`detail`). The song is the composer's.
 */
export async function checkSong(target: string, options: SongCheckOptions): Promise<CheckResult> {
  const path = resolve(target);
  if (!existsSync(path)) return { code: 1, output: `no song at ${path}` };
  const text = readFileSync(path, 'utf8');
  const result = analyzeSong(text);
  if (!result.ok || !result.song) return { code: 1, output: `${basename(path)}: PARSE ERROR ${result.errors.join('; ')}` };
  const song = result.song;
  const cue = cueLine(song);
  const lines = [songLine(basename(path), song, result), ...(cue ? [cue] : [])];
  const broken = [
    ...(result.chordError ? [result.chordError] : []),
    ...song.tracks.filter((track) => track.notes.length === 0).map((track) => `${track.id} has no notes`),
    ...cueWarnings(song).filter((what) => what.includes('past the loop end')),
  ];
  const theory = noteProblems(result.findings);
  if (options.detail) {
    lines.push('', ...partTable(song), ...result.details, ...result.unusedOk.map((unused) => `  ${unused}`));
    const rests = silences(song);
    if (rests.length > 0) lines.push('', 'Where nothing plays:', ...rests.map((rest) => `  ${rest}`));
    for (const measured of await options.measure(text, { styles: options.styles ?? [null] })) {
      lines.push('', ...energyTable(song, measured), '', ...levelTable(measured));
    }
  }
  if (broken.length > 0) lines.push('', 'Broken:', ...broken.map((what) => `  ${what}`));
  if (theory.length > 0) lines.push('', "In case these weren't meant:", ...theory.map((what) => `  ${what}`));
  if (broken.length === 0) lines.push('', 'It plays as written. Whether it is good is for someone to hear.');
  return { code: broken.length > 0 ? 1 : 0, output: lines.join('\n') };
}

/** Checks a folder: every `*.song` and `*.sfx` directly in it, sorted. Or one `.sfx` file. */
export function runCheck(
  target: string,
  options: { detail?: boolean; siblings?: StyleId } = {},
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
    songs = [];
    sfxFiles = [basename(path)];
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
    if (options.siblings === song.meta.style) siblings.push(siblingRow(file, song, minutes(result.seconds)));
    lines.push(songLine(file, song, result));
    const cue = cueLine(song);
    if (cue) lines.push(cue);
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
  if (songs.length > 0 && parseErrors === 0) lines.push('For levels, energy and what to fix, check one song: npx toneweft check <file.song>');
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
