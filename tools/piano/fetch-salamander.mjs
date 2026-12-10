// Downloads the Salamander Grand Piano V3 (Yamaha C5, close-miked, by Alexander Holm, Creative
// Commons Attribution 3.0) from freepats.zenvoid.org, takes the notes in notes.ts from its soft,
// medium and hard layers, and joins each layer into one take, the same shape as a home recording:
// one long WAV, notes low to high.
//
//   node tools/piano/fetch-salamander.mjs <out-dir>
//
// The archive is about 742 MB and needs ffmpeg and tar. Writes <out-dir>/soft.wav, medium.wav and
// hard.wav (mono, 48 kHz, 24-bit) and takes.json listing the notes each take holds, then deletes the
// archive and the extracted samples. Nothing here ships in the package.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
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

/** ffmpeg's volumedetect report for a file (it writes to stderr). */
function volumeReport(file) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  return result.stderr;
}

const out = resolve(process.argv[2] ?? '');
if (!process.argv[2]) {
  console.error('usage: node tools/piano/fetch-salamander.mjs <out-dir>');
  process.exit(1);
}
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(out, 'download-'));
const played = Object.fromEntries(LAYERS.map((layer) => [layer.name, []]));

try {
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

  for (const layer of LAYERS) {
    const parts = [];
    for (const midi of NOTES) {
      const name = sampleNote(midi);
      const flac = join(work, ROOT, 'samples', `${name}v${LAYER_NUMBERS[layer.name]}.flac`);
      const wav = join(work, `${layer.name}-${midi}.wav`);
      if (!existsSync(flac)) continue;
      // Mono, the lead-in trimmed up to the strike (20 dB under the file's own peak, as the room
      // noise before a soft note is not far below it), cut to NOTE_SECONDS with a short fade so
      // the next note starts over the end of this one's ring, as when someone plays a list.
      const peak = Number(/max_volume: (-?[\d.]+) dB/.exec(volumeReport(flac))?.[1] ?? -20);
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', flac, '-ac', '1', '-ar', '48000',
        '-af', `silenceremove=start_periods=1:start_threshold=${peak - 20}dB:start_silence=0.01,apad,atrim=0:${NOTE_SECONDS},afade=t=out:st=${NOTE_SECONDS - 0.3}:d=0.3`,
        '-c:a', 'pcm_f32le', wav]);
      parts.push(wav);
      played[layer.name].push(noteName(midi));
      process.stdout.write('.');
    }
    const list = join(work, `${layer.name}.txt`);
    writeFileSync(list, parts.map((p) => `file '${p}'`).join('\n'));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list,
      '-c:a', 'pcm_s24le', join(out, `${layer.name}.wav`)]);
    for (const p of parts) rmSync(p);
    console.log(` ${layer.name}.wav (${played[layer.name].length} notes)`);
  }
  writeFileSync(join(out, 'takes.json'), `${JSON.stringify(played, null, 2)}\n`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
