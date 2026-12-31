// The sound effects that are measured from recordings, and the tool that writes them into their `.sfx` files:
//
//   npm run measure -- effects <folder for the downloads> [sound ...]
//
// Every recording is from Freesound and in the public domain (CC0), taken from the FSD50K dataset, whose clip
// numbers are Freesound's. The recordings never go in the repo: only the measured levels do. Dev-only.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { distance, effectLines, leadIn, levelAt, measureEffect, play, RATE } from './effect.ts';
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
  /** Short tones to look for, each at its own moment, in a sound of many small pieces. */
  shards?: number;
  /** Seconds to fade in, for a sound cut out of a longer one. */
  fadeIn?: number;
  /** Builds one event from several cuts of the recording: where each is from, when it plays, how high and how loud. */
  pieces?: { from: number; at: number; pitch: number; level: number; seconds?: number }[];
  /** Plays only the tones, once for each hit, `pitch` times as high. */
  hits?: { at: number; pitch: number }[];
  /** Rings the tones of another source over it, `level` times as loud, at these seconds and pitches. */
  bell?: { of: string; level: number; hits: { at: number; pitch: number }[] };
  /** For a gun or an explosion: finished the way such sounds are made for games. */
  bang?: Bang;
}

interface Bang {
  /** dB added around 100 to 600 Hz, which a small recorder misses. The lowest bands are left to the thump. */
  bass: number;
  /** A falling low tone under the bang: how loud against the rest, its pitches and its length. */
  thump: { level: number; from: number; to: number; seconds: number };
  /** Milliseconds until it has fallen by 6, 12, 20, 30, 42 and 55 dB: one smooth fall, with the place's echoes taken out. */
  fall: [number, number, number, number, number, number];
  /** dB over the sound's loudness that `squash` holds it under: 7 is dense, more is cleaner. */
  headroom?: number;
  /** When each shot of a burst starts, in milliseconds. */
  shots?: number[];
}

const BANKS = ['starter.sfx', 'library/sounds/everyday.sfx', 'library/sounds/scifi.sfx'];

const SOURCES: Record<string, Source> = {
  pistol: { clip: 148832, by: 'cedarstudios', what: 'a .45 pistol, at the gun', from: 0.31, seconds: 1.1, loudness: -15.5, points: 10,
    bang: { bass: 9, thump: { level: 0.9, from: 140, to: 50, seconds: 0.35 }, fall: [90, 150, 240, 380, 600, 1000] } },
  shotgun: { clip: 159706, by: 'AnthonyChan0', what: 'a Mossberg 500A in the woods', from: 0.27, seconds: 1.6, loudness: -14.5, points: 10,
    bang: { bass: 9, thump: { level: 1.5, from: 98, to: 32, seconds: 0.65 }, fall: [130, 230, 380, 620, 980, 1550] } },
  rifle: { clip: 432366, by: 'SuperPhat', what: 'an AR-15', from: 0.2, seconds: 1.3, loudness: -15, points: 10,
    bang: { bass: 0, thump: { level: 0.5, from: 130, to: 45, seconds: 0.35 }, fall: [100, 170, 270, 440, 720, 1200] } },
  'rifle-burst': { clip: 432366, by: 'SuperPhat', what: 'an AR-15', from: 0.2, seconds: 1.3, loudness: -15, points: 10,
    bang: { bass: 0, thump: { level: 0.5, from: 130, to: 45, seconds: 0.2 }, fall: [45, 75, 140, 330, 650, 1100], shots: [0, 95, 190] } },
  reload: { clip: 145209, by: 'lensflare8642', what: 'loading a shotgun', from: 1.2, seconds: 0.95, loudness: -27, points: 16 },
  sword: { clip: 326841, by: 'JohnBuhr', what: 'two swords', from: 0, seconds: 1.2, loudness: -25, points: 10, rings: 10 },
  swing: { clip: 395264, by: 'Pinball_Wiz', what: 'a sword through the air', from: 0, seconds: 0.6, loudness: -28, points: 10 },
  'heavy-swing': { clip: 380488, by: 'Pinball_Wiz', what: 'a sword swung hard, slowed down', from: 0, seconds: 0.45, loudness: -26, points: 12,
    pieces: [{ from: 3.42, at: 0, pitch: 0.7, level: 1 }] },
  'shield-hit': { clip: 164569, by: 'Adam_N', what: 'a blow on a door', from: 0.08, seconds: 0.19, loudness: -20, points: 12 },
  arrow: { clip: 394180, by: 'saturdaysoundguy', what: 'an arrow loosed past the microphone', from: 0.03, seconds: 0.6, loudness: -26, points: 12 },
  ding: { clip: 221515, by: 'AlaskaRobotics', what: 'a metal service bell', from: 0.26, seconds: 2.6, loudness: -24, points: 8, rings: 14 },
  doorbell: { clip: 203944, by: 'FrogPrince79', what: 'a doorbell chime', from: 0.07, seconds: 2.5, loudness: -22, points: 8, rings: 7, hits: [{ at: 0, pitch: 1 }, { at: 0.55, pitch: 0.794 }] },
  'church-bell': { clip: 378799, by: 'kgeshev', what: 'a church bell', from: 0.12, seconds: 4.2, loudness: -21, points: 8, rings: 16 },
  'school-bell': { clip: 270587, by: 'michorvath', what: 'a large metal bell', from: 0.87, seconds: 2.5, loudness: -25, points: 8, rings: 4, hits: Array.from({ length: 16 }, (_, i) => ({ at: i * 0.06, pitch: 1 })) },
  'cash-register': { clip: 387992, by: 'monotraum', what: 'a cash register', from: 1.95, seconds: 0.5, loudness: -25, points: 14,
    bell: { of: 'ding', level: 1.6, hits: [{ at: 0.13, pitch: 0.62 }, { at: 0.21, pitch: 0.78 }] } },
  knock: { clip: 349286, by: 'Adam_N', what: 'knocking on a front door', from: 0.05, seconds: 0.95, loudness: -23, points: 16 },
  'door-close': { clip: 352439, by: 'Kinoton', what: 'a wooden door', from: 2.9, seconds: 0.9, loudness: -22, points: 12 },
  footstep: { clip: 423710, by: 'Aurelon', what: 'steps indoors', from: 4.36, seconds: 0.35, loudness: -28, points: 10 },
  'footstep-gravel': { clip: 223154, by: 'Yoyodaman234', what: 'a step on gravel', from: 0.07, seconds: 0.5, loudness: -28, points: 12 },
  switch: { clip: 249931, by: 'hintringer', what: 'a light switch', from: 0.68, seconds: 0.2, loudness: -28, points: 9 },
  camera: { clip: 151792, by: 'JamesMontour', what: 'a 35 mm camera', from: 0.36, seconds: 0.6, loudness: -28, points: 14 },
  'tick-tock': { clip: 199066, by: 'rustica', what: 'a clock', from: 0.68, seconds: 0.95, loudness: -28, points: 14 },
  glass: { clip: 204777, by: 'ngruber', what: 'glass shattering', from: 0, seconds: 1.7, loudness: -21, points: 20, shards: 90,
    // The crash, then the last pieces, quieter.
    pieces: [{ from: 6.05, at: 0, pitch: 1, level: 1, seconds: 0.95 }, { from: 7.1, at: 0.42, pitch: 1.1, level: 0.3, seconds: 0.95 }, { from: 7.1, at: 0.85, pitch: 1.3, level: 0.1, seconds: 0.95 }] },
  splash: { clip: 148317, by: 'timgormly', what: 'a medium splash', from: 0, seconds: 0.95, loudness: -22, points: 26,
    // What goes in, and what is thrown up sooner after it than in the recording.
    pieces: [{ from: 0, at: 0, pitch: 0.85, level: 0.8, seconds: 0.3 }, { from: 0.58, at: 0.04, pitch: 0.85, level: 1, seconds: 0.7 }] },
  'fire-whoosh': { clip: 267887, by: 'wjl', what: 'a gas stove lighting, and other flames, slowed down', from: 0, seconds: 1.9, loudness: -21, points: 24,
    pieces: [{ from: 0, at: 0, pitch: 0.8, level: 1, seconds: 1.15 }, { from: 0, at: 0.05, pitch: 0.55, level: 0.6, seconds: 1.15 }] },
  'ice-crack': { clip: 342546, by: 'timbreknight', what: 'ice cracking', from: 4.05, seconds: 0.4, loudness: -23, points: 14 },
  'rock-crumble': { clip: 369981, by: 'northern87', what: 'a stone dropped on the ground, laid over itself', from: 0, seconds: 1.3, loudness: -22, points: 40,
    // A big piece breaks off, then smaller and smaller ones land, each a little quieter than the last.
    pieces: Array.from({ length: 24 }, (_, i) => ({
      from: [4.5, 0.4, 7][i % 3], at: 0.95 * (i / 23) ** 1.25, pitch: 0.6 + 0.03 * i + [0, 0.12, 0.05, 0.2][i % 4], level: 0.84 ** i * [1, 0.85, 1.1][i % 3],
    })) },
  thunder: { clip: 253953, by: 'Yoyodaman234', what: 'a close, loud lightning strike', from: 0.72, seconds: 4.8, loudness: -20, points: 40, fadeIn: 0.12 },
  wind: { clip: 344887, by: 'thearxx08', what: 'strong wind in a desert', from: 1, seconds: 4.8, loudness: -27, points: 16, fadeIn: 1 },
  explode: { clip: 239137, by: 'the US Army (qubodup)', what: 'an artillery gun', from: 4.9, seconds: 2.6, loudness: -14, points: 12,
    bang: { bass: 0, thump: { level: 0.7, from: 85, to: 28, seconds: 1.1 }, fall: [200, 380, 680, 1100, 1600, 1980] } },
  'rail-gun': { clip: 162260, by: 'qubodup', what: 'a US government railgun test', from: 2.85, seconds: 1.8, loudness: -17, points: 12,
    bang: { bass: 0, thump: { level: 0.9, from: 110, to: 30, seconds: 0.8 }, headroom: 11, fall: [90, 180, 330, 600, 1050, 1600] } },
  airlock: { clip: 341200, by: 'Yoyodaman234', what: 'a train door closing with a hiss', from: 1, seconds: 1.22, loudness: -28, points: 10, fadeIn: 0.22 },
};

const loudest = (sound: Float32Array): number => {
  let most = 1e-9;
  for (let i = 0; i + 2205 <= sound.length; i += 441) most = Math.max(most, sound.subarray(i, i + 2205).reduce((sum, x) => sum + x * x, 0) / 2205);
  return 10 * Math.log10(most);
};

/** Lays cuts of a recording, each up to 0.45 s (or its own length) from its first loud sample, over each other at equal loudness. */
function assemble(samples: Float32Array, pieces: NonNullable<Source['pieces']>, seconds: number): Float32Array {
  const out = new Float32Array(Math.round(seconds * RATE));
  for (const { from, at, pitch, level, seconds: long = 0.45 } of pieces) {
    const part = samples.subarray(Math.round(from * RATE), Math.round((from + long) * RATE));
    const peak = part.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
    const first = part.findIndex((x) => Math.abs(x) > peak * 0.12);
    const start = Math.round(at * RATE);
    for (let i = 0; start + i < out.length && first + i * pitch < part.length; i += 1) {
      const fade = Math.min(1, (part.length - first - i * pitch) / 4410);
      out[start + i] += (part[Math.floor(first + i * pitch)] / peak) * level * fade;
    }
  }
  return out;
}

/** The named part of a recording from its first loud sample, or a ringing one's strike, at half of full scale, faded out. */
function cut(file: string, { from, seconds, fadeIn = 0, rings = 0, hits, pieces }: Source): Float32Array {
  const recording = readWav(readFileSync(file));
  if (recording.sampleRate !== RATE) throw new Error(`${file} is at ${recording.sampleRate} Hz, not ${RATE}`);
  const samples = pieces ? assemble(recording.samples, pieces, seconds) : recording.samples;
  const start = Math.round(from * RATE);
  const length = Math.round(seconds * RATE);
  const peak = (sound: Float32Array): number => sound.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
  const part = samples.subarray(start, start + length);
  const strike = fadeIn > 0 ? 0 : Math.max(0, part.findIndex((x) => Math.abs(x) > peak(part) * 0.12) - 4);
  const first = start + strike;
  // A sound that plays only its tones has no noise to line up with them.
  const lead = rings > 0 && !hits ? leadIn(samples.slice(first, first + length), rings) : 0;
  const sound = samples.slice(first + lead, first + lead + length);
  // A cut into a sound that has already begun would click, so it rises over 2 ms.
  if (lead > 0) for (let i = 0; i < 88; i += 1) sound[i] *= i / 88;
  const level = 0.5 / peak(sound);
  const fade = Math.min(2200, Math.floor(sound.length / 6));
  return sound.map((x, i) => x * level * Math.min(1, (sound.length - i) / fade) * (fadeIn > 0 ? Math.min(1, i / (fadeIn * RATE)) : 1));
}

/**
 * Replaces the measured layers of a sound in a `.sfx` text. Keeps its `vary` and `limit`, and any layers written
 * by hand above its `# Measured from` line.
 */
export function replaceLayers(text: string, name: string, layers: string[]): string {
  const lines = text.split('\n');
  const start = lines.indexOf(`sfx ${name}`);
  if (start < 0) throw new Error(`no sound called ${name}`);
  let end = start + 1;
  while (end < lines.length && lines[end].startsWith('  ')) end += 1;
  const block = lines.slice(start + 1, end);
  const byHand = block.slice(0, Math.max(0, block.findIndex((line) => line.startsWith('  # Measured from'))));
  const kept = block.filter((line) => /^ {2}(vary|limit) /.test(line));
  return [...lines.slice(0, start + 1), ...byHand, ...layers, ...kept, ...lines.slice(end)].join('\n');
}

const FALL = [6, 12, 20, 30, 42, 55];
/** The moments a bang's bands are given, in milliseconds: close together where it changes fast. */
const MOMENTS = [0, 4, 10, 20, 40, 70, 110, 170, 260, 400, 620, 950, 1450, 2200];

/** Averages 20 ms at a time, in dB, against the loudest of the first 100 ms. */
function fallOf(sound: Float32Array): number[] {
  const size = RATE / 50;
  const levels = Array.from({ length: Math.floor(sound.length / size) }, (_, k) =>
    10 * Math.log10(sound.subarray(k * size, (k + 1) * size).reduce((sum, x) => sum + x * x, 0) / size + 1e-12));
  const top = Math.max(...levels.slice(0, 5));
  return levels.map((level) => level - top);
}

/**
 * Makes a measured gun or explosion sound the way they are made for games: weight underneath, a dense bang and one
 * smooth fall. A recording keeps its place's echoes, and squashing brings those up with the bang.
 */
function finishBang(measured: Effect, { bass, thump, fall, headroom = 7, shots = [0] }: Bang, loudness: number): [Effect, number] {
  const end = fall[5];
  const wanted = (ms: number): number => {
    const next = fall.findIndex((at) => at >= ms);
    if (next < 0) return -FALL[5];
    const [from, low] = next === 0 ? [15, 0] : [fall[next - 1], FALL[next - 1]];
    return ms <= from ? -low : -(low + ((FALL[next] - low) * (ms - from)) / (fall[next] - from));
  };
  const moments = [...MOMENTS.filter((ms) => ms < end), end];
  const single = measured.bands.map(({ hertz, points }) => {
    const levels = moments.map((ms) => levelAt(points, ms));
    const top = levels.indexOf(Math.max(...levels.slice(0, 6)));
    // After its peak a band only falls: no echo comes back.
    for (let i = top + 1; i < levels.length; i += 1) levels[i] = Math.min(levels[i], levels[i - 1]);
    const more = hertz < 100 ? -6 : bass * Math.min(1, Math.max(0, Math.log2(640 / hertz)));
    return { hertz, levels: levels.map((level) => level + more) };
  });
  const base = loudest(play(measured, RATE / 2));
  const seconds = (end + shots[shots.length - 1]) / 1000;
  const correction = moments.map(() => 0);
  const build = (): Effect => ({
    seconds,
    squash: loudness + headroom,
    bands: single.map(({ hertz, levels }) => {
      const shot = moments.map((ms, i): [number, number] => [ms, levels[i] + correction[i]]);
      if (shots.length === 1) return { hertz, points: shot };
      // The shots of a burst are one line: each moment is as loud as all the shots still sounding.
      const times = [...new Set(shots.flatMap((at, k) => moments.map((ms) => ms + at).filter((ms) => k === shots.length - 1 || ms < shots[k + 1] - 1)
        .concat(k > 0 ? [at - 1] : [])))].sort((a, b) => a - b);
      return { hertz, points: times.map((ms): [number, number] => [ms, 10 * Math.log10(shots.reduce((sum, at) =>
        (ms < at ? sum : sum + 10 ** (levelAt(shot, ms - at) / 10)), 1e-12))]) };
    }),
    rings: shots.map((at) => ({ hertz: thump.from, to: thump.to, dur: thump.seconds, vol: Math.SQRT2 * thump.level * 10 ** (base / 20), at: 0.002 + at / 1000 })),
  });
  let gain = 0;
  // The squash changes the fall, so the fall is corrected on the finished sound, one shot at a time.
  for (let round = 0; round < 8; round += 1) {
    const effect = build();
    let [low, high] = [-40, 40];
    for (let i = 0; i < 12; i += 1) {
      gain = (low + high) / 2;
      if (loudest(play(effect, RATE / 2, gain)) < loudness) low = gain;
      else high = gain;
    }
    if (round === 7) return [effect, gain];
    const alone = { ...effect, bands: single.map(({ hertz, levels }) => ({ hertz, points: moments.map((ms, i): [number, number] => [ms, levels[i] + correction[i]]) })), rings: effect.rings.slice(0, 1) };
    const got = fallOf(play(alone, Math.round((end / 1000) * RATE), gain));
    moments.forEach((ms, i) => {
      const k = Math.min(got.length - 1, Math.floor(ms / 20));
      if (ms >= 40) correction[i] += 0.7 * (wanted(ms) - (got[k] + got[Math.min(got.length - 1, k + 1)]) / 2);
    });
  }
  throw new Error('unreachable');
}

/** The part of a recording a source names, downloaded unless it is there; null when it can't be. */
function record(folder: string, source: Source): Float32Array | null {
  const file = join(folder, `${source.clip}.wav`);
  const at = (part: string): string => `https://huggingface.co/datasets/Fhrozen/FSD50k/resolve/main/clips/${part}/${source.clip}.wav`;
  if (!existsSync(file) && !download(at('dev'), file) && !download(at('eval'), file)) return null;
  return cut(file, source);
}

export function writeEffects(folder: string, only: string[]): void {
  mkdirSync(folder, { recursive: true });
  for (const name of only.length > 0 ? only : Object.keys(SOURCES)) {
    const source = SOURCES[name];
    if (!source) throw new Error(`no source for '${name}'; there are ${Object.keys(SOURCES).join(', ')}`);
    const recording = record(folder, source);
    if (!recording) continue;
    let effect: Effect = measureEffect(recording, source);
    const off = distance(recording, play(effect, recording.length));
    if (source.hits) {
      const { rings } = effect;
      effect = { bands: [], seconds: effect.seconds, rings: source.hits.flatMap(({ at: later, pitch }) =>
        rings.map((ring) => ({ ...ring, hertz: ring.hertz * pitch, at: later }))) };
    }
    if (source.bell) {
      const { of, level, hits } = source.bell;
      const struck = record(folder, SOURCES[of]);
      if (!struck) continue;
      const rings = measureEffect(struck, SOURCES[of]).rings.filter(({ hertz }) => hertz < 14000);
      const louder = (level * 10 ** (loudest(play(effect, recording.length)) / 20)) / 10 ** (loudest(play({ bands: [], rings, seconds: 1 }, RATE)) / 20);
      effect = { ...effect, rings: hits.flatMap(({ at, pitch }) =>
        rings.map((ring) => ({ ...ring, hertz: ring.hertz * pitch, vol: Math.min(1, ring.vol * louder), dur: Math.min(1.4, ring.dur), at }))) };
    }
    let gain = source.loudness - loudest(play(effect, recording.length));
    if (source.bang) [effect, gain] = finishBang(effect, source.bang, source.loudness);
    const lines = effectLines(effect, gain);
    const target = BANKS.map((bank) => resolve(import.meta.dirname, '../..', bank))
      .find((bank) => readFileSync(bank, 'utf8').includes(`\nsfx ${name}\n`));
    if (!target) throw new Error(`write 'sfx ${name}' in one of ${BANKS.join(', ')} first, with its limit line`);
    const credit = ({ what, clip, by }: Source): string => `  # Measured from ${what}: freesound.org/s/${clip} by ${by}, CC0`;
    const credits = [source, ...(source.bell ? [SOURCES[source.bell.of]] : [])].map(credit);
    writeFileSync(target, replaceLayers(readFileSync(target, 'utf8'), name, [...credits, ...lines]));
    console.log(`${name.padEnd(16)} ${off.toFixed(1)} dB from its recording, ${effect.rings.length} tones, ${effect.bands.length} bands`);
  }
}
