// Downloads the Versilian Community Sample Library (VCSL) takes of the concert harp and tubular
// bells, for the piano tools to measure into models. VCSL is CC0 (public domain); nothing here
// ships in the package.
//
//   node tools/piano/fetch-vcsl.mjs <concert-harp|tubular-bells> <out-dir>
//
// One file per note. Each is converted to mono 48 kHz float, its lead-in trimmed at 20 dB under
// the file's own peak, and cut to 7 s with a 0.3 s fade; the files are joined per take in note
// order into <out-dir>/<take>.wav (24-bit), with takes.json listing the notes each take holds.
// The download- temp directory is always removed. A missing file is skipped with a warning.
// Needs ffmpeg and curl.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const BASE = 'https://raw.githubusercontent.com/sgossner/VCSL/master/';
const NOTE_SECONDS = 7;

const NAMES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** A note name with flats, like "Eb4", as a MIDI note (middle C is C4). */
function parseNote(name) {
  const match = /^([A-G])(b|#)?(-?\d)$/.exec(name);
  if (!match) throw new Error(`not a note name: ${name}`);
  return NAMES[match[1]] + (match[2] === 'b' ? -1 : match[2] === '#' ? 1 : 0) + (Number(match[3]) + 1) * 12;
}

/** One note and the VCSL file that holds it. */
function entry(note, file) {
  return { note, file };
}

const CONCERT_HARP_FOLDER = 'Chordophones/Composite Chordophones/Concert Harp/';
const TUBULAR_BELLS_FOLDER = 'Idiophones/Struck Idiophones/Tubular Bells 2/';

const INSTRUMENTS = {
  'concert-harp': {
    folder: CONCERT_HARP_FOLDER,
    highpass: null,
    takes: {
      hard: [
        entry('E1', 'KSHarp_E1_f1.wav'),
        entry('G1', 'KSHarp_G1_f1.wav'),
        entry('B1', 'KSHarp_B1_f1.wav'),
        entry('D2', 'KSHarp_D2_f1.wav'),
        entry('F2', 'KSHarp_F2_f1.wav'),
        entry('A2', 'KSHarp_A2_f1.wav'),
        entry('C3', 'KSHarp_C3_f2.wav'),
        entry('E3', 'KSHarp_E3_f1.wav'),
        entry('G3', 'KSHarp_G3_f1.wav'),
        entry('B3', 'KSHarp_B3_f1.wav'),
        entry('D4', 'KSHarp_D4_f1.wav'),
        entry('F4', 'KSHarp_F4_f1.wav'),
        entry('A4', 'KSHarp_A4_f1.wav'),
        entry('C5', 'KSHarp_C5_f1.wav'),
        entry('E5', 'KSHarp_E5_f1.wav'),
        entry('G5', 'KSHarp_G5_f1.wav'),
        entry('B5', 'KSHarp_B5_f1.wav'),
        entry('D6', 'KSHarp_D6_f1.wav'),
        entry('F6', 'KSHarp_F6_f1.wav'),
        entry('A6', 'KSHarp_A6_f1.wav'),
        entry('B6', 'KSHarp_B6_f1.wav'),
        entry('D7', 'KSHarp_D7_f1.wav'),
        entry('F7', 'KSHarp_F7_f1.wav'),
      ],
      medium: [
        entry('G1', 'KSHarp_G1_mp1.wav'),
        entry('B1', 'KSHarp_B1_mf1.wav'),
        entry('D2', 'KSHarp_D2_mf1.wav'),
        entry('F2', 'KSHarp_F2_mf1.wav'),
        entry('A2', 'KSHarp_A2_mf1.wav'),
        entry('C3', 'KSHarp_C3_mf3.wav'),
        entry('E3', 'KSHarp_E3_mf1.wav'),
        entry('G3', 'KSHarp_G3_mf1.wav'),
        entry('B3', 'KSHarp_B3_mf1.wav'),
        entry('D4', 'KSHarp_D4_mf1.wav'),
        entry('F4', 'KSHarp_F4_mf1.wav'),
        entry('A4', 'KSHarp_A4_mf1.wav'),
        entry('C5', 'KSHarp_C5_mf1.wav'),
        entry('E5', 'KSHarp_E5_mf1.wav'),
        entry('G5', 'KSHarp_G5_mf1.wav'),
        entry('B5', 'KSHarp_B5_mf1.wav'),
        entry('D6', 'KSHarp_D6_mf1.wav'),
        entry('F6', 'KSHarp_F6_mf1.wav'),
        entry('A6', 'KSHarp_A6_mf1.wav'),
        entry('B6', 'KSHarp_B6_mf1.wav'),
        entry('D7', 'KSHarp_D7_p1.wav'),
        entry('F7', 'KSHarp_F7_p1.wav'),
      ],
    },
  },
  'tubular-bells': {
    folder: TUBULAR_BELLS_FOLDER,
    highpass: 100,
    takes: {
      medium: [
        entry('C4', 'TB_hit_C4_v2_1.wav'),
        entry('D4', 'TB_hit_D4_v2_1.wav'),
        entry('E4', 'TB_hit_E4_v2_1.wav'),
        entry('F4', 'TB_hit_F4_v2_2.wav'),
        entry('G4', 'TB_hit_G4_v2_1.wav'),
        entry('A4', 'TB_hit_A4_v2_1.wav'),
        entry('B4', 'TB_hit_B4_v2_1.wav'),
        entry('C5', 'TB_hit_C5_v2_1.wav'),
        entry('D5', 'TB_hit_D5_v2_2.wav'),
        entry('E5', 'TB_hit_E5_v2_1.wav'),
        entry('F5', 'TB_hit_F5_v2_2.wav'),
      ],
      hard: [
        entry('C4', 'TB_hit_C4_v4_1.wav'),
        entry('D4', 'TB_hit_D4_v4_2.wav'),
        entry('E4', 'TB_hit_E4_v4_1.wav'),
        entry('F4', 'TB_hit_F4_v4_1.wav'),
        entry('G4', 'TB_hit_G4_v4_1.wav'),
        entry('A4', 'TB_hit_A4_v4_1.wav'),
        entry('B4', 'TB_hit_B4_v4_1.wav'),
        entry('C5', 'TB_hit_C5_v4_1.wav'),
        entry('D5', 'TB_hit_D5_v4_1.wav'),
        entry('E5', 'TB_hit_E5_v4_2.wav'),
        entry('F5', 'TB_hit_F5_v4_1.wav'),
      ],
    },
  },
};

/** ffmpeg's volumedetect report for a file (it writes to stderr). */
function volumeReport(file) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  return result.stderr;
}

const [instrument, outArg] = process.argv.slice(2);
const spec = INSTRUMENTS[instrument];
if (!spec || !outArg) {
  console.error('usage: node tools/piano/fetch-vcsl.mjs <concert-harp|tubular-bells> <out-dir>');
  process.exit(1);
}

const out = resolve(outArg);
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(out, 'download-'));
const played = Object.fromEntries(Object.keys(spec.takes).map((take) => [take, []]));

try {
  for (const [take, entries] of Object.entries(spec.takes)) {
    const ordered = [...entries].sort((a, b) => parseNote(a.note) - parseNote(b.note));
    const parts = [];
    for (const { note, file } of ordered) {
      const source = join(work, file);
      const wav = join(work, `${take}-${parseNote(note)}.wav`);
      try {
        execFileSync('curl', ['-sfL', '--retry', '3', '-o', source, BASE + encodeURI(spec.folder + file)], { timeout: 300_000 });
      } catch {
        console.warn(`missing ${file}: left out of the take`);
      }
      if (!existsSync(source)) continue;
      // Mono, the lead-in trimmed up to the strike (20 dB under the file's own peak), cut to
      // NOTE_SECONDS with a short fade so the next note starts over the end of this one's ring.
      const peak = Number(/max_volume: (-?[\d.]+) dB/.exec(volumeReport(source))?.[1] ?? -20);
      const highpass = spec.highpass ? `highpass=f=${spec.highpass},` : '';
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', source, '-ac', '1', '-ar', '48000',
        '-af', `${highpass}silenceremove=start_periods=1:start_threshold=${peak - 20}dB:start_silence=0.01,apad,atrim=0:${NOTE_SECONDS},afade=t=out:st=${NOTE_SECONDS - 0.3}:d=0.3`,
        '-c:a', 'pcm_f32le', wav]);
      rmSync(source);
      parts.push(wav);
      played[take].push(note);
      process.stdout.write('.');
    }
    const list = join(work, `${take}.txt`);
    writeFileSync(list, parts.map((part) => `file '${part}'`).join('\n'));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list,
      '-c:a', 'pcm_s24le', join(out, `${take}.wav`)]);
    for (const part of parts) rmSync(part);
    console.log(` ${take}.wav (${played[take].length} notes)`);
  }
  writeFileSync(join(out, 'takes.json'), `${JSON.stringify(played, null, 2)}\n`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
