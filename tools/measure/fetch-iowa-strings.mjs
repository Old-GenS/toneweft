// Downloads free plucked-string recordings (University of Iowa Electronic Music Studios, anechoic
// chamber, free to use "for any projects, without restrictions") and joins them into one take per
// dynamic: one long WAV per take, notes low to high, no note repeated.
//
//   node tools/measure/fetch-iowa-strings.mjs <pizzicato|double-bass> <out-dir>
//
// pizzicato is cello pizzicato for the low notes and violin pizzicato from D4 up; double-bass is
// double bass pizzicato. Needs ffmpeg. Writes <out-dir>/soft.wav, medium.wav and hard.wav (mono,
// 48 kHz, 24-bit) and takes.json listing the notes each take holds, and deletes the downloads.
// Nothing here ships in the package.

import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { download, highpass, inWorkDir, joinTake, toWav, writeTakes } from './fetch.ts';
import { noteRange } from './notes.ts';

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

const [instrument, outArg] = process.argv.slice(2);
const spec = INSTRUMENTS[instrument];
if (!spec || !outArg) {
  console.error('usage: node tools/measure/fetch-iowa-strings.mjs <pizzicato|double-bass> <out-dir>');
  process.exit(1);
}

inWorkDir(outArg, (work, out) => {
  const played = {};
  // Notes per joined file, and the sample where each file starts, so the analysis can split each
  // file on its own without guessing the joins.
  const groups = {};
  const starts = {};
  for (const take of Object.keys(DYNAMIC)) {
    played[take] = [];
    groups[take] = [];
    const parts = [];
    for (const name of spec.takes[take]) {
      const file = `${name}.aiff`;
      const range = name.split('.').pop();
      const aiff = join(work, file);
      if (!download(BASE + FOLDER[name.split('.')[0]] + '/' + file, aiff)) continue;
      // The low end cleared twice. No trimming: the analysis finds the strikes.
      const wav = join(work, `${name}.wav`);
      toWav(aiff, wav, highpass(spec.highpass));
      rmSync(aiff);
      parts.push(wav);
      played[take].push(...noteRange(range));
      groups[take].push(noteRange(range).length);
      process.stdout.write('.');
    }
    starts[take] = joinTake(parts, join(out, `${take}.wav`), work, 1);
    console.log(` ${take}.wav`);
  }
  writeTakes(out, { ...played, groups, starts });
});
