// Downloads free plucked-string recordings (University of Iowa Electronic Music Studios, anechoic
// chamber, free to use "for any projects, without restrictions") and joins them into one take per
// dynamic: one long WAV per take, notes low to high, no note repeated.
//
//   node tools/piano/fetch-iowa-strings.mjs <pizzicato|double-bass> <out-dir>
//
// pizzicato is cello pizzicato for the low notes and violin pizzicato from D4 up; double-bass is
// double bass pizzicato. Needs ffmpeg. Writes <out-dir>/soft.wav, medium.wav and hard.wav (mono,
// 48 kHz, 24-bit) and takes.json listing the notes each take holds, and deletes the downloads.
// Nothing here ships in the package.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { noteName } from './notes.ts';

const BASE = 'https://theremin.music.uiowa.edu/sound%20files/MIS/Strings/';
const FOLDER = { Violin: 'violin', Cello: 'cello', Bass: 'doublebass' };
const DYNAMIC = { soft: 'pp', medium: 'mf', hard: 'ff' };
// Files per take, in order. The Iowa violin and cello takes were recorded in different chunks at
// each dynamic, so each take lists its own; together they cover the range once.
const INSTRUMENTS = {
  pizzicato: {
    highpass: 50,
    takes: {
      soft: ['Cello.pizz.pp.sulC.C2Bb2', 'Cello.pizz.pp.sulG.B2C4', 'Violin.pizz.pp.sulD.D4B4',
        'Violin.pizz.pp.sulA.C5Bb5', 'Violin.pizz.pp.sulE.B5B6', 'Violin.pizz.pp.sulE.C7G7'],
      medium: ['Cello.pizz.mf.sulC.C2B2', 'Cello.pizz.mf.sulG.C3B3', 'Violin.pizz.mf.sulD.D4Ab4',
        'Violin.pizz.mf.sulD.A4G5', 'Violin.pizz.mf.sulE.Ab5F6', 'Violin.pizz.mf.sulE.Gb6Gb7',
        'Violin.pizz.mf.sulE.A7'],
      hard: ['Cello.pizz.ff.sulC.C2A2', 'Cello.pizz.ff.sulC.Bb2Gb3', 'Cello.pizz.ff.sulC.G3Db4',
        'Violin.pizz.ff.sulD.D4Ab4', 'Violin.pizz.ff.sulD.A4A5', 'Violin.pizz.ff.sulE.Bb5G6',
        'Violin.pizz.ff.sulE.Ab6Ab7'],
    },
  },
  'double-bass': {
    highpass: 30,
    takes: Object.fromEntries(Object.entries(DYNAMIC).map(([take, d]) => [take,
      [`Bass.pizz.${d}.sulE.E1B1`, `Bass.pizz.${d}.sulA.C2B2`, `Bass.pizz.${d}.sulD.C3B3`, `Bass.pizz.${d}.sulG.C4G4`]])),
  },
};

const NAMES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** A note name with flats, like "Eb4", as a MIDI note (middle C is C4). */
function parseNote(name) {
  const match = /^([A-G])(b|#)?(-?\d)$/.exec(name);
  if (!match) throw new Error(`not a note name: ${name}`);
  return NAMES[match[1]] + (match[2] === 'b' ? -1 : match[2] === '#' ? 1 : 0) + (Number(match[3]) + 1) * 12;
}

/** Every semitone from the first note of a range to the second, inclusive. */
function rangeNotes(range) {
  const match = /^([A-G](?:b|#)?-?\d)([A-G](?:b|#)?-?\d)?$/.exec(range);
  if (!match) throw new Error(`bad range: ${range}`);
  const first = parseNote(match[1]);
  const last = match[2] ? parseNote(match[2]) : first;
  return Array.from({ length: last - first + 1 }, (_, i) => noteName(first + i));
}

const [instrument, outArg] = process.argv.slice(2);
const spec = INSTRUMENTS[instrument];
if (!spec || !outArg) {
  console.error('usage: node tools/piano/fetch-iowa-strings.mjs <pizzicato|double-bass> <out-dir>');
  process.exit(1);
}

const out = resolve(outArg);
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(out, 'download-'));
const played = Object.fromEntries(Object.keys(DYNAMIC).map((take) => [take, []]));
// Notes per joined file, so the analysis can split each file on its own.
const groups = Object.fromEntries(Object.keys(DYNAMIC).map((take) => [take, []]));
// The sample where each joined file starts, so the analysis need not guess the joins.
const starts = Object.fromEntries(Object.keys(DYNAMIC).map((take) => [take, []]));

/** A WAV file's length in samples (ffprobe's duration_ts for a PCM stream). */
function sampleCount(file) {
  return Number(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=duration_ts', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim());
}

try {
  const silent = join(work, 'silence.wav');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono',
    '-t', '1', '-c:a', 'pcm_f32le', silent]);

  for (const take of Object.keys(DYNAMIC)) {
    const parts = [];
    for (const name of spec.takes[take]) {
      const file = `${name}.aiff`;
      const range = name.split('.').pop();
      const aiff = join(work, file);
      const wav = join(work, `${name}.wav`);
      try {
        execFileSync('curl', ['-sfL', '--retry', '3', '-o', aiff, BASE + FOLDER[name.split('.')[0]] + '/' + file], { timeout: 300_000 });
      } catch {
        console.warn(`missing ${file}: left out of the take`);
      }
      if (!existsSync(aiff)) continue;
      // Mono 48 kHz float, the low end cleared twice. No trimming: the analysis finds the strikes.
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', aiff, '-ac', '1', '-ar', '48000',
        '-af', `highpass=f=${spec.highpass},highpass=f=${spec.highpass}`,
        '-c:a', 'pcm_f32le', wav]);
      rmSync(aiff);
      parts.push(wav);
      played[take].push(...rangeNotes(range));
      groups[take].push(rangeNotes(range).length);
      process.stdout.write('.');
    }
    let at = 0;
    parts.forEach((part, i) => {
      if (i > 0) at += 48000; // the second of silence before it
      starts[take].push(at);
      at += sampleCount(part);
    });
    const list = join(work, `${take}.txt`);
    const entries = [];
    parts.forEach((part, i) => {
      if (i > 0) entries.push(`file '${silent}'`);
      entries.push(`file '${part}'`);
    });
    writeFileSync(list, entries.join('\n'));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list,
      '-c:a', 'pcm_s24le', join(out, `${take}.wav`)]);
    for (const p of parts) rmSync(p);
    console.log(` ${take}.wav`);
  }
  writeFileSync(join(out, 'takes.json'), `${JSON.stringify({ ...played, groups, starts }, null, 2)}\n`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
