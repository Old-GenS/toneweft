// Downloads the Salamander Grand Piano V3 (Yamaha C5, close-miked, by Alexander Holm, Creative
// Commons Attribution 3.0) from freepats.zenvoid.org, takes the notes in notes.ts from its soft,
// medium and hard layers, and joins each layer into one take, the same shape as a home recording:
// one long WAV, notes low to high.
//
//   node tools/measure/fetch-salamander.mjs <out-dir>
//
// The archive is about 742 MB and needs ffmpeg and tar. Writes <out-dir>/soft.wav, medium.wav and
// hard.wav (mono, 48 kHz, 24-bit) and takes.json listing the notes each take holds, then deletes the
// archive and the extracted samples. Nothing here ships in the package.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { inWorkDir, joinTake, toNoteWav, writeTakes } from './fetch.ts';
import { LAYERS, NOTES, noteName } from './notes.ts';

const URL = 'https://freepats.zenvoid.org/Piano/SalamanderGrandPiano/SalamanderGrandPiano-SFZ+FLAC-V3+20200602.tar.gz';
const ROOT = 'SalamanderGrandPiano-SFZ+FLAC-V3+20200602';
const LAYER_NUMBERS = { soft: 5, medium: 10, hard: 15 };
const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NOTE_SECONDS = 7; // each note rings this long before the next is struck

/** A member's note name: sharps, like the Salamander samples ("D#4v10.flac"). */
function sampleNote(midi) {
  return `${SHARPS[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

if (!process.argv[2]) {
  console.error('usage: node tools/measure/fetch-salamander.mjs <out-dir>');
  process.exit(1);
}

inWorkDir(process.argv[2], (work, out) => {
  const archive = join(work, 'salamander.tar.gz');
  console.log('downloading Salamander Grand Piano V3 (about 742 MB)…');
  execFileSync('curl', ['-sfL', '--retry', '3', '-o', archive, URL], { timeout: 1_800_000 });

  const members = new Set(execFileSync('tar', ['-tzf', archive], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n'));
  for (const layer of LAYERS) {
    const wanted = [];
    for (const midi of NOTES) {
      const member = `${ROOT}/samples/${sampleNote(midi)}v${LAYER_NUMBERS[layer.name]}.flac`;
      if (members.has(member)) wanted.push(member);
      else console.warn(`missing ${member}: left out of the take`);
    }
    if (wanted.length === 0) throw new Error(`no ${layer.name} samples in the archive`);
    execFileSync('tar', ['-xzf', archive, '-C', work, ...wanted]);
  }

  const played = {};
  for (const layer of LAYERS) {
    played[layer.name] = [];
    const parts = [];
    for (const midi of NOTES) {
      const flac = join(work, ROOT, 'samples', `${sampleNote(midi)}v${LAYER_NUMBERS[layer.name]}.flac`);
      if (!existsSync(flac)) continue;
      const wav = join(work, `${layer.name}-${midi}.wav`);
      toNoteWav(flac, wav, NOTE_SECONDS);
      parts.push(wav);
      played[layer.name].push(noteName(midi));
      process.stdout.write('.');
    }
    joinTake(parts, join(out, `${layer.name}.wav`), work);
    console.log(` ${layer.name}.wav (${played[layer.name].length} notes)`);
  }
  writeTakes(out, played);
});
