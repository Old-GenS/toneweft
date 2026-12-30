// The sound effects that are measured from recordings, and the tool that writes them into their `.sfx` files:
//
//   npm run measure -- effects <folder for the downloads> [sound ...]
//
// Every recording is from Freesound and in the public domain (CC0), taken from the FSD50K dataset, whose clip
// numbers are Freesound's. The recordings never go in the repo: only the measured levels do. Dev-only.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { distance, effectLines, measureEffect, play, RATE } from './effect.ts';
import type { Effect } from './effect.ts';
import { download } from './fetch.ts';
import { readWav } from './wav.ts';

interface Source {
  /** The clip's number on Freesound, and who recorded it. */
  clip: number;
  by: string;
  what: string;
  /** The part of the recording, in seconds. */
  from: number;
  seconds: number;
  /** The level of its loudest 50 ms, in dB, so the sounds sit well beside each other. */
  loudness: number;
  /** Points for each band: more for a sound with several hits. */
  points: number;
  /** Pure tones to look for, in a sound that rings. */
  rings?: number;
  /** Seconds to fade in, for a sound cut out of a longer one. */
  fadeIn?: number;
  /** Plays only the tones, once for each hit, `pitch` times as high. */
  hits?: { at: number; pitch: number }[];
  /** For a bang: what a small recorder misses, and how such sounds are finished. */
  bang?: {
    /** dB added to the lowest bands, less towards 640 Hz. */
    bass: number;
    /** A falling low tone under each bang: how loud against the rest, its pitches, its length and its times. */
    thump: { level: number; from: number; to: number; seconds: number; at: number[] };
  };
}

const EVERYDAY = 'library/sounds/everyday.sfx';
const STARTER = 'starter.sfx';

const SOURCES: Record<string, Source> = {
  pistol: { clip: 148832, by: 'cedarstudios', what: 'a .45 pistol, at the gun', from: 0.31, seconds: 1.6, loudness: -15, points: 10,
    bang: { bass: 10, thump: { level: 0.8, from: 130, to: 48, seconds: 0.35, at: [0.002] } } },
  shotgun: { clip: 159706, by: 'AnthonyChan0', what: 'a Mossberg 500A in the woods', from: 0.27, seconds: 2.2, loudness: -14, points: 10,
    bang: { bass: 4, thump: { level: 0.7, from: 110, to: 38, seconds: 0.5, at: [0.002] } } },
  rifle: { clip: 432366, by: 'SuperPhat', what: 'an AR-15', from: 0.2, seconds: 1.5, loudness: -14.5, points: 10,
    bang: { bass: 0, thump: { level: 0.3, from: 120, to: 45, seconds: 0.35, at: [0.002] } } },
  'rifle-burst': { clip: 148831, by: 'cedarstudios', what: 'a .223 rifle, at the gun', from: 0.19, seconds: 1.6, loudness: -15.5, points: 20,
    bang: { bass: 11, thump: { level: 0.7, from: 130, to: 50, seconds: 0.2, at: [0.002, 0.25, 0.49, 0.72] } } },
  reload: { clip: 145209, by: 'lensflare8642', what: 'loading a shotgun', from: 1.2, seconds: 0.95, loudness: -27, points: 16 },
  sword: { clip: 326841, by: 'JohnBuhr', what: 'two swords', from: 0, seconds: 1.2, loudness: -25, points: 10, rings: 10 },
  swing: { clip: 395264, by: 'Pinball_Wiz', what: 'a sword through the air', from: 0, seconds: 0.6, loudness: -28, points: 10 },
  arrow: { clip: 394180, by: 'saturdaysoundguy', what: 'an arrow loosed past the microphone', from: 0.03, seconds: 0.6, loudness: -26, points: 12 },
  ding: { clip: 221515, by: 'AlaskaRobotics', what: 'a metal service bell', from: 0.26, seconds: 2.6, loudness: -24, points: 8, rings: 14 },
  doorbell: { clip: 203944, by: 'FrogPrince79', what: 'a doorbell chime', from: 0.07, seconds: 2.5, loudness: -22, points: 8, rings: 7, hits: [{ at: 0, pitch: 1 }, { at: 0.55, pitch: 0.794 }] },
  'church-bell': { clip: 378799, by: 'kgeshev', what: 'a church bell', from: 0.12, seconds: 4.2, loudness: -21, points: 8, rings: 16 },
  'school-bell': { clip: 270587, by: 'michorvath', what: 'a large metal bell', from: 0.87, seconds: 2.5, loudness: -25, points: 8, rings: 4, hits: Array.from({ length: 16 }, (_, i) => ({ at: i * 0.06, pitch: 1 })) },
  'cash-register': { clip: 387992, by: 'monotraum', what: 'a cash register', from: 1.95, seconds: 1.3, loudness: -26, points: 14, rings: 8 },
  knock: { clip: 349286, by: 'Adam_N', what: 'knocking on a front door', from: 0.05, seconds: 0.95, loudness: -23, points: 16 },
  'door-close': { clip: 352439, by: 'Kinoton', what: 'a wooden door', from: 2.9, seconds: 0.9, loudness: -22, points: 12 },
  footstep: { clip: 423710, by: 'Aurelon', what: 'steps indoors', from: 4.36, seconds: 0.35, loudness: -28, points: 10 },
  'footstep-gravel': { clip: 223154, by: 'Yoyodaman234', what: 'a step on gravel', from: 0.07, seconds: 0.5, loudness: -28, points: 12 },
  switch: { clip: 249931, by: 'hintringer', what: 'a light switch', from: 0.68, seconds: 0.2, loudness: -28, points: 9 },
  camera: { clip: 151792, by: 'JamesMontour', what: 'a 35 mm camera', from: 0.36, seconds: 0.6, loudness: -28, points: 14 },
  'tick-tock': { clip: 199066, by: 'rustica', what: 'a clock', from: 0.68, seconds: 0.95, loudness: -28, points: 14 },
  glass: { clip: 276938, by: 'gladkiy', what: 'a mirror breaking', from: 1.85, seconds: 1.5, loudness: -23, points: 14, rings: 10 },
  splash: { clip: 391949, by: 'ssierra1202', what: 'a coin dropped in water', from: 0.01, seconds: 0.5, loudness: -26, points: 12 },
  thunder: { clip: 394959, by: 'parabolix', what: 'thunder half a kilometre away', from: 0.5, seconds: 4.8, loudness: -21, points: 16 },
  wind: { clip: 344887, by: 'thearxx08', what: 'strong wind in a desert', from: 1, seconds: 4.8, loudness: -27, points: 16, fadeIn: 1 },
  explode: { clip: 239137, by: 'the US Army (qubodup)', what: 'an artillery gun', from: 4.9, seconds: 2.4, loudness: -14, points: 12,
    bang: { bass: 0, thump: { level: 0.5, from: 80, to: 30, seconds: 0.9, at: [0.002] } } },
};

const loudest = (sound: Float32Array): number => {
  let most = 1e-9;
  for (let i = 0; i + 2205 <= sound.length; i += 441) most = Math.max(most, sound.subarray(i, i + 2205).reduce((sum, x) => sum + x * x, 0) / 2205);
  return 10 * Math.log10(most);
};

/** The named part of a recording from its first loud sample, at half of full scale, faded out. */
function cut(file: string, { from, seconds, fadeIn = 0 }: Source): Float32Array {
  const { samples, sampleRate } = readWav(readFileSync(file));
  if (sampleRate !== RATE) throw new Error(`${file} is at ${sampleRate} Hz, not ${RATE}`);
  const start = Math.round(from * RATE);
  const length = Math.round(seconds * RATE);
  const peak = (sound: Float32Array): number => sound.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
  const part = samples.subarray(start, start + length);
  const strike = fadeIn > 0 ? 0 : Math.max(0, part.findIndex((x) => Math.abs(x) > peak(part) * 0.12) - 4);
  const sound = samples.slice(start + strike, start + strike + length);
  const level = 0.5 / peak(sound);
  const fade = Math.min(2200, Math.floor(sound.length / 6));
  return sound.map((x, i) => x * level * Math.min(1, (sound.length - i) / fade) * (fadeIn > 0 ? Math.min(1, i / (fadeIn * RATE)) : 1));
}

/** Replaces the layers of a sound in a `.sfx` text and keeps its `vary` and `limit`. */
export function replaceLayers(text: string, name: string, layers: string[]): string {
  const lines = text.split('\n');
  const start = lines.indexOf(`sfx ${name}`);
  if (start < 0) throw new Error(`no sound called ${name}`);
  let end = start + 1;
  while (end < lines.length && lines[end].startsWith('  ')) end += 1;
  const kept = lines.slice(start + 1, end).filter((line) => /^ {2}(vary|limit) /.test(line));
  return [...lines.slice(0, start + 1), ...layers, ...kept, ...lines.slice(end)].join('\n');
}

export function writeEffects(folder: string, only: string[]): void {
  mkdirSync(folder, { recursive: true });
  for (const name of only.length > 0 ? only : Object.keys(SOURCES)) {
    const source = SOURCES[name];
    if (!source) throw new Error(`no source for '${name}'; there are ${Object.keys(SOURCES).join(', ')}`);
    const file = join(folder, `${source.clip}.wav`);
    const at = (part: string): string => `https://huggingface.co/datasets/Fhrozen/FSD50k/resolve/main/clips/${part}/${source.clip}.wav`;
    if (!existsSync(file) && !download(at('dev'), file) && !download(at('eval'), file)) continue;
    const recording = cut(file, source);
    let effect: Effect = measureEffect(recording, source);
    const off = distance(recording, play(effect, recording.length));
    if (source.hits) {
      const { rings } = effect;
      effect = { bands: [], seconds: effect.seconds, rings: source.hits.flatMap(({ at: later, pitch }) =>
        rings.map((ring) => ({ ...ring, hertz: ring.hertz * pitch, at: later }))) };
    }
    let gain = source.loudness - loudest(play(effect, recording.length));
    if (source.bang) {
      const { bass, thump } = source.bang;
      const vol = Math.SQRT2 * thump.level * 10 ** (loudest(play(effect, recording.length)) / 20);
      effect = {
        ...effect,
        squash: source.loudness + 5.5,
        bands: effect.bands.map(({ hertz, points }) => {
          const more = bass * Math.min(1, Math.max(0, Math.log2(640 / hertz) / 2));
          return { hertz, points: points.map(([ms, level]) => [ms, level + more]) };
        }),
        rings: [...effect.rings, ...thump.at.map((time) => ({ hertz: thump.from, to: thump.to, dur: thump.seconds, vol, at: time }))],
      };
      // Pushed into the squash until it is as loud as asked, which is what makes a bang dense.
      let [low, high] = [-40, 40];
      for (let i = 0; i < 14; i += 1) {
        gain = (low + high) / 2;
        if (loudest(play(effect, Math.min(recording.length, RATE), gain)) < source.loudness) low = gain;
        else high = gain;
      }
    }
    const lines = effectLines(effect, gain);
    const target = resolve(import.meta.dirname, '../..', name === 'explode' ? STARTER : EVERYDAY);
    const credit = `  # Measured from ${source.what}: freesound.org/s/${source.clip} by ${source.by}, CC0`;
    writeFileSync(target, replaceLayers(readFileSync(target, 'utf8'), name, [credit, ...lines]));
    console.log(`${name.padEnd(16)} ${off.toFixed(1)} dB from its recording, ${effect.rings.length} tones, ${effect.bands.length} bands`);
  }
}
