// `toneweft check`. For a folder: a line for every song, with its length, clashes (a long note a
// semitone from the pad or bass under it) and off-chord notes. For one song: that line, the song's shape
// and levels, and a list of what to fix with the edit to try. What it finds is a report, not a failure;
// parse errors fail.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseSfx } from '../../src/sfx/parse';
import { cueLine, cueProblems } from '../check/cue';
import { analyzeSong } from '../check/analyze';
import type { SongAnalysis } from '../check/analyze';
import { silenceProblems } from '../check/heard';
import { energyTable, levelProblems, levelTable, readExceptions } from '../check/levels';
import type { MeasuredSong } from '../check/levels';
import { noteProblems } from '../check/notes';
import { partProblems, partTable } from '../check/stats';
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

/** Silence in a song, but for the bars that `# balance-ok song:` explains. */
const silences = (song: Song, text: string) => silenceProblems(song, (from, to) => readExceptions(text)('song', from, to) !== null);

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
  limits?: Partial<CueLimits>;
}

/** Checks one song: how it is shaped, how its parts balance, and what to fix. */
export async function checkSong(target: string, options: SongCheckOptions): Promise<CheckResult> {
  const path = resolve(target);
  if (!existsSync(path)) return { code: 1, output: `no song at ${path}` };
  const text = readFileSync(path, 'utf8');
  const result = analyzeSong(text);
  if (!result.ok || !result.song) return { code: 1, output: `${basename(path)}: PARSE ERROR ${result.errors.join('; ')}` };
  const song = result.song;
  const cue = cueLine(song);
  const lines = [songLine(basename(path), song, result), ...(cue ? [cue] : [])];
  const problems = [
    ...(result.chordError ? [{ what: result.chordError, fix: 'Correct the # chords: line.' }] : []),
    ...silences(song, text), ...noteProblems(result.findings), ...cueProblems(song, options.limits).filter(({ what }) => what.includes('past the loop end')), ...partProblems(song),
  ];
  if (options.detail) lines.push('', ...partTable(song), ...result.details, ...result.unusedOk.map((unused) => `  ${unused}`));

  const explained: string[] = [];
  for (const measured of await options.measure(text, { styles: options.styles ?? [null] })) {
    const report = levelProblems(measured, text);
    const inStyle = measured.style === song.meta.style ? '' : `in ${measured.style}, `;
    problems.push(...report.problems.map(({ what, fix }) => ({ what: inStyle + what, fix })));
    explained.push(...report.explained.map((what) => inStyle + what));
    lines.push('', ...energyTable(song, measured), '', ...levelTable(measured));
  }
  if (!song.tracks.some((track) => track.role === 'lead')) {
    lines.push('', 'No track has role=lead, so the parts were not compared: read the levels yourself.');
  }
  if (explained.length > 0) lines.push('', 'Explained in the song (# balance-ok):', ...explained.map((what) => `  ${what}`));
  const lengths = cueProblems(song, options.limits).filter(({ what }) => !what.includes('past the loop end'));
  if (lengths.length > 0) lines.push('', 'Worth knowing, nothing to fix: memory in a game grows with length.', ...lengths.map(({ what }) => `  ${what}`));
  lines.push('', ...(problems.length === 0
    ? ['Nothing to fix. Ask a person to listen: this check reads the song, it does not hear it.']
    : [`To fix (${problems.length}), then check again:`,
      ...problems.map(({ what, fix }, i) => `${String(i + 1).padStart(3)}. ${what}\n     ${fix}`)]));
  return { code: result.chordError ? 1 : 0, output: lines.join('\n') };
}

/** Checks a folder: every `*.song` and `*.sfx` directly in it, sorted. Or one `.sfx` file. */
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
    lines.push(...[...silences(song, text), ...cueProblems(song, options.limits)].map(({ what }) => `  note: ${what}`));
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
