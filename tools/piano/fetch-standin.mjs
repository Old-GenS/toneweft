// Downloads stand-in piano recordings (University of Iowa Electronic Music Studios, Steinway model B,
// free to use "for any projects, without restrictions") for the notes in notes.mjs, and joins them
// into one take per layer, the same shape as a home recording: one long WAV, notes low to high.
//
//   node tools/piano/fetch-standin.mjs <out-dir>
//
// Needs ffmpeg. Writes <out-dir>/soft.wav, medium.wav and hard.wav (mono, 48 kHz, 24-bit), and
// takes.json listing the notes each take holds (the set has no soft or medium A0), and deletes the
// downloads. Nothing here ships in the package.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { LAYERS, NOTES, noteName } from './notes.ts';

const BASE = 'https://theremin.music.uiowa.edu/sound%20files/MIS/Piano_Other/piano/';
const DYNAMIC = { soft: 'pp', medium: 'mf', hard: 'ff' };
const NOTE_SECONDS = 7; // each note rings this long before the next is struck
/** ffmpeg's volumedetect report for a file (it writes to stderr). */
function volumeReport(file) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  return result.stderr;
}

const out = resolve(process.argv[2] ?? '');
if (!process.argv[2]) {
  console.error('usage: node tools/piano/fetch-standin.mjs <out-dir>');
  process.exit(1);
}
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(out, 'download-'));
const played = Object.fromEntries(LAYERS.map((layer) => [layer.name, []]));

try {
  for (const layer of LAYERS) {
    const parts = [];
    for (const midi of NOTES) {
      const file = `Piano.${DYNAMIC[layer.name]}.${noteName(midi)}.aiff`;
      const aiff = join(work, file);
      const wav = join(work, `${layer.name}-${midi}.wav`);
      try {
        execFileSync('curl', ['-sfL', '--retry', '3', '-o', aiff, BASE + file], { timeout: 120_000 });
      } catch {
        console.warn(`missing ${file}: left out of the take`);
      }
      if (existsSync(aiff)) {
        // Mono, the lead-in trimmed up to the strike (20 dB under the file's own peak, as the room
        // noise before a soft note is not far below it), cut to NOTE_SECONDS with a short fade so
        // the next note starts over the end of this one's ring, as when someone plays a list.
        const peak = Number(/max_volume: (-?[\d.]+) dB/.exec(volumeReport(aiff))?.[1] ?? -20);
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', aiff, '-ac', '1', '-ar', '48000',
          '-af', `silenceremove=start_periods=1:start_threshold=${peak - 20}dB:start_silence=0.01,apad,atrim=0:${NOTE_SECONDS},afade=t=out:st=${NOTE_SECONDS - 0.3}:d=0.3`,
          '-c:a', 'pcm_f32le', wav]);
        rmSync(aiff);
        parts.push(wav);
        played[layer.name].push(noteName(midi));
      }
      process.stdout.write('.');
    }
    const list = join(work, `${layer.name}.txt`);
    writeFileSync(list, parts.map((p) => `file '${p}'`).join('\n'));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list,
      '-c:a', 'pcm_s24le', join(out, `${layer.name}.wav`)]);
    for (const p of parts) rmSync(p);
    console.log(` ${layer.name}.wav`);
  }
  writeFileSync(join(out, 'takes.json'), `${JSON.stringify(played, null, 2)}\n`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
