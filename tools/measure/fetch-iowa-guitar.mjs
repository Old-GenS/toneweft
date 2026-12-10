// Downloads free nylon-string guitar recordings (University of Iowa Electronic Music Studios,
// Raimundo 118 classical guitar, anechoic chamber, free to use "for any projects, without
// restrictions") and joins them into one take per dynamic: one long WAV per take, one string per
// octave so no note repeats, notes low to high within each string.
//
//   node tools/measure/fetch-iowa-guitar.mjs <out-dir>
//
// Needs ffmpeg. Writes <out-dir>/soft.wav, medium.wav and hard.wav (mono, 48 kHz, 24-bit), and
// takes.json listing the notes each take holds, and deletes the downloads. Nothing here ships in
// the package.

import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { download, highpass, inWorkDir, joinTake, toWav, writeTakes } from './fetch.ts';
import { noteRange } from './notes.ts';

const BASE = 'https://theremin.music.uiowa.edu/sound%20files/MIS/Piano_Other/guitar/';
const DYNAMIC = { soft: 'pp', medium: 'mf', hard: 'ff' };
// Each entry is <string>.<range>; the last string's range stops at Bb5 on the hard take, which is
// the top note that take recorded.
const TAKES = {
  soft: ['sulE.E2B2', 'sulA.C3B3', 'sulG.C4B4', 'sul_E.C5B5'],
  medium: ['sulE.E2B2', 'sulA.C3B3', 'sulG.C4B4', 'sul_E.C5B5'],
  hard: ['sulE.E2B2', 'sulA.C3B3', 'sulG.C4B4', 'sul_E.C5Bb5'],
};

const [outArg] = process.argv.slice(2);
if (!outArg) {
  console.error('usage: node tools/measure/fetch-iowa-guitar.mjs <out-dir>');
  process.exit(1);
}

inWorkDir(outArg, (work, out) => {
  const played = {};
  for (const [take, dynamic] of Object.entries(DYNAMIC)) {
    played[take] = [];
    const parts = [];
    for (const entry of TAKES[take]) {
      const [string, range] = entry.split('.');
      const file = `Guitar.${dynamic}.${string}.${range}.mono.aif`;
      const aiff = join(work, file);
      if (!download(BASE + file, aiff)) continue;
      // The low end cleared twice. No trimming: the analysis finds the strikes.
      const wav = join(work, `${take}-${string}-${range}.wav`);
      toWav(aiff, wav, highpass(50));
      rmSync(aiff);
      parts.push(wav);
      played[take].push(...noteRange(range));
      process.stdout.write('.');
    }
    joinTake(parts, join(out, `${take}.wav`), work, 1);
    console.log(` ${take}.wav`);
  }
  writeTakes(out, played);
});
