// The measuring tools' splitting, windowing and model-building steps (tools/measure), on synthetic
// takes. The analysis of whole notes is covered in piano.test.ts.

import { describe, expect, it } from 'vitest';
import type { MeasuredAnchor } from '../src/audio/measured';
import { analyzeNote, beatDepth, noteLength, trackWindow } from '../tools/measure/analyze';
import { partialLevels } from '../tools/measure/match';
import { deriveModel, leaveOut, smoothDecays, thinAnchors } from '../tools/measure/model';
import { noteRange, parseNote } from '../tools/measure/notes';
import { splitByGroups, splitBySilence, splitGuided } from '../tools/measure/split';

const RATE = 48000;

/** A plucked tone: six harmonics decaying with time constant `tau`, `cents` off equal temperament. */
function pluck(midi: number, seconds: number, { cents = 0, tau = 0.4, level = 0.3 } = {}): Float32Array {
  const f = 440 * 2 ** ((midi - 69) / 12 + cents / 1200);
  return Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
    const t = i / RATE;
    let v = 0;
    for (let h = 1; h <= 6; h += 1) v += Math.sin(2 * Math.PI * f * h * t) / h;
    return level * v * Math.exp(-t / tau) * Math.min(1, i / 48);
  });
}

/** Lays `parts` end to end, each at its start time (seconds), over `seconds` of silence or noise. */
function lay(seconds: number, parts: [number, Float32Array][], noise = 0): Float32Array {
  const out = new Float32Array(Math.round(seconds * RATE));
  let seed = 11;
  if (noise) {
    for (let i = 0; i < out.length; i += 1) {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      out[i] = (seed / 4294967296 - 0.5) * noise;
    }
  }
  for (const [at, part] of parts) {
    const from = Math.round(at * RATE);
    for (let i = 0; i < part.length && from + i < out.length; i += 1) out[from + i] += part[i];
  }
  return out;
}

const startsAt = (segments: { start: number }[]): number[] => segments.map((s) => Math.round((s.start / RATE) * 10) / 10);

/**
 * A harmonic note like a sample-library file: faint hiss under the note, then cut at 4 s and padded
 * with exact digital silence to 7 s (which made the old noise floor zero). `blip` adds a late, quiet
 * tone at partial 29, so that partial's loudest frame is late, as with the clean guitar's soft Eb4.
 */
function decayingHarmonics({ blip = false } = {}): Float32Array {
  const f0 = 311.127;
  const samples = new Float32Array(7 * RATE);
  let seed = 7;
  for (let i = 0; i < 4 * RATE; i += 1) {
    const t = i / RATE;
    let v = 0;
    for (let n = 1; n <= 12; n += 1) v += (0.3 / n) * Math.sin(2 * Math.PI * n * f0 * t) * Math.exp(-t / 0.6);
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    v += (seed / 4294967296 - 0.5) * 3e-6;
    if (blip && t >= 2.8) v += 1e-4 * Math.sin(2 * Math.PI * 29 * f0 * t);
    samples[i] = v;
  }
  return samples;
}

describe('measured levels', () => {
  it('never stores a partial louder than the recording had it', () => {
    // The old tool extrapolated partial 29's late curve back to the strike and stored it as the
    // loudest partial (amp 1), which also crushed the real partials (partial 12 at 0.0002).
    const { anchor } = analyzeNote(decayingHarmonics({ blip: true }), RATE, 63, 40, 'string');
    const partial29 = anchor.partials[28];
    expect(partial29 === undefined || partial29.amp < 0.001).toBe(true);
    expect(anchor.partials[0].amp).toBe(1);
    expect(Math.abs(20 * Math.log10(anchor.partials[11].amp * 12))).toBeLessThan(3);
  });

  it("keeps the real partials' levels", () => {
    const { anchor } = analyzeNote(decayingHarmonics(), RATE, 63, 40, 'string');
    const ratio = (a: number, b: number) => 20 * Math.log10(anchor.partials[a].amp / anchor.partials[b].amp);
    expect(Math.abs(ratio(1, 0) - 20 * Math.log10(0.5))).toBeLessThan(3);
    expect(Math.abs(ratio(3, 0) - 20 * Math.log10(0.25))).toBeLessThan(3);
  });
});

describe('note names', () => {
  it('parses flats and sharps', () => {
    expect([parseNote('C4'), parseNote('Eb4'), parseNote('F#2'), parseNote('A0')]).toEqual([60, 63, 42, 21]);
    expect(() => parseNote('H2')).toThrow(/not a note name/);
  });

  it('expands a sample library range', () => {
    expect(noteRange('C4Eb4')).toEqual(['C4', 'Db4', 'D4', 'Eb4']);
    expect(noteRange('Bb5')).toEqual(['Bb5']);
  });
});

describe('splitting edited takes', () => {
  it('splits at exact digital silences, ignoring clicks', () => {
    const click = new Float32Array(Math.round(0.05 * RATE)).fill(0.2);
    const samples = lay(4.4, [[0.2, pluck(60, 0.8)], [1.5, click], [2, pluck(64, 0.8)], [3.2, pluck(67, 0.8)]]);
    expect(startsAt(splitBySilence(samples, RATE, 3)!)).toEqual([0.2, 2, 3.2]);
  });

  it('gives up when the silences do not fit the note count', () => {
    const samples = lay(3, [[0.2, pluck(60, 0.8)], [1.5, pluck(64, 0.8)]]);
    expect(splitBySilence(samples, RATE, 3)).toBeNull();
  });

  it('splits joined files at their recorded starts, past longer silences inside a file', () => {
    // File one: two notes with 3 s of silence between them, longer than the 1 s join.
    const samples = lay(9, [[0.1, pluck(60, 0.8)], [3.9, pluck(62, 0.8)], [5.8, pluck(64, 0.8)], [7.2, pluck(65, 0.8)]]);
    const starts = [0, Math.round(5.7 * RATE)];
    const segments = splitByGroups(samples, RATE, [60, 62, 64, 65], [2, 2], starts);
    expect(startsAt(segments)).toEqual([0.1, 3.9, 5.8, 7.2]);
    expect(segments.map((s) => s.index)).toEqual([0, 1, 2, 3]);
  });

  it('refuses groups without a start for each file', () => {
    expect(() => splitByGroups(new Float32Array(RATE), RATE, [60, 62], [1, 1], [0])).toThrow(/2 groups but 1 starts/);
  });
});

describe('splitting by pitch', () => {
  it('aligns a take tuned 50 cents flat, past an extra pluck at A440 pitch', () => {
    // The stray pluck is an E in tune with A440: read at A440 it matches the listed E better than
    // the real E (50 cents flat) does. Only reading the take at its own tuning finds the real one.
    const flat = { cents: -50 };
    const samples = lay(10.5, [
      [0.5, pluck(57, 1.8, flat)],
      [2.5, pluck(60, 1.8, flat)],
      [4.5, pluck(64, 1.8)],
      [6.5, pluck(64, 1.8, flat)],
      [8.5, pluck(67, 1.8, flat)],
    ], 0.0005);
    expect(startsAt(splitGuided(samples, RATE, [57, 60, 64, 67]))).toEqual([0.5, 2.5, 6.5, 8.5]);
  });
});

describe('short-note windows', () => {
  it('measures how long a note sounds', () => {
    // 40 dB is a factor of 100 in amplitude: ln(100) time constants.
    expect(noteLength(pluck(60, 2, { tau: 0.1 }), RATE)).toBeCloseTo(0.1 * Math.log(100), 1);
    expect(noteLength(pluck(60, 1, { tau: 5 }), RATE)).toBeGreaterThan(0.95);
  });

  it('tracks a short pluck with a shorter window and hop than a ringing note', () => {
    const ringing = trackWindow(pluck(48, 3, { tau: 1 }), RATE, 130.8, 8192);
    const short = trackWindow(pluck(48, 1, { tau: 0.05 }), RATE, 130.8, 8192);
    expect(ringing).toEqual({ size: 8192, hop: 8192 >> 3 });
    expect(short.size).toBeLessThan(ringing.size);
    expect(short.size).toBeGreaterThanOrEqual((3 * RATE) / 130.8);
    expect(short.hop).toBeLessThan(ringing.hop);
  });
});

describe('building a model from measured notes', () => {
  const anchor = (midi: number, velocity: number, decay1: number): MeasuredAnchor => ({
    midi,
    velocity,
    inharmonicity: 1e-4,
    cents: 0,
    beat: 0,
    hammer: { level: 0, hz: 1000, decay: 0.01 },
    partials: [{ amp: 1 + midi / 100, decay1, decay2: decay1 * 4, mix: 0.2 }],
  });

  it('keeps every step-th note and each velocity\'s range ends', () => {
    const anchors = [40, 41, 42, 43, 44, 45, 46].flatMap((midi) => [anchor(midi, 40, 1), anchor(midi, 80, 1)]).filter((a) => a.velocity === 80 || a.midi <= 44);
    const kept = thinAnchors(anchors, 3).map((a) => `${a.midi}@${a.velocity}`);
    expect(kept).toEqual(['40@40', '40@80', '42@40', '42@80', '44@40', '45@80', '46@80']);
  });

  it('smooths decays across neighbours of the same take, keeping levels', () => {
    const anchors = [anchor(60, 80, 1), anchor(61, 80, 9), anchor(62, 80, 2), anchor(61, 40, 5)];
    const smoothed = smoothDecays(anchors, 1);
    expect(smoothed[1].partials[0].decay1).toBe(2); // median of 1, 9, 2
    expect(smoothed[1].partials[0].amp).toBe(anchors[1].partials[0].amp);
    expect(smoothed[3].partials[0].decay1).toBe(5); // the soft take is its own neighbourhood
  });

  it('leaves out badly rebuilt notes and wrong notes, but not intonation with --in-tune', () => {
    const note = (match: number, cents = 0, warnings: string[] = []) => ({ match, cents, warnings });
    expect(leaveOut(note(4), false, 0)).toBe(false);
    expect(leaveOut(note(11), false, 0)).toBe(true);
    const offPitch = note(4, -120, ['sounds like B3']);
    expect(leaveOut(offPitch, false, 0)).toBe(true);
    expect(leaveOut(offPitch, true, 0)).toBe(false);
    expect(leaveOut(offPitch, true, 50)).toBe(true); // 170 cents from the take's tuning
  });
});

describe('names from before 0.4.0', () => {
  it('still plays the deprecated piano field and exports the old names', async () => {
    const { measuredPart } = await import('../src/audio/patches');
    const api = await import('../src/index');
    const part = { level: 1, model: api.MARIMBA_MODEL };
    expect(measuredPart({ piano: part })).toBe(part);
    expect(measuredPart({ measured: part, piano: { level: 0 } })).toBe(part);
    expect(api.MARIMBA_PIANO).toBe(api.MARIMBA_MODEL);
    expect(api.pianoSamples).toBe(api.measuredSamples);
  });
});

describe('fixes from the second review', () => {
  it('keeps a valid silence split when the guided split cannot find a quiet strike', () => {
    const tone = (seconds: number, amp: number) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
      const t = i / RATE;
      return amp * Math.sin(2 * Math.PI * 440 * t) * Math.exp(-t / 0.3) * Math.min(1, i / 48);
    });
    // The second note is 40 dB quieter: the strike finder misses it, the silences do not.
    const samples = lay(3.2, [[0.1, tone(0.8, 0.5)], [1.6, tone(0.8, 0.005)]]);
    expect(() => splitGuided(samples, RATE, [60, 64])).toThrow(/found 1 strikes/);
    expect(startsAt(splitByGroups(samples, RATE, [60, 64], [2], [0]))).toEqual([0.1, 1.6]);
  });

  it('centres early analysis windows on their moment', () => {
    // A 100 Hz tone gone within a few tenths of a second, read with a 0.34 s window: the 0.05 s row
    // must read the level around 0.05 s (about -12 dB), not a window shifted to start at 0 (-23 dB).
    const samples = Float32Array.from({ length: RATE * 2 }, (_, i) => Math.sin(2 * Math.PI * 100 * (i / RATE)) * Math.exp(-(i / RATE) / 0.05));
    const [row] = partialLevels(samples, RATE, 100, 0, [0.05], 1, undefined, 16384);
    expect(row[0]).toBeGreaterThan(-16);
  });

  it('has nothing to beat on one string', () => {
    expect([0, 0.1, 1].map((t) => beatDepth(440, 1, 1, t))).toEqual([1, 1, 1]);
  });

  it('rejects a range written high to low', () => {
    expect(() => noteRange('C4B3')).toThrow(/second note is below its first/);
  });
});

describe('deriving a model for an instrument that was not measured', () => {
  const base = {
    name: 'base',
    source: 'test',
    unison: false,
    anchors: [{
      midi: 60, velocity: 80, inharmonicity: 1e-4, cents: 0, beat: 0,
      hammer: { level: 0.2, hz: 2000, decay: 0.01 },
      partials: [1, 2, 3, 4].map(() => ({ amp: 1, decay1: 2, decay2: 8, mix: 0.2 })),
      ratios: [1, 2.7, 5.4, 8.9],
    }],
  };

  it('tilts brightness and decay by partial octave, and scales stiffness and knock', () => {
    const d = deriveModel(base, 'steel', 'derived', { tilt: 6, decay: 2, decayTilt: 6, stiffness: 3, hammer: 0.5 }).anchors[0];
    expect(d.partials.map((p) => Number(p.amp.toFixed(3)))).toEqual([1, 1.995, 2.989, 3.981].map((x) => Number(x.toFixed(3))));
    expect(d.partials[0].decay1).toBe(4); // partial 1: decay doubled, no tilt
    expect(d.partials[1].decay1).toBeCloseTo(4 * 10 ** (-6 / 60), 6); // one octave up: 6 dB of the 60 dB fall sooner
    expect(d.inharmonicity).toBeCloseTo(3e-4, 12);
    expect(d.hammer.level).toBeCloseTo(0.1, 12);
  });

  it('keeps fewer partials and replaces mode ratios, leaving the base model alone', () => {
    const d = deriveModel(base, 'celesta', 'derived', { partials: 2, ratios: [1, 3] });
    expect(d.anchors[0].partials).toHaveLength(2);
    expect(d.anchors[0].ratios).toEqual([1, 3]);
    expect(d.name).toBe('celesta');
    expect(base.anchors[0].partials).toHaveLength(4);
    expect(base.anchors[0].ratios).toEqual([1, 2.7, 5.4, 8.9]);
  });
});

describe('the measuring tools run in plain Node', () => {
  it('loads the synthesis module with no bundler (it must not import other src files)', async () => {
    const { execFileSync } = await import('node:child_process');
    const out = execFileSync(process.execPath, ['-e', "import('./src/audio/measured.ts').then((m) => console.log(typeof m.measuredSamples))"], { encoding: 'utf8' });
    expect(out.trim()).toBe('function');
  });

  it('keeps the synthesis module\'s noise the same as the shared one', async () => {
    const shared = (await import('../src/audio/noise')).seededNoise(29);
    const own = (await import('../src/audio/measured')).seededNoise(29);
    expect(Array.from({ length: 5 }, own)).toEqual(Array.from({ length: 5 }, shared));
  });
});
