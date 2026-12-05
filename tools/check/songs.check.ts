// Song checker: parses every .song file in a folder and reports its length and any long note in a
// pitched part a semitone away from the pad or bass under it (a minor 2nd or 9th). Every pitched
// part except the pad and bass is checked against them. Clashes are a report, not a failure: some
// are intended (passing notes, a maj7 against its root). Parse errors fail.
// A song may declare its chord progression in `# chords:` comment lines (one symbol per bar,
// cycling, `# chords @N:` to change from bar N); the checker then also counts long on-beat notes
// outside the bar's chord ("off-chord"). That count is a report too, not a failure.
// A song can explain a deliberate clash or off-chord note with a `# ok @<bar> <track> <note>: <reason>`
// comment line on its own line, anywhere in the file; a matching one counts as explained.
// The analysis itself lives in analyze.ts so the audition page can show the same numbers.
//   npm run check:songs                      (checks examples)
//   CHECK_DIR=out npm run check:songs        (checks another folder)
//   SONG=demo npm run check:songs            (checks one song by name, file name, or path)
//   SIBLINGS=techno npm run check:songs      (adds the report of each song in that style)
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { STYLE_DEFS, resolvePatch, withBankInstruments } from '../../src/audio/styles';
import { analyzeSong } from './analyze';
import { cueLines } from './cue';

const DIR = process.env.CHECK_DIR ?? 'examples';
// SONG narrows the check to one song. A name or file name is looked up in DIR; a path brings its
// own folder.
const SONG = process.env.SONG;
const FOLDER = SONG && /[\\/]/.test(SONG) ? dirname(SONG) : DIR;
const NAME = SONG ? basename(SONG).replace(/\.song$/, '') : null;
// CHECK_DETAIL=1 lists every clash: time, track, note, its length, and the pad or bass note under it.
const DETAIL = Boolean(process.env.CHECK_DETAIL);
// SIBLINGS=<style> adds a report of every song in that style: key, tempo, bars, length, kit, bass,
// lead instrument and every part it uses (the resolved patch names, without duplicates).
const SIBLINGS = process.env.SIBLINGS;
const siblingRows: string[] = [];

it(`songs in ${FOLDER} parse; clash report`, () => {
  const lines: string[] = [];
  let failed = 0;
  const wanted = NAME ? `${NAME}.song` : null;
  const files = wanted
    ? existsSync(join(FOLDER, wanted))
      ? [wanted]
      : []
    : readdirSync(FOLDER)
        .filter((f) => f.endsWith('.song'))
        .sort();
  if (wanted && files.length === 0) {
    lines.push(`no song file at ${join(FOLDER, wanted)}`);
    failed += 1;
  }
  for (const file of files) {
    const text = readFileSync(join(FOLDER, file), 'utf8');
    const result = analyzeSong(text);
    if (!result.ok) {
      failed += 1;
      lines.push(`${file}: PARSE ERROR ${result.errors.join('; ')}`);
      continue;
    }
    if (result.chordError) failed += 1;
    const song = result.song;
    if (!song) continue;
    const total = Math.round(result.seconds);
    const mins = `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
    if (SIBLINGS && song.meta.style === SIBLINGS) {
      const withBank = withBankInstruments(song);
      const patchName = (role: string) => {
        const k = withBank.tracks.findIndex((t) => t.role === role);
        return k < 0 ? '—' : resolvePatch(STYLE_DEFS[SIBLINGS], withBank.tracks[k]).name;
      };
      const firstLead = withBank.tracks.find((t) => t.role === 'lead');
      const leadName = firstLead ? resolvePatch(STYLE_DEFS[SIBLINGS], firstLead).name : '—';
      const parts = [...new Set(withBank.tracks.map(
        (t) => resolvePatch(STYLE_DEFS[SIBLINGS], t).name,
      ))].join(', ');
      siblingRows.push(
        `${file.padEnd(30)} ${song.meta.key.padEnd(5)} ${`${song.meta.tempo} BPM`.padEnd(8)} ${String(song.bars.length).padStart(4)}  ${mins.padStart(5)}  kit: ${patchName('drums').padEnd(18)}  bass: ${patchName('bass').padEnd(18)}  lead: ${leadName.padEnd(18)}  parts: ${parts}${song.meta.hidden ? '  hidden' : ''}`,
      );
    }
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
    if (result.song) lines.push(...cueLines(result.song));
    if (DETAIL) {
      lines.push(...result.details);
      for (const unused of result.unusedOk) lines.push(`  ${unused}`);
    }
  }
  if (SIBLINGS) {
    lines.push('');
    lines.push(`Songs in ${SIBLINGS}:`);
    lines.push(...siblingRows);
  }
  console.log(lines.join('\n'));
  expect(failed).toBe(0);
});
