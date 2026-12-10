// Downloads free mallet recordings (University of Iowa Electronic Music Studios, free to use "for
// any projects, without restrictions") for one instrument and joins them into one take per
// dynamic: one long WAV per take, notes low to high within each range.
//
//   node tools/measure/fetch-iowa-mallets.mjs <instrument> <out-dir>
//
// Instruments: marimba, vibraphone, xylophone, glockenspiel. Needs ffmpeg. Writes
// <out-dir>/soft.wav, medium.wav and hard.wav (mono, 48 kHz, 24-bit), and takes.json listing the
// notes each take holds, and deletes the downloads. Nothing here ships in the package.

import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { download, highpass, inWorkDir, joinTake, toWav, writeTakes } from './fetch.ts';
import { noteRange } from './notes.ts';

const BASE = 'https://theremin.music.uiowa.edu/sound%20files/MIS/Percussion/';
const DYNAMIC = { soft: 'pp', medium: 'mf', hard: 'ff' };

const INSTRUMENTS = {
  marimba: { folder: 'Marimba', prefix: 'Marimba.yarn', ranges: ['C2B2', 'C3B3', 'C4B4', 'C5B5', 'C6B6', 'C7'], highpass: 40 },
  vibraphone: { folder: 'Vibraphone', prefix: 'Vibraphone.sustain', ranges: ['C3B3', 'C4B4', 'C5B5', 'C6F6'], highpass: 80 },
  xylophone: { folder: 'Xylophone', prefix: 'xylophone.hardrubber', ranges: ['F4B4', 'C5B5', 'C6B6', 'C7B7', 'C8'], highpass: 200 },
  glockenspiel: { folder: 'Bells', prefix: 'bells.plastic', ranges: ['C5B5', 'C6B6', 'C7B7', 'C8E8'], highpass: 300 },
};

const [instrument, outArg] = process.argv.slice(2);
const spec = INSTRUMENTS[instrument];
if (!spec || !outArg) {
  console.error('usage: node tools/measure/fetch-iowa-mallets.mjs <marimba|vibraphone|xylophone|glockenspiel> <out-dir>');
  process.exit(1);
}

inWorkDir(outArg, (work, out) => {
  const played = {};
  for (const [take, dynamic] of Object.entries(DYNAMIC)) {
    played[take] = [];
    const parts = [];
    for (const range of spec.ranges) {
      const file = `${spec.prefix}.${dynamic}.${range}.aif`;
      const aiff = join(work, file);
      if (!download(BASE + spec.folder + '/' + file, aiff)) continue;
      // The low end cleared twice so the measured fundamentals sit above the room rumble. No
      // trimming: the analysis finds the strikes.
      const wav = join(work, `${take}-${range}.wav`);
      toWav(aiff, wav, highpass(spec.highpass));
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
