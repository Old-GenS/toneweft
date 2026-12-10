// Downloads free mallet recordings (University of Iowa Electronic Music Studios, free to use "for
// any projects, without restrictions") for one instrument and joins them into one take per
// dynamic: one long WAV per take, notes low to high within each range.
//
//   node tools/piano/fetch-iowa-mallets.mjs <instrument> <out-dir>
//
// Instruments: marimba, vibraphone, xylophone, glockenspiel. Needs ffmpeg. Writes
// <out-dir>/soft.wav, medium.wav and hard.wav (mono, 48 kHz, 24-bit), and takes.json listing the
// notes each take holds, and deletes the downloads. Nothing here ships in the package.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { noteName } from './notes.ts';

const BASE = 'https://theremin.music.uiowa.edu/sound%20files/MIS/Percussion/';
const DYNAMIC = { soft: 'pp', medium: 'mf', hard: 'ff' };

const INSTRUMENTS = {
  marimba: { folder: 'Marimba', prefix: 'Marimba.yarn', ranges: ['C2B2', 'C3B3', 'C4B4', 'C5B5', 'C6B6', 'C7'], highpass: 40 },
  vibraphone: { folder: 'Vibraphone', prefix: 'Vibraphone.sustain', ranges: ['C3B3', 'C4B4', 'C5B5', 'C6F6'], highpass: 80 },
  xylophone: { folder: 'Xylophone', prefix: 'xylophone.hardrubber', ranges: ['F4B4', 'C5B5', 'C6B6', 'C7B7', 'C8'], highpass: 200 },
  glockenspiel: { folder: 'Bells', prefix: 'bells.plastic', ranges: ['C5B5', 'C6B6', 'C7B7', 'C8E8'], highpass: 300 },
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
  console.error('usage: node tools/piano/fetch-iowa-mallets.mjs <marimba|vibraphone|xylophone|glockenspiel> <out-dir>');
  process.exit(1);
}

const out = resolve(outArg);
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(out, 'download-'));
const played = Object.fromEntries(Object.keys(DYNAMIC).map((take) => [take, []]));

try {
  const silent = join(work, 'silence.wav');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono',
    '-t', '1', '-c:a', 'pcm_f32le', silent]);

  for (const [take, dynamic] of Object.entries(DYNAMIC)) {
    const parts = [];
    for (const range of spec.ranges) {
      const file = `${spec.prefix}.${dynamic}.${range}.aif`;
      const aiff = join(work, file);
      const wav = join(work, `${take}-${range}.wav`);
      try {
        execFileSync('curl', ['-sfL', '--retry', '3', '-o', aiff, BASE + spec.folder + '/' + file], { timeout: 300_000 });
      } catch {
        console.warn(`missing ${file}: left out of the take`);
      }
      if (!existsSync(aiff)) continue;
      // Mono 48 kHz float, the low end cleared twice so the measured fundamentals sit above the
      // room rumble. No trimming: the analysis finds the strikes.
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', aiff, '-ac', '1', '-ar', '48000',
        '-af', `highpass=f=${spec.highpass},highpass=f=${spec.highpass}`,
        '-c:a', 'pcm_f32le', wav]);
      rmSync(aiff);
      parts.push(wav);
      played[take].push(...rangeNotes(range));
      process.stdout.write('.');
    }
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
  writeFileSync(join(out, 'takes.json'), `${JSON.stringify(played, null, 2)}\n`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
