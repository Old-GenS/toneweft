// Downloads free piano recordings (University of Iowa Electronic Music Studios, Steinway model B,
// free to use "for any projects, without restrictions") for the notes in notes.ts, and joins them
// into one take per layer, the same shape as a home recording: one long WAV, notes low to high.
//
//   node tools/measure/fetch-standin.mjs <out-dir>
//
// Needs ffmpeg. Writes <out-dir>/soft.wav, medium.wav and hard.wav (mono, 48 kHz, 24-bit), and
// takes.json listing the notes each take holds (the set has no soft or medium A0), and deletes the
// downloads. Nothing here ships in the package.

import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { download, inWorkDir, joinTake, toNoteWav, writeTakes } from './fetch.ts';
import { LAYERS, NOTES, noteName } from './notes.ts';

const BASE = 'https://theremin.music.uiowa.edu/sound%20files/MIS/Piano_Other/piano/';
const DYNAMIC = { soft: 'pp', medium: 'mf', hard: 'ff' };
const NOTE_SECONDS = 7; // each note rings this long before the next is struck
if (!process.argv[2]) {
  console.error('usage: node tools/measure/fetch-standin.mjs <out-dir>');
  process.exit(1);
}

inWorkDir(process.argv[2], (work, out) => {
  const played = {};
  for (const layer of LAYERS) {
    played[layer.name] = [];
    const parts = [];
    for (const midi of NOTES) {
      const file = `Piano.${DYNAMIC[layer.name]}.${noteName(midi)}.aiff`;
      const aiff = join(work, file);
      if (download(BASE + file, aiff, 120_000)) {
        const wav = join(work, `${layer.name}-${midi}.wav`);
        toNoteWav(aiff, wav, NOTE_SECONDS);
        rmSync(aiff);
        parts.push(wav);
        played[layer.name].push(noteName(midi));
      }
      process.stdout.write('.');
    }
    joinTake(parts, join(out, `${layer.name}.wav`), work);
    console.log(` ${layer.name}.wav`);
  }
  writeTakes(out, played);
});
