import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PIANO,
  OUTER_STRING_LEVEL,
  packPianoModel,
  pianoAnchorAt,
  pianoSamples,
  pianoStrings,
  pianoVelocityStep,
  stringShare,
  unpackPianoModel,
} from '../src/audio/piano';
import type { PianoModel } from '../src/audio/piano';
import { GLOCKENSPIEL_PIANO } from '../src/audio/piano-models/glockenspiel';
import { MARIMBA_PIANO } from '../src/audio/piano-models/marimba';
import { VIBRAPHONE_PIANO } from '../src/audio/piano-models/vibraphone';
import { XYLOPHONE_PIANO } from '../src/audio/piano-models/xylophone';
import { CLASSICAL_GUITAR_PIANO } from '../src/audio/piano-models/classical-guitar';
import { CONCERT_HARP_PIANO } from '../src/audio/piano-models/concert-harp';
import { TUBULAR_BELLS_PIANO } from '../src/audio/piano-models/tubular-bells';
import { SALAMANDER_PIANO } from '../src/audio/piano-models/salamander';
import { PIZZICATO_PIANO } from '../src/audio/piano-models/pizzicato';
import { DOUBLE_BASS_PIANO } from '../src/audio/piano-models/double-bass';
import { encodeWav } from '../src/audio/wav';
import { analyzeNote, beatDepth, fitDecay } from '../tools/piano/analyze';
import { peakIn, spectrum } from '../tools/piano/dsp';
import { matchError } from '../tools/piano/match';
import { NOTES, noteName } from '../tools/piano/notes';
import { splitGuided, splitTake } from '../tools/piano/split';
import { readWav } from '../tools/piano/wav';

const RATE = 48000;

describe('piano synthesis', () => {
  it('renders deterministically, peak-normalised, for the note list', () => {
    const a = pianoSamples(RATE, 60, 80, DEFAULT_PIANO, 1);
    const b = pianoSamples(RATE, 60, 80, DEFAULT_PIANO, 1);
    expect(a.length).toBe(RATE);
    expect(a).toEqual(b);
    const peak = a.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
    expect(peak).toBeCloseTo(1, 5);
  });

  it('rings longer in the bass than in the treble', () => {
    expect(pianoSamples(RATE, 33, 80, DEFAULT_PIANO).length).toBeGreaterThan(pianoSamples(RATE, 96, 80, DEFAULT_PIANO).length);
  });

  it('is brighter when struck harder', () => {
    const soft = pianoAnchorAt(DEFAULT_PIANO, 60, 40);
    const hard = pianoAnchorAt(DEFAULT_PIANO, 60, 115);
    const share = (amps: number[]): number => amps.slice(5).reduce((s, v) => s + v, 0) / amps.reduce((s, v) => s + v, 0);
    expect(share(hard.partials.map((p) => p.amp))).toBeGreaterThan(share(soft.partials.map((p) => p.amp)));
  });

  it('blends anchors between notes and velocities', () => {
    const lo = pianoAnchorAt(DEFAULT_PIANO, 60, 80);
    const hi = pianoAnchorAt(DEFAULT_PIANO, 63, 80);
    const mid = pianoAnchorAt(DEFAULT_PIANO, 61.5, 80);
    expect(mid.beat).toBeCloseTo((lo.beat + hi.beat) / 2, 6);
    expect(mid.inharmonicity).toBeGreaterThan(lo.inharmonicity);
    expect(mid.inharmonicity).toBeLessThan(hi.inharmonicity);
    // Outside the measured range, the nearest anchor holds.
    expect(pianoAnchorAt(DEFAULT_PIANO, 10, 1).partials).toEqual(pianoAnchorAt(DEFAULT_PIANO, 21, 40).partials);
  });

  it('shares buffers across nearby velocities', () => {
    expect(pianoVelocityStep(70)).toBe(pianoVelocityStep(75));
    expect(pianoVelocityStep(20)).not.toBe(pianoVelocityStep(110));
    expect(pianoVelocityStep(0)).toBeGreaterThan(0);
    expect(pianoVelocityStep(500)).toBeLessThanOrEqual(127);
  });

  it('strings notes like a grand: one, then two, then three strings', () => {
    expect([pianoStrings(21), pianoStrings(40), pianoStrings(60)]).toEqual([1, 2, 3]);
  });

  it('packs and unpacks a model to three significant figures', () => {
    const unpacked = unpackPianoModel(packPianoModel(DEFAULT_PIANO));
    expect(unpacked.anchors.length).toBe(DEFAULT_PIANO.anchors.length);
    const a = DEFAULT_PIANO.anchors[40];
    const b = unpacked.anchors[40];
    expect(b.partials.length).toBe(a.partials.length);
    expect(b.partials[2].decay1).toBeCloseTo(a.partials[2].decay1, 1);
    expect(b.hammer.level).toBeCloseTo(a.hammer.level, 3);
  });
});

describe('piano measured ratios and single-body models', () => {
  it('renders the shipped models unchanged', () => {
    const cases = [
      { model: DEFAULT_PIANO, midi: 30, sum: 8973.460608, s1000: 0.21935667, s30000: -0.00568887 },
      { model: DEFAULT_PIANO, midi: 60, sum: 8702.590347, s1000: 0.68514013, s30000: 0.10862201 },
      { model: DEFAULT_PIANO, midi: 90, sum: 3155.339789, s1000: 0.22422853, s30000: 0.00077887 },
      { model: SALAMANDER_PIANO, midi: 30, sum: 11409.760524, s1000: -0.05314182, s30000: 0.12096024 },
      { model: SALAMANDER_PIANO, midi: 60, sum: 6685.864769, s1000: 0.86247915, s30000: 0.10056053 },
      { model: SALAMANDER_PIANO, midi: 90, sum: 4320.066853, s1000: 0.31945512, s30000: -0.02609030 },
    ];
    for (const { model, midi, sum, s1000, s30000 } of cases) {
      const samples = pianoSamples(44100, midi, 80, model, 1);
      expect(samples.reduce((total, v) => total + Math.abs(v), 0), `${model.name} ${midi}`).toBeCloseTo(sum, 3);
      expect(samples[1000], `${model.name} ${midi}`).toBeCloseTo(s1000, 6);
      expect(samples[30000], `${model.name} ${midi}`).toBeCloseTo(s30000, 6);
    }
  });

  it('plays a single-body model at measured ratios', () => {
    const base = pianoAnchorAt(DEFAULT_PIANO, 60, 80);
    const anchor = { ...base, ratios: [1, 3.93, 9.2, 15.4], partials: base.partials.slice(0, 4), beat: 1.5 };
    const model: PianoModel = { name: 'bar', source: 'test', unison: false, anchors: [anchor] };
    const samples = pianoSamples(RATE, 60, 80, model, 2);
    const size = 16384;
    const mags = spectrum(samples, Math.round(0.05 * RATE), size);
    const binHz = RATE / size;
    const f0 = 440 * 2 ** ((60 - 69) / 12) * 2 ** (anchor.cents / 1200);
    for (const ratio of [3.93, 9.2]) {
      const hz = f0 * ratio;
      const peak = peakIn(mags, (hz * 0.995) / binHz, (hz * 1.005) / binHz);
      expect(Math.abs(peak.bin * binHz - hz) / hz).toBeLessThan(0.005);
    }
  });

  it('plays each mallet model at its measured ratios', () => {
    for (const model of [MARIMBA_PIANO, VIBRAPHONE_PIANO, XYLOPHONE_PIANO, GLOCKENSPIEL_PIANO]) {
      expect(model.unison).toBe(false);
      for (const anchor of model.anchors) {
        expect(anchor.ratios, `${model.name} ${anchor.midi}`).toBeDefined();
        expect(anchor.ratios!.length, `${model.name} ${anchor.midi}`).toBe(anchor.partials.length);
      }
      const midi = model.anchors[Math.floor(model.anchors.length / 2)].midi;
      const samples = pianoSamples(44100, midi, 80, model, 1);
      expect(samples.length, model.name).toBe(44100);
      const peak = samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
      expect(Math.abs(peak - 1), model.name).toBeLessThan(1e-6);
    }
  });

  it('plays the classical guitar model on one string', () => {
    expect(CLASSICAL_GUITAR_PIANO.unison).toBe(false);
    for (const anchor of CLASSICAL_GUITAR_PIANO.anchors) expect(anchor.ratios).toBeUndefined();
    const samples = pianoSamples(44100, 52, 80, CLASSICAL_GUITAR_PIANO, 1);
    expect(samples.length).toBe(44100);
    const peak = samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
    expect(Math.abs(peak - 1)).toBeLessThan(1e-6);
  });

  it('plays the harp and tubular bell models', () => {
    expect(CONCERT_HARP_PIANO.unison).toBe(false);
    for (const anchor of CONCERT_HARP_PIANO.anchors) expect(anchor.ratios).toBeUndefined();
    expect(TUBULAR_BELLS_PIANO.unison).toBe(false);
    for (const anchor of TUBULAR_BELLS_PIANO.anchors) {
      expect(anchor.ratios).toBeDefined();
      expect(anchor.ratios!.length).toBe(anchor.partials.length);
    }
    for (const model of [CONCERT_HARP_PIANO, TUBULAR_BELLS_PIANO]) {
      const samples = pianoSamples(44100, 60, 80, model, 1);
      expect(samples.length, model.name).toBe(44100);
      const peak = samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
      expect(Math.abs(peak - 1), model.name).toBeLessThan(1e-6);
    }
  });

  it('keeps every third note in the thinned models', () => {
    for (const model of [MARIMBA_PIANO, VIBRAPHONE_PIANO, XYLOPHONE_PIANO, GLOCKENSPIEL_PIANO, CLASSICAL_GUITAR_PIANO]) {
      const byVelocity = new Map<number, typeof model.anchors>();
      for (const anchor of model.anchors) byVelocity.set(anchor.velocity, [...(byVelocity.get(anchor.velocity) ?? []), anchor]);
      for (const [velocity, anchors] of byVelocity) {
        const low = Math.min(...anchors.map((a) => a.midi));
        const high = Math.max(...anchors.map((a) => a.midi));
        for (const anchor of anchors) {
          if (anchor.midi === low || anchor.midi === high) continue;
          expect(anchor.midi % 3, `${model.name} ${velocity} ${anchor.midi}`).toBe(0);
        }
      }
    }
  });

  it('plays the measured plucked strings in tune on one string', () => {
    for (const [model, midi] of [[PIZZICATO_PIANO, 60], [DOUBLE_BASS_PIANO, 40]] as const) {
      expect(model.unison).toBe(false);
      for (const anchor of model.anchors) {
        expect(anchor.ratios, model.name).toBeUndefined();
        // Measured with --in-tune: every note at equal temperament.
        expect(anchor.cents, `${model.name} ${anchor.midi}`).toBe(0);
      }
      const samples = pianoSamples(44100, midi, 80, model, 1);
      expect(samples.length).toBe(44100);
      expect(Math.abs(samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0) - 1)).toBeLessThan(1e-6);
    }
  });

  it('plays the Salamander piano', () => {
    expect(SALAMANDER_PIANO.unison).not.toBe(false);
    const samples = pianoSamples(44100, 60, 80, SALAMANDER_PIANO, 1);
    expect(samples.length).toBe(44100);
    const peak = samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
    expect(Math.abs(peak - 1)).toBeLessThan(1e-6);
  });

  it('recovers a modal note', () => {
    const base = pianoAnchorAt(DEFAULT_PIANO, 60, 80);
    const anchor = { ...base, ratios: [1, 3.93, 9.2, 15.4], partials: base.partials.slice(0, 4), beat: 1.5 };
    const model: PianoModel = { name: 'bar', source: 'test', unison: false, anchors: [anchor] };
    const samples = pianoSamples(RATE, 60, 80, model, 3);
    const { anchor: measured, report } = analyzeNote(samples, RATE, 60, 80, 'modal');
    measured.ratios!.slice(0, 4).forEach((ratio, i) => expect(Math.abs(ratio - anchor.ratios[i]) / anchor.ratios[i]).toBeLessThan(0.01));
    expect(report.warnings).toEqual([]);
    const f0 = 440 * 2 ** ((60 - 69) / 12) * 2 ** (measured.cents / 1200);
    const rebuilt = pianoSamples(RATE, 60, 80, { name: 'r', source: 'test', unison: false, anchors: [measured] }, 3);
    expect(matchError(samples, rebuilt, RATE, f0, 0, anchor.ratios).mean).toBeLessThan(2);
  });

  it('measures a struck tube against its written note', () => {
    const base = pianoAnchorAt(DEFAULT_PIANO, 60, 80);
    const anchor = { ...base, cents: 0, beat: 0, ratios: [2, 2.96, 4.09, 5.36], partials: base.partials.slice(0, 4) };
    const model: PianoModel = { name: 'tube', source: 'test', unison: false, anchors: [anchor] };
    const samples = pianoSamples(RATE, 60, 80, model, 3);
    const { anchor: measured, report } = analyzeNote(samples, RATE, 60, 80, 'modal');
    expect(measured.cents).toBe(0);
    expect(report.warnings).toEqual([]);
    const ratios = anchor.ratios;
    for (const ratio of ratios) {
      expect(measured.ratios!.some((found) => Math.abs(found - ratio) / ratio < 0.01), `${ratio}`).toBe(true);
    }
  });

  it('packs ratios and unison', () => {
    const base = pianoAnchorAt(DEFAULT_PIANO, 60, 80);
    const ratios = [1, 3.93271, 9.20444, 15.4009];
    const model: PianoModel = { name: 'bar', source: 'test', unison: false, anchors: [{ ...base, ratios, partials: base.partials.slice(0, 4) }] };
    const unpacked = unpackPianoModel(packPianoModel(model));
    expect(unpacked.unison).toBe(false);
    expect(unpacked.anchors[0].ratios).toEqual(ratios.map((r) => Number(r.toPrecision(4))));
  });
});

describe('piano analysis', () => {
  it('recovers a rendered note closely enough to rebuild it', () => {
    for (const midi of [36, 60, 84]) {
      const truth = pianoAnchorAt(DEFAULT_PIANO, midi, 80);
      const samples = pianoSamples(RATE, midi, 80, DEFAULT_PIANO, 5);
      const { anchor, report } = analyzeNote(samples, RATE, midi, 80);
      expect(report.warnings).toEqual([]);
      expect(Math.abs(anchor.cents - truth.cents)).toBeLessThan(0.5);
      expect(anchor.inharmonicity / truth.inharmonicity).toBeGreaterThan(0.97);
      expect(anchor.inharmonicity / truth.inharmonicity).toBeLessThan(1.03);
      expect(Math.abs(anchor.beat - truth.beat)).toBeLessThan(0.1);
      const model: PianoModel = { name: 'rebuilt', source: 'test', anchors: [anchor] };
      const rebuilt = pianoSamples(RATE, midi, 80, model, 5);
      const f0 = 440 * 2 ** ((midi - 69) / 12) * 2 ** (anchor.cents / 1200);
      expect(matchError(samples, rebuilt, RATE, f0, anchor.inharmonicity).mean, noteName(midi)).toBeLessThan(1.5);
    }
  });

  it('fits a two-stage decay, early stage first', () => {
    const times = Array.from({ length: 200 }, (_, i) => i * 0.03);
    // 0.9 of the level falls 60 dB in 1 s, 0.1 of it in 8 s.
    const db = times.map((t) => 20 * Math.log10(0.9 * 10 ** (-3 * t) + 0.1 * 10 ** ((-3 * t) / 8)));
    const fit = fitDecay(times, db)!;
    expect(fit.decay1).toBeGreaterThan(0.8);
    expect(fit.decay1).toBeLessThan(1.3);
    expect(fit.decay2).toBeGreaterThan(7);
    expect(fit.decay2).toBeLessThan(9);
    expect(fit.mix).toBeGreaterThan(0.07);
    expect(fit.mix).toBeLessThan(0.14);
  });

  it('analyses a single string without beating', () => {
    const anchor = pianoAnchorAt(DEFAULT_PIANO, 52, 80);
    const model: PianoModel = { name: 's', source: 'test', unison: false, anchors: [anchor] };
    const samples = pianoSamples(RATE, 52, 80, model, 3);
    const { anchor: measured, report } = analyzeNote(samples, RATE, 52, 80, 'string');
    expect(measured.beat).toBe(0);
    expect(report.warnings).toEqual([]);
    expect(measured.inharmonicity / anchor.inharmonicity).toBeGreaterThan(0.97);
    expect(measured.inharmonicity / anchor.inharmonicity).toBeLessThan(1.03);
  });

  it('models in-phase unison strings drifting apart, shallowly', () => {
    expect(beatDepth(440, 1, 3, 0)).toBeCloseTo(1, 6);
    // Two strings 1 cent apart at 440 Hz are furthest apart after half a beat period; the quiet
    // second string only takes the level down to (1 − 0.15) / 1.15.
    const beatHz = 440 * (2 ** (1 / 1200) - 1);
    expect(beatDepth(440, 1, 2, 0.5 / beatHz)).toBeCloseTo((1 - OUTER_STRING_LEVEL) / (1 + OUTER_STRING_LEVEL), 3);
    expect(stringShare(3, 0) + stringShare(3, 1) + stringShare(3, 2)).toBeCloseTo(1, 9);
  });

  it('flags a note that is not the one the list expects', () => {
    const samples = pianoSamples(RATE, 64, 80, DEFAULT_PIANO, 3);
    const { report } = analyzeNote(samples, RATE, 60, 80);
    expect(report.warnings.join(' ')).toMatch(/sounds like E4, not C4/);
  });
});

describe('piano takes', () => {
  /** A take: notes struck 2 s apart, each over the previous one's ring, with room noise. */
  function take(notes: number[], velocity = 80): Float32Array {
    const out = new Float32Array(Math.round((notes.length * 2 + 1) * RATE));
    let seed = 7;
    for (let i = 0; i < out.length; i += 1) {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      out[i] = (seed / 4294967296 - 0.5) * 0.0005;
    }
    notes.forEach((midi, i) => {
      const note = pianoSamples(RATE, midi, velocity, DEFAULT_PIANO, 3);
      const at = Math.round((0.5 + i * 2) * RATE);
      for (let j = 0; j < note.length && at + j < out.length; j += 1) out[at + j] += note[j] * 0.3;
    });
    return out;
  }

  it('splits a take into its notes, even over the previous ring', () => {
    const notes = [48, 51, 54, 57, 60];
    const segments = splitTake(take(notes), RATE, notes.length);
    expect(segments.map((s) => Math.round((s.start / RATE) * 10) / 10)).toEqual([0.5, 2.5, 4.5, 6.5, 8.5]);
  });

  it('splits a take by pitch past a stray bump', () => {
    const notes = [60, 63, 66, 69, 72, 75];
    const samples = take(notes);
    const bump = Math.round(3.4 * RATE);
    for (let i = 0; i < Math.round(0.02 * RATE); i += 1) samples[bump + i] += i % 2 ? 0.3 : -0.3;
    const segments = splitGuided(samples, RATE, notes);
    expect(segments.map((s) => Math.round((s.start / RATE) * 10) / 10)).toEqual([0.5, 2.5, 4.5, 6.5, 8.5, 10.5]);
  });

  it('splits soft takes too', () => {
    const notes = [72, 75, 78];
    expect(splitTake(take(notes, 30), RATE, 3)).toHaveLength(3);
  });

  it('says so when a take is short of notes', () => {
    expect(() => splitTake(take([60, 63]), RATE, 3)).toThrow(/found 2 strikes, expected 3/);
  });

  it('has thirty notes, A0 to C8, every third semitone', () => {
    expect(NOTES).toHaveLength(30);
    expect([noteName(NOTES[0]), noteName(NOTES[13]), noteName(NOTES[29])]).toEqual(['A0', 'C4', 'C8']);
  });

  it('reads back a WAV file', () => {
    const samples = Float32Array.from({ length: 480 }, (_, i) => Math.sin(i / 10) * 0.5);
    const audio = readWav(new Uint8Array(encodeWav([samples, samples], RATE)));
    expect(audio.sampleRate).toBe(RATE);
    expect(audio.samples.length).toBe(480);
    expect(audio.samples[100]).toBeCloseTo(samples[100], 3);
  });
});
