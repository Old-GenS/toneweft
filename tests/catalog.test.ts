import { describe, expect, it } from 'vitest';
import { AUDITION_PHRASES, auditionSongText, defaultStyle, instrumentCatalog } from '../src/audio/catalog';
import { INSTRUMENTS } from '../src/audio/instruments';
import { isMeasured, patchOctave } from '../src/audio/patches';
import { parseSong } from '../src/music/song';
import { drumForMidi, DRUMS, STYLES } from '../src/music/roles';
import { chordTones, parseChordSymbol } from '../src/music/chords';
import { midiName, NOTE_NAMES } from '../src/music/pitch';

describe('instrument catalogue', () => {
  const catalog = instrumentCatalog();

  it('gives every instrument a song to hear it with, in every style', () => {
    for (const entry of catalog) {
      for (const style of STYLES) expect(parseSong(auditionSongText(entry, style)).ok, `${entry.id} in ${style}`).toBe(true);
    }
  });

  it('picks a style that gives the instrument a role', () => {
    const harp = catalog.find((entry) => entry.id === 'concert-harp');
    expect(harp && defaultStyle(harp)).toBe('orchestral');
  });

  it('lists every bank instrument once and says how each is made', () => {
    expect(catalog.map((entry) => entry.id).sort()).toEqual(Object.keys(INSTRUMENTS).sort());
    for (const entry of catalog) {
      expect(entry.techniques.length, entry.id).toBeGreaterThan(0);
      expect(entry.techniques.includes('measured'), entry.id).toBe(isMeasured(INSTRUMENTS[entry.id]));
    }
  });

  it('has a phrase for each family that parses', () => {
    for (const { id, family } of catalog) {
      const { role, bars } = AUDITION_PHRASES[family];
      const parsed = parseSong([
        'title: T', 'composer: T', 'year: 2026', 'source: original', 'category: originals', 'style: studio',
        'key: C major', 'tempo: 100', 'time: 4/4', '', `track a role=${role} inst=bank:${id}`, bars,
      ].join('\n'));
      expect(parsed.ok ? [] : parsed.errors, id).toEqual([]);
    }
  });
});

it('patchOctave reads the string, the measured model or the loudest oscillator', () => {
  const synth = INSTRUMENTS['saw-lead'];
  if (synth.kind !== 'synth') throw new Error('expected a synth');
  const osc = synth.oscs[0];
  const bare = { ...synth, string: undefined, measured: undefined, piano: undefined };
  expect(patchOctave({ ...bare, oscs: [{ ...osc, octave: 1, level: 0.2 }, { ...osc, octave: -1, level: 0.6 }] })).toBe(-1);
  expect(patchOctave({ ...bare, measured: { level: 1, octave: 2 } })).toBe(2);
  expect(patchOctave({ ...bare, oscs: [] })).toBe(0);
  expect(patchOctave(INSTRUMENTS['studio-kit'])).toBe(0);
});

it('drumForMidi maps every drum back to its own name', () => {
  for (const [name, midi] of Object.entries(DRUMS)) expect(drumForMidi(midi)).toBe(name);
  expect(drumForMidi(35)).toBe('k');
  expect(drumForMidi(78)).toBeNull();
});

it('parseChordSymbol gives the root, intervals and bass that chordTones is built from', () => {
  expect(parseChordSymbol('Am7')).toEqual({ root: 9, intervals: [0, 3, 7, 10], bass: 9 });
  expect(parseChordSymbol('C/E')).toEqual({ root: 0, intervals: [0, 4, 7], bass: 4 });
  expect(parseChordSymbol('N.C.')).toBeNull();
  expect(chordTones('C/E')).toEqual([0, 4, 7]);
});

it('midiName spells in sharps, flats or the usual mix', () => {
  expect([midiName(61), midiName(61, NOTE_NAMES.flats), midiName(70, NOTE_NAMES.mixed)]).toEqual(['C#4', 'Db4', 'Bb4']);
});
