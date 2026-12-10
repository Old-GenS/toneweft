// Downloads the Versilian Community Sample Library (VCSL) takes of the concert harp and tubular
// bells, for the piano tools to measure into models. VCSL is CC0 (public domain); nothing here
// ships in the package.
//
//   node tools/measure/fetch-vcsl.mjs <concert-harp|tubular-bells> <out-dir>
//
// One file per note. Each is converted to mono 48 kHz float, its lead-in trimmed at 20 dB under
// the file's own peak, and cut to 7 s with a 0.3 s fade; the files are joined per take in note
// order into <out-dir>/<take>.wav (24-bit), with takes.json listing the notes each take holds.
// The download- temp directory is always removed. A missing file is skipped with a warning.
// Needs ffmpeg and curl.

import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { download, inWorkDir, joinTake, toNoteWav, writeTakes } from './fetch.ts';
import { parseNote } from './notes.ts';

const BASE = 'https://raw.githubusercontent.com/sgossner/VCSL/master/';
const NOTE_SECONDS = 7;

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

const [instrument, outArg] = process.argv.slice(2);
const spec = INSTRUMENTS[instrument];
if (!spec || !outArg) {
  console.error('usage: node tools/measure/fetch-vcsl.mjs <concert-harp|tubular-bells> <out-dir>');
  process.exit(1);
}

inWorkDir(outArg, (work, out) => {
  const played = {};
  for (const [take, entries] of Object.entries(spec.takes)) {
    played[take] = [];
    const ordered = [...entries].sort((a, b) => parseNote(a.note) - parseNote(b.note));
    const parts = [];
    for (const { note, file } of ordered) {
      const source = join(work, file);
      if (!download(BASE + encodeURI(spec.folder + file), source)) continue;
      const wav = join(work, `${take}-${parseNote(note)}.wav`);
      toNoteWav(source, wav, NOTE_SECONDS, spec.highpass ? `highpass=f=${spec.highpass}` : undefined);
      rmSync(source);
      parts.push(wav);
      played[take].push(note);
      process.stdout.write('.');
    }
    joinTake(parts, join(out, `${take}.wav`), work);
    console.log(` ${take}.wav (${played[take].length} notes)`);
  }
  writeTakes(out, played);
});
