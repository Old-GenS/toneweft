import { describe, expect, it } from 'vitest';
import fixture from './fixtures/features.song?raw';
import { parseSong } from '../src/music/song';
import type { Song } from '../src/music/song';

const HEADER = [
  'title: T',
  'composer: original',
  'year: 2026',
  'source: original',
  'category: originals',
  'style: chiptune',
  'key: C major',
  'tempo: 120',
  'time: 4/4',
].join('\n');

function parseFixture(): Song {
  const result = parseSong(fixture);
  if (!result.ok) throw new Error(`fixture failed to parse: ${result.errors.join('; ')}`);
  return result.song;
}

function errorsFor(body: string): string[] {
  const result = parseSong(`${HEADER}\n${body}`);
  if (result.ok) return [];
  return result.errors;
}

describe('the format fixture', () => {
  it('parses', () => {
    expect(parseSong(fixture).ok).toBe(true);
  });

  it('reads the header', () => {
    const song = parseFixture();
    expect(song.meta.title).toBe('Fixture');
    expect(song.meta.style).toBe('synthwave');
    expect(song.meta.source).toBe('original');
    expect(song.meta.tempo).toBe(120);
    expect(song.meta.time).toEqual([4, 4]);
    expect(song.meta.pickupTicks).toBe(960);
  });

  it('builds the bars', () => {
    const song = parseFixture();
    expect(song.bars).toEqual([
      { number: 0, startTick: 0, ticks: 960, time: [4, 4], tempo: 120 },
      { number: 1, startTick: 960, ticks: 3840, time: [4, 4], tempo: 120 },
      { number: 2, startTick: 4800, ticks: 3840, time: [4, 4], tempo: 100 },
      { number: 3, startTick: 8640, ticks: 3840, time: [4, 4], tempo: 120 },
      { number: 4, startTick: 12480, ticks: 2880, time: [3, 4], tempo: 140 },
    ]);
    expect(song.totalTicks).toBe(15360);
  });

  it('reads the lead track', () => {
    const song = parseFixture();
    const mel = song.tracks[0];
    expect(mel.id).toBe('mel');
    expect(mel.role).toBe('lead');
    expect(mel.inst).toBe('saw-lead');
    expect(mel.vol).toBe(0.7);
    expect(mel.pan).toBe(-0.25);
    expect(mel.notes.length).toBe(11);
    expect(mel.notes[0]).toEqual({
      tick: 0,
      ticks: 960,
      pitches: [67],
      velocity: 100,
      staccato: false,
    });
    expect(mel.notes[4].pitches).toEqual([84]);
    expect(mel.notes[4].tick).toBe(3840);
    expect(mel.notes[5]).toEqual({
      tick: 4800,
      ticks: 2880,
      pitches: [60, 64, 67],
      velocity: 100,
      staccato: false,
    });
    expect(mel.notes[6]).toEqual({
      tick: 8640,
      ticks: 480,
      pitches: [74],
      velocity: 70,
      staccato: false,
    });
    expect(mel.notes[8]).toEqual({
      tick: 9600,
      ticks: 960,
      pitches: [76],
      velocity: 70,
      staccato: true,
    });
    expect(mel.notes[9]).toEqual({
      tick: 10560,
      ticks: 2880,
      pitches: [77],
      velocity: 70,
      staccato: false,
    });
    expect(mel.notes[10]).toEqual({
      tick: 13440,
      ticks: 1920,
      pitches: [79],
      velocity: 120,
      staccato: false,
    });
  });

  it('reads the bass track', () => {
    const song = parseFixture();
    const bass = song.tracks[1];
    expect(bass.id).toBe('bass');
    expect(bass.inst).toBeNull();
    expect(bass.vol).toBe(0.8);
    expect(bass.pan).toBe(0);
    expect(bass.notes).toEqual([
      { tick: 960, ticks: 3840, pitches: [36], velocity: 100, staccato: false },
      { tick: 10560, ticks: 2880, pitches: [43], velocity: 100, staccato: false },
    ]);
  });

  it('defaults every track to the base layer', () => {
    const song = parseFixture();
    expect(song.tracks.map((track) => track.layer)).toEqual(['base', 'base', 'base']);
  });

  it('reads a layer option', () => {
    const result = parseSong(`${HEADER}\ntrack boss role=lead layer=boss\n| C4/1 |`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.song.tracks[0].layer).toBe('boss');
  });

  it('names the line for an invalid layer', () => {
    for (const value of ['Boss', '']) {
      const errors = errorsFor(`track boss role=lead layer=${value}\n| C4/1 |`);
      expect(errors).toContain(`line 10: invalid layer '${value}'`);
    }
  });

  it('reads the drum track', () => {
    const song = parseFixture();
    const beat = song.tracks[2];
    expect(beat.notes.length).toBe(28);
    expect(beat.notes[0].tick).toBe(0);
    expect(beat.notes[0].pitches).toEqual([42]);
    expect(beat.notes[1].tick).toBe(960);
    expect(beat.notes[1].pitches).toEqual([36, 42]);
    expect(beat.notes[1].ticks).toBe(480);
    expect(beat.notes[17].tick).toBe(8640);
    expect(beat.notes[17].pitches).toEqual([36, 42]);
    const last = beat.notes[beat.notes.length - 1];
    expect(last.tick).toBe(14400);
    expect(last.ticks).toBe(960);
    expect(last.pitches).toEqual([36, 49]);
  });

  it('reads the cowbell as GM 56', () => {
    const result = parseSong(`${HEADER}\ntrack d role=drums\n| cb/4 cb cb cb |`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.song.tracks[0].notes.map((note) => note.pitches)).toEqual([[56], [56], [56], [56]]);
  });
});

describe('the checker', () => {
  it('reports a bar that is too long', () => {
    const errors = errorsFor('track a role=lead\n| C4/4 C4 C4 C4 C4 |');
    expect(errors).toContain(
      'line 11: track a bar 1 is 4800 ticks, expected 3840 (960 over): C4/4 960, C4 960, C4 960, C4 960, C4 960',
    );
  });

  it('explains a whole-bar shortcut that shares its bar', () => {
    const errors = errorsFor('track a role=lead\nR*1\nR*1');
    expect(errors.some((e) => e.includes("unrecognised token 'R*1': a whole-bar shortcut must be the only thing in its bar"))).toBe(true);
  });

  it('lists each token and its ticks in a short bar', () => {
    const errors = errorsFor('track a role=drums\n| k/4 s/8 s h |');
    expect(errors).toContain(
      'line 11: track a bar 1 is 2400 ticks, expected 3840 (1440 short): k/4 960, s/8 480, s 480, h 480',
    );
  });

  it('collects several bar errors', () => {
    const errors = errorsFor('track a role=lead\n| C4/2 | C4/1 C4/4 |');
    expect(errors.length).toBeGreaterThanOrEqual(2);
  });

  it('takes any note the instruments play, in any part, and rejects one they do not', () => {
    expect(errorsFor('track b role=bass\n| C6/1 |')).toEqual([]);
    expect(errorsFor('track a role=lead\n| A0/1 |')).toEqual([]);
    expect(errorsFor('track a role=lead\n| D8/1 |').some((e) => e.includes('the instruments play A0 to C8'))).toBe(true);
  });

  it('rejects tracks with different bar counts', () => {
    const errors = errorsFor('track a role=lead\n| C4/1 | C4/1 |\ntrack b role=bass\n| C2/1 |');
    expect(errors.some((e) => e.includes('bar count'))).toBe(true);
  });

  it('rejects an unknown role', () => {
    expect(errorsFor('track a role=kazoo\n| C4/1 |').some((e) => e.includes('unknown role'))).toBe(true);
  });

  it('rejects drums and note names in the wrong track', () => {
    expect(errorsFor('track a role=lead\n| k/1 |').some((e) => e.includes('drum'))).toBe(true);
    expect(errorsFor('track a role=drums\n| C4/1 |').some((e) => e.includes('drum'))).toBe(true);
  });

  it('rejects broken ties', () => {
    expect(errorsFor('track a role=lead\n| C4/2~ D4/2 |').some((e) => e.includes('tie'))).toBe(true);
    expect(errorsFor('track a role=lead\n| C4/1~ |').some((e) => e.includes('tie'))).toBe(true);
    expect(errorsFor('track a role=lead\n| C4/2~ r/2 |').some((e) => e.includes('tie'))).toBe(true);
  });

  it('reports a missing title', () => {
    const withoutTitle = HEADER.split('\n').slice(1).join('\n');
    const result = parseSong(`${withoutTitle}\ntrack a role=lead\n| C4/1 |`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((e) => e.includes('missing title'))).toBe(true);
  });

  it('reports a missing category', () => {
    const withoutCategory = HEADER.split('\n')
      .filter((line) => !line.startsWith('category:'))
      .join('\n');
    const result = parseSong(`${withoutCategory}\ntrack a role=lead\n| C4/1 |`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((e) => e.includes('missing category'))).toBe(true);
  });

  it('rejects an unknown category', () => {
    const jazz = `${HEADER.replace('category: originals', 'category: jazz')}\ntrack a role=lead\n| C4/1 |`;
    const result = parseSong(jazz);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((e) => e.includes("unknown category 'jazz'"))).toBe(true);
  });

  it('rejects an unknown style', () => {
    const polka = `${HEADER.replace('style: chiptune', 'style: polka')}\ntrack a role=lead\n| C4/1 |`;
    const result = parseSong(polka);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((e) => e.includes('unknown style'))).toBe(true);
  });

  it('quotes unrecognised tokens', () => {
    expect(errorsFor('track a role=lead\n| C4/4 X9 C4 C4 C4 |').some((e) => e.includes('X9'))).toBe(true);
  });

  it('quotes a bad duration', () => {
    expect(errorsFor('track a role=lead\n| C4/3 C4/2 |').some((e) => e.includes('C4/3'))).toBe(true);
  });

  it('rejects a pickup bar of the wrong length', () => {
    const result = parseSong(
      `${HEADER}\npickup: /4\ntrack a role=lead\n| C4/2 | C4/1 |`,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((e) => e.includes('track a bar 0'))).toBe(true);
  });

  it('rejects % as the first bar', () => {
    const errors = errorsFor('track a role=lead\n| % |');
    expect(errors.some((e) => e.includes('%'))).toBe(true);
  });

  it('rejects nested groups', () => {
    expect(
      errorsFor('track a role=lead\n| { { C4/1 }*2 }*2 |').some((e) => e.includes('nested')),
    ).toBe(true);
  });

  it('accepts long rest repeats and rejects ones past the bar limit without expanding them', () => {
    const long = parseSong(`${HEADER}\ntrack a role=lead\n| R*112 |`);
    expect(long.ok && long.song.bars.length).toBe(112);
    const most = parseSong(`${HEADER}\ntrack a role=lead\n| R*9999 |`);
    expect(most.ok && most.song.bars.length).toBe(9999);
    for (const body of ['| R*10000 |', '| R*1000000000 |', '| R*9999 | R*2 |', '{ R*5000 }*2']) {
      expect(errorsFor(`track a role=lead\n${body}`).some((e) => e.includes('longer than 9999 bars'))).toBe(true);
    }
  });

  it('keeps one copy of a group with a bad repeat count', () => {
    for (const count of [0, 65, 1000000000]) {
      expect(errorsFor(`track a role=lead\n{ C4/1 }*${count}\ntrack b role=bass\n| R |`)).toEqual([
        expect.stringContaining(`invalid group repeat count in '}*${count}'`),
      ]);
    }
  });

  it('does not multiply nested groups without a limit', () => {
    const depth = 8;
    const errors = errorsFor(`track a role=lead\n${'{ '.repeat(depth)}C4/1${' }*64'.repeat(depth)}`);
    expect(errors.some((e) => e.includes('nested'))).toBe(true);
    expect(errors.some((e) => e.includes('longer than 9999 bars'))).toBe(true);
  });

  it('rejects a directive past the last bar', () => {
    const result = parseSong(`${HEADER}\n@bar 9 tempo=90\ntrack a role=lead\n| C4/1 |`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((e) => e.includes('bar 9'))).toBe(true);
  });

  it('rejects a duplicate track id', () => {
    const errors = errorsFor('track a role=lead\n| C4/1 |\ntrack a role=bass\n| C2/1 |');
    expect(errors.some((e) => e.includes('duplicate track'))).toBe(true);
  });

  it('rejects a bad volume or pan', () => {
    expect(errorsFor('track a role=lead vol=1.5\n| C4/1 |').some((e) => e.includes('vol'))).toBe(true);
    expect(errorsFor('track a role=lead pan=-2\n| C4/1 |').some((e) => e.includes('pan'))).toBe(true);
    expect(errorsFor('track a role=lead vol.altrock=5\n| C4/1 |').some((e) => e.includes('vol.altrock'))).toBe(true);
    expect(errorsFor('track a role=lead vol.polka=0.5\n| C4/1 |').some((e) => e.includes('unknown style'))).toBe(true);
  });

  it('reads vol@ steps and ramps, sorts them, and rejects bad ones', () => {
    const bars = Array.from({ length: 12 }, () => '| C4/1 |').join('\n');
    const result = parseSong(`${HEADER}\ntrack a role=lead vol=0.5 vol@9=0.2 vol@1-4=0..1 vol@5=0.8\n${bars}`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.song.tracks[0].volumeChanges).toEqual([
      { bar: 1, endBar: 4, from: 0, to: 1 },
      { bar: 5, to: 0.8 },
      { bar: 9, to: 0.2 },
    ]);
    const plain = parseSong(`${HEADER}\ntrack a role=lead\n| C4/1 |`);
    expect(plain.ok).toBe(true);
    if (!plain.ok) return;
    expect('volumeChanges' in plain.song.tracks[0]).toBe(false);
    const has = (body: string, text: string): boolean =>
      errorsFor(`${body}\n${bars}`).some((e) => e.includes(text));
    expect(has('track a role=lead vol@0=0.5', 'vol@0')).toBe(true);
    expect(has('track a role=lead vol@9=1.5', 'vol@9')).toBe(true);
    expect(has('track a role=lead vol@x=0.5', 'vol@x')).toBe(true);
    expect(has('track a role=lead vol@5-3=0..1', 'vol@5-3')).toBe(true);
    expect(has('track a role=lead vol@5-8=0.5', 'vol@5-8')).toBe(true);
    expect(has('track a role=lead vol@5-8=0..1.5', 'vol@5-8')).toBe(true);
    expect(has('track a role=lead vol@5=0.5 vol@5=0.4', 'overlaps')).toBe(true);
    expect(has('track a role=lead vol@5-8=0..1 vol@8=0.4', 'overlaps')).toBe(true);
    expect(has('track a role=lead vol@5-8=0..1 vol@7-10=1..0', 'overlaps')).toBe(true);
    expect(has('track a role=lead vol@5-8=0..1 vol@9-10=1..0', 'overlaps')).toBe(false);
    expect(has('track a role=lead vol@13=0.5', 'past the last bar')).toBe(true);
    expect(has('track a role=lead vol@11-13=1..0', 'past the last bar')).toBe(true);
  });
  it('reads per-style volumes, and leaves them out when a track has none', () => {
    const result = parseSong(`${HEADER}\ntrack a role=lead vol=0.5 vol.altrock=0.2 vol.lofi=0 inst.techno=analog-synth\n| C4/1 |\ntrack b role=bass\n| C2/1 |`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.song.tracks[0].styleVol).toEqual({ altrock: 0.2, lofi: 0 });
    expect(result.song.tracks[0].styleInst).toEqual({ techno: 'analog-synth' });
    expect('styleVol' in result.song.tracks[1]).toBe(false);
    expect('styleInst' in result.song.tracks[1]).toBe(false);
  });

  it('rejects a bad velocity', () => {
    expect(errorsFor('track a role=lead\n| C4/1:0 |').some((e) => e.includes('velocity'))).toBe(true);
    expect(errorsFor('track a role=lead\n| C4/1:128 |').some((e) => e.includes('velocity'))).toBe(true);
  });

  it('prefixes every error with its line number', () => {
    const bodies = [
      'track a role=lead\n| C4/4 C4 C4 C4 C4 |',
      'track a role=lead\n| C4/2 | C4/1 C4/4 |',
      'track b role=bass\n| C6/1 |',
      'track a role=lead\n| C4/1 | C4/1 |\ntrack b role=bass\n| C2/1 |',
      'track a role=kazoo\n| C4/1 |',
      'track a role=lead\n| k/1 |',
      'track a role=lead\n| C4/2~ D4/2 |',
      'track a role=lead\n| C4/4 X9 C4 C4 C4 |',
      'track a role=lead\n| C4/3 C4/2 |',
      'track a role=lead\n| % |',
      'track a role=lead\n| { { C4/1 }*2 }*2 |',
      'track a role=lead\n| C4/1 |\ntrack a role=bass\n| C2/1 |',
      'track a role=lead vol=1.5\n| C4/1 |',
      'track a role=lead\n| C4/1:0 |',
    ];
    const collected = bodies.flatMap((body) => errorsFor(body));
    const withoutTitle = parseSong(`${HEADER.split('\n').slice(1).join('\n')}\ntrack a role=lead\n| C4/1 |`);
    if (!withoutTitle.ok) collected.push(...withoutTitle.errors);
    const polka = parseSong(`${HEADER.replace('style: chiptune', 'style: polka')}\ntrack a role=lead\n| C4/1 |`);
    if (!polka.ok) collected.push(...polka.errors);
    const pickup = parseSong(`${HEADER}\npickup: /4\ntrack a role=lead\n| C4/2 | C4/1 |`);
    if (!pickup.ok) collected.push(...pickup.errors);
    const lateDirective = parseSong(`${HEADER}\n@bar 9 tempo=90\ntrack a role=lead\n| C4/1 |`);
    if (!lateDirective.ok) collected.push(...lateDirective.errors);

    expect(collected.length).toBeGreaterThan(0);
    for (const error of collected) expect(error).toMatch(/^line \d+: /);
  });

  it('accepts inst=bank:<id> and rejects a malformed bank instrument', () => {
    const result = parseSong(`${HEADER}\ntrack a role=lead inst=bank:radio-lead\n| C4/1 |`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.song.tracks[0].inst).toBe('bank:radio-lead');
    expect(
      errorsFor('track a role=lead inst=bank:\n| C4/1 |').some((e) => e.includes('invalid inst')),
    ).toBe(true);
    expect(
      errorsFor('track a role=lead inst=Bank:x\n| C4/1 |').some((e) => e.includes('invalid inst')),
    ).toBe(true);
  });
});

describe('the parser', () => {
  it('handles triplets, dotted values, and rest repeats', () => {
    const result = parseSong(
      `${HEADER}\ntrack a role=lead\n| C4/8t C4 C4 C4/8t C4 C4 C4/2 |\n| C4/4.. C4/16 C4/2 |\ntrack b role=bass\n| R*2 |`,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const song = result.song;
    expect(song.tracks[0].notes[0].ticks).toBe(320);
    expect(song.tracks[0].notes[7].ticks).toBe(1680);
    expect(song.tracks[1].notes).toEqual([]);
    expect(song.bars.length).toBe(2);
  });

  it('handles comments and CRLF line endings', () => {
    const text = `${HEADER}\ntrack a role=lead\n| C4/1 | # comment\n| [E4 C4 E4]/1 |`.replace(/\n/g, '\r\n');
    const result = parseSong(text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.song.tracks[0].notes[1].pitches).toEqual([60, 64]);
  });

  it('merges a tied chain', () => {
    const result = parseSong(`${HEADER}\ntrack a role=lead\n| C4/4~ C4/4~ C4/2 |`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const notes = result.song.tracks[0].notes;
    expect(notes.length).toBe(1);
    expect(notes[0].ticks).toBe(3840);
  });
});

describe('bends', () => {
  function leadNotes(body: string) {
    const result = parseSong(`${HEADER}\n${body}`);
    if (!result.ok) throw new Error(`failed to parse: ${result.errors.join('; ')}`);
    return result.song.tracks[0].notes;
  }

  it('merges a bend into one note', () => {
    const notes = leadNotes('track a role=lead\n| G4/2^ A4/2 |');
    expect(notes.length).toBe(1);
    expect(notes[0].tick).toBe(0);
    expect(notes[0].ticks).toBe(3840);
    expect(notes[0].pitches).toEqual([67]);
    expect(notes[0].bends).toEqual([{ at: 1920, pitch: 69 }]);
  });

  it('chains bends up and back', () => {
    const notes = leadNotes('track a role=lead\n| G4/8^ A4/8^ G4/4 r/2 |');
    expect(notes.length).toBe(1);
    expect(notes[0].ticks).toBe(1920);
    expect(notes[0].bends).toEqual([
      { at: 480, pitch: 69 },
      { at: 960, pitch: 67 },
    ]);
  });

  it('holds a tie and then bends it', () => {
    const notes = leadNotes('track a role=lead\n| G4/4~ G4/4^ A4/2 |');
    expect(notes.length).toBe(1);
    expect(notes[0].ticks).toBe(3840);
    expect(notes[0].bends).toEqual([{ at: 1920, pitch: 69 }]);
  });

  it('bends and then holds a tie', () => {
    const notes = leadNotes('track a role=lead\n| G4/8^ A4/8~ A4/2 r/4 |');
    expect(notes.length).toBe(1);
    expect(notes[0].ticks).toBe(2880);
    expect(notes[0].bends).toEqual([{ at: 480, pitch: 69 }]);
  });

  it('bends across a bar line', () => {
    const notes = leadNotes('track a role=lead\n| G4/1^ |\n| A4/1 |');
    expect(notes.length).toBe(1);
    expect(notes[0].ticks).toBe(7680);
    expect(notes[0].bends).toEqual([{ at: 3840, pitch: 69 }]);
  });

  it('leaves notes without bends without a bends key', () => {
    const notes = leadNotes('track a role=lead\n| G4/1 |');
    expect(notes[0]).toEqual({
      tick: 0,
      ticks: 3840,
      pitches: [67],
      velocity: 100,
      staccato: false,
    });
    expect('bends' in notes[0]).toBe(false);
  });

  it('keeps the first note velocity and staccato', () => {
    const notes = leadNotes("track a role=lead\n| G4/4':80^ A4/4 r/2 |");
    expect(notes[0].velocity).toBe(80);
    expect(notes[0].staccato).toBe(true);
  });

  it('rejects a chord bending to a single note', () => {
    const errors = errorsFor('track a role=lead\n| [C4 E4]/2^ A4/2 |');
    expect(errors).toContain('line 11: bend between chords of different sizes in track a');
  });

  it('rejects a bend to a chord', () => {
    const errors = errorsFor('track a role=lead\n| C4/2^ [E4 G4]/2 |');
    expect(errors).toContain('line 11: bend to a chord in track a');
  });

  it('rejects a bend into a rest', () => {
    expect(errorsFor('track a role=lead\n| C4/2^ r/2 |')).toContain(
      'line 11: bend into a rest in track a',
    );
    expect(errorsFor('track a role=lead\n| C4/1^ | R |')).toContain(
      'line 11: bend into a rest in track a',
    );
    expect(errorsFor('track a role=lead\n| C4/1^ | R*2 |')).toContain(
      'line 11: bend into a rest in track a',
    );
  });

  it('rejects a bend with no following note', () => {
    expect(errorsFor('track a role=lead\n| C4/1^ |')).toContain(
      'line 11: bend has no following note in track a',
    );
  });

  it('rejects a bend in a drums track', () => {
    expect(errorsFor('track a role=drums\n| k/4^ s/4 k s |')).toContain(
      'line 11: bend in a drums track a',
    );
  });

  it('rejects a tie and a bend on the same note', () => {
    expect(errorsFor('track a role=lead\n| G4/8~^ A4/1 |').some((e) => e.includes('G4/8~^'))).toBe(
      true,
    );
    expect(errorsFor('track a role=lead\n| G4/8^~ A4/1 |').some((e) => e.includes('G4/8^~'))).toBe(
      true,
    );
  });

  it('bends to a quarter-tone target', () => {
    const notes = leadNotes('track a role=lead\n| G4/8^ G4+50c/8 r/4 r/2 |');
    expect(notes.length).toBe(1);
    expect(notes[0].bends).toEqual([{ at: 480, pitch: 67.5 }]);
    expect('glide' in notes[0].bends![0]).toBe(false);
  });

  it('ties a cents target that repeats its cents', () => {
    const notes = leadNotes('track a role=lead\n| B4/8^ C5-25c/8~ C5-25c/4 r/2 |');
    expect(notes.length).toBe(1);
    expect(notes[0].ticks).toBe(1920);
    expect(notes[0].bends).toEqual([{ at: 480, pitch: 71.75 }]);
  });

  it('rejects cents outside a bend target', () => {
    for (const body of [
      'track a role=lead\n| C4+50c/1 |',
      'track a role=lead\n| G4+50c/4^ A4/4 r/2 |',
      'track a role=lead\n| G4/8^ C5-25c/8~ C5-20c/4 r/2 |',
    ]) {
      expect(errorsFor(body)).toContain('line 11: cents only on a bend target in track a');
    }
  });

  it('rejects zero and three-digit cents', () => {
    expect(
      errorsFor('track a role=lead\n| G4+0c/1 |').some((e) =>
        e.includes('cents 0 out of range 1..99'),
      ),
    ).toBe(true);
    expect(
      errorsFor('track a role=lead\n| G4+100c/1 |').some((e) =>
        e.includes('cents 100 out of range 1..99'),
      ),
    ).toBe(true);
  });

  it('rejects cents in a drums track', () => {
    expect(
      errorsFor('track a role=drums\n| s+50c/1 |').some((e) =>
        e.includes('cents are not valid in a drums track'),
      ),
    ).toBe(true);
  });

  it('still reads a tick offset after the duration', () => {
    const note = leadNotes('track a role=lead\n| G4/8+18 G4/8 G4/4 G4/2 |')[0];
    expect(note.offset).toBe(18);
    expect(note.pitches).toEqual([67]);
    expect('bends' in note).toBe(false);
  });

  it('glides a slow bend across the target written duration', () => {
    const notes = leadNotes('track a role=lead\n| G4/8^^ A4/4 r/8 r/2 |');
    expect(notes.length).toBe(1);
    expect(notes[0].bends).toEqual([{ at: 480, pitch: 69, glide: 960 }]);
  });

  it('mixes fast and slow bends in one chain', () => {
    const notes = leadNotes('track a role=lead\n| G4/16^^ A4/8^ G4/8 r/2 r/8 r/16 |');
    expect(notes.length).toBe(1);
    expect(notes[0].bends).toEqual([
      { at: 240, pitch: 69, glide: 480 },
      { at: 720, pitch: 67 },
    ]);
  });

  it('bends a chord to a chord and pairs voices by pitch', () => {
    const notes = leadNotes('track a role=lead\n| [G4 B4]/8^ [A4 B4]/4 r/2 r/8 |');
    expect(notes.length).toBe(1);
    expect(notes[0].pitches).toEqual([67, 71]);
    expect(notes[0].bends).toEqual([{ at: 480, pitch: 69, pitches: [69, 71] }]);
  });

  it('bends a chord to a unison target and ties its deduplicated pitch', () => {
    const notes = leadNotes('track a role=lead\n| [A4 B4]/8^ [B4 B4]/8~ [B4]/4 r/2 |');
    expect(notes.length).toBe(1);
    expect(notes[0].ticks).toBe(1920);
    expect(notes[0].pitches).toEqual([69, 71]);
    expect(notes[0].bends).toEqual([{ at: 480, pitch: 71, pitches: [71, 71] }]);
  });

  it('carries cents and a slow glide through a chord bend', () => {
    const notes = leadNotes('track a role=lead\n| [G4 B4]/8^^ [A4+50c B4]/4 r/2 r/8 |');
    expect(notes[0].bends).toEqual([
      { at: 480, pitch: 69.5, pitches: [69.5, 71], glide: 960 },
    ]);
  });

  it('rejects chord bends of different sizes', () => {
    expect(
      errorsFor('track a role=lead\n| [C4 E4]/2^ [D4 F4 G4]/2 |'),
    ).toContain('line 11: bend between chords of different sizes in track a');
  });
});

describe('rings', () => {
  function leadNotes(body: string) {
    const result = parseSong(`${HEADER}\n${body}`);
    if (!result.ok) throw new Error(`failed to parse: ${result.errors.join('; ')}`);
    return result.song.tracks[0].notes;
  }

  it('keeps the written length and records a longer ring', () => {
    const notes = leadNotes('track a role=lead\n| C4/8=/2 E4/8=/4. G4/4 r/2 |');
    expect(notes[0]).toEqual({
      tick: 0,
      ticks: 480,
      pitches: [60],
      velocity: 100,
      staccato: false,
      ring: 1920,
    });
    expect(notes[1].tick).toBe(480);
    expect(notes[1].ticks).toBe(480);
    expect(notes[1].ring).toBe(1440);
    expect(notes[2].tick).toBe(960);
    expect('ring' in notes[2]).toBe(false);
  });

  it('rings a chord', () => {
    const notes = leadNotes('track a role=lead\n| [C4 E4]/4=/1 r/2. |');
    expect(notes.length).toBe(1);
    expect(notes[0].tick).toBe(0);
    expect(notes[0].ticks).toBe(960);
    expect(notes[0].pitches).toEqual([60, 64]);
    expect(notes[0].ring).toBe(3840);
  });

  it('ignores a ring no longer than the written note', () => {
    const notes = leadNotes('track a role=lead\n| C4/2=/4 r/2 |');
    expect(notes[0].ticks).toBe(1920);
    expect('ring' in notes[0]).toBe(false);
  });

  it('counts a ring in a tie chain from its token start', () => {
    const notes = leadNotes('track a role=lead\n| C4/4~ C4/4=/2 r/2 |');
    expect(notes.length).toBe(1);
    expect(notes[0].ticks).toBe(1920);
    expect(notes[0].ring).toBe(2880);
  });

  it('counts a ring on a non-last tie token from that token start', () => {
    const notes = leadNotes('track a role=lead\n| C4/4=/1~ C4/4 r/2 |');
    expect(notes.length).toBe(1);
    expect(notes[0].ticks).toBe(1920);
    expect(notes[0].ring).toBe(3840);
  });

  it('rings a bend chain from its last token', () => {
    const notes = leadNotes('track a role=lead\n| G4/4^ A4/4=/2 r/2 |');
    expect(notes.length).toBe(1);
    expect(notes[0].ticks).toBe(1920);
    expect(notes[0].ring).toBe(2880);
    expect(notes[0].bends).toEqual([{ at: 960, pitch: 69 }]);
  });

  it('combines a ring with an offset and velocity', () => {
    const notes = leadNotes('track a role=lead\n| C4/8=/2+10:90 r/2 r/4 r/8 |');
    expect(notes[0]).toEqual({
      tick: 0,
      ticks: 480,
      pitches: [60],
      velocity: 90,
      staccato: false,
      ring: 1920,
      offset: 10,
    });
  });

  it('leaves notes without a ring without the key', () => {
    const notes = leadNotes('track a role=lead\n| C4/1 |');
    expect('ring' in notes[0]).toBe(false);
  });

  it('rejects a ring with staccato', () => {
    expect(errorsFor("track a role=lead\n| C4/8=/2' r/2 r/4 r/8 |")).toContain(
      'line 11: ring and staccato on one note in track a',
    );
  });

  it('rejects a ring without a valid duration', () => {
    expect(errorsFor('track a role=lead\n| C4/8= r/2 r/4 r/8 |')).toContain(
      "line 11: invalid ring in 'C4/8='",
    );
  });

  it('rejects a ring in a drums track', () => {
    expect(errorsFor('track a role=drums\n| k/8=/2 r/2 r/4 r/8 |')).toContain(
      'line 11: ring in a drums track a',
    );
  });
});

describe('micro-timing offsets', () => {
  function leadNotes(body: string) {
    const result = parseSong(`${HEADER}\n${body}`);
    if (!result.ok) throw new Error(`failed to parse: ${result.errors.join('; ')}`);
    return result.song.tracks[0].notes;
  }

  it('reads a positive and a negative offset', () => {
    expect(leadNotes('track a role=lead\n| C4/1+18 |')[0].offset).toBe(18);
    expect(leadNotes('track a role=lead\n| C4/1-10 |')[0].offset).toBe(-10);
  });

  it('leaves an offset key off a note without one', () => {
    const note = leadNotes('track a role=lead\n| C4/1 |')[0];
    expect('offset' in note).toBe(false);
  });

  it('combines with staccato, velocity, and a tie', () => {
    const note = leadNotes("track a role=lead\n| C4/8'+12:90~ C4/8 r/2 r/4 |")[0];
    expect(note.offset).toBe(12);
    expect(note.staccato).toBe(true);
    expect(note.velocity).toBe(90);
    expect(note.ticks).toBe(960);
  });

  it('applies to a chord', () => {
    const note = leadNotes('track a role=lead\n| [C4 E4 G4]/2+24:88 r/2 |')[0];
    expect(note.offset).toBe(24);
    expect(note.pitches).toEqual([60, 64, 67]);
  });

  it('applies to a drum token', () => {
    const result = parseSong(`${HEADER}\ntrack a role=drums\n| s/8-10 h h h h h h h |`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.song.tracks[0].notes[0].offset).toBe(-10);
  });

  it('accepts the limit and rejects one tick past it', () => {
    expect(leadNotes('track a role=lead\n| C4/1+240 |')[0].offset).toBe(240);
    expect(leadNotes('track a role=lead\n| C4/1-240 |')[0].offset).toBe(-240);
    expect(
      errorsFor('track a role=lead\n| C4/1+241 |').some((e) => e.includes('outside -240..240')),
    ).toBe(true);
    expect(
      errorsFor('track a role=lead\n| C4/1-241 |').some((e) => e.includes('outside -240..240')),
    ).toBe(true);
  });

  it('rejects a malformed offset', () => {
    expect(errorsFor('track a role=lead\n| C4/1+x |').some((e) => e.includes('invalid offset'))).toBe(
      true,
    );
  });

  it('rejects an offset on a tie or bend continuation', () => {
    expect(
      errorsFor('track a role=lead\n| C4/4~ C4/4+10 C4/2 |').some((e) =>
        e.includes('offset on a tie or bend continuation'),
      ),
    ).toBe(true);
    expect(
      errorsFor('track a role=lead\n| G4/8^ A4/4+10 r/2 r/8 |').some((e) =>
        e.includes('offset on a tie or bend continuation'),
      ),
    ).toBe(true);
  });

  it('rejects an offset on a rest', () => {
    expect(errorsFor('track a role=lead\n| r/4+10 C4/1 |').length).toBeGreaterThan(0);
  });
});

describe('the arranger header', () => {
  it('reads an optional arranger', () => {
    const result = parseSong(`${HEADER}\narranger: Claude & SZ\ntrack a role=lead\n| C4/1 |`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.song.meta.arranger).toBe('Claude & SZ');
  });

  it('defaults to null without the line', () => {
    const result = parseSong(`${HEADER}\ntrack a role=lead\n| C4/1 |`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.song.meta.arranger).toBeNull();
  });

  it('rejects an empty arranger', () => {
    const result = parseSong(`${HEADER}\narranger:\ntrack a role=lead\n| C4/1 |`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((e) => e.includes('arranger must not be empty'))).toBe(true);
  });
});

describe('the about header', () => {
  it('reads an optional about', () => {
    const result = parseSong(`${HEADER}\nabout: Some story.\ntrack a role=lead\n| C4/1 |`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.song.meta.about).toBe('Some story.');
  });

  it('defaults to null without the line', () => {
    const result = parseSong(`${HEADER}\ntrack a role=lead\n| C4/1 |`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.song.meta.about).toBeNull();
  });

  it('rejects an empty about', () => {
    const result = parseSong(`${HEADER}\nabout:\ntrack a role=lead\n| C4/1 |`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((e) => e.includes('about must not be empty'))).toBe(true);
  });
});

describe('the hidden header', () => {
  it('reads hidden: true', () => {
    const result = parseSong(`${HEADER}\nhidden: true\ntrack a role=lead\n| C4/1 |`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.song.meta.hidden).toBe(true);
  });

  it('defaults to false without the line', () => {
    const result = parseSong(`${HEADER}\ntrack a role=lead\n| C4/1 |`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.song.meta.hidden).toBe(false);
  });

  it('rejects any other value', () => {
    const result = parseSong(`${HEADER}\nhidden: yes\ntrack a role=lead\n| C4/1 |`);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.some((e) => e.includes('hidden must be true'))).toBe(true);
  });
});

describe('the loop header', () => {
  const bars = '| C4/1 | D4/1 | E4/1 | F4/1 |';

  it('reads loop: from-to', () => {
    const result = parseSong(`${HEADER}\nloop: 2-3\ntrack a role=lead\n${bars}`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.song.meta.loop).toEqual({ fromBar: 2, toBar: 3 });
  });

  it('accepts a one-bar loop and a loop to the last bar', () => {
    for (const value of ['3-3', '1-4']) {
      const result = parseSong(`${HEADER}\nloop: ${value}\ntrack a role=lead\n${bars}`);
      expect(result.ok, value).toBe(true);
    }
  });

  it('defaults to null without the line', () => {
    const result = parseSong(`${HEADER}\ntrack a role=lead\n${bars}`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.song.meta.loop).toBeNull();
  });

  it('rejects a malformed loop, bar 0 and a loop that ends before it starts', () => {
    expect(errorsFor(`loop: 2\ntrack a role=lead\n${bars}`)).toContain("line 10: invalid loop '2'");
    expect(errorsFor(`loop: 0-2\ntrack a role=lead\n${bars}`)).toContain("line 10: invalid loop '0-2'");
    expect(errorsFor(`loop: 3-2\ntrack a role=lead\n${bars}`)).toContain(
      "line 10: loop ends before it starts '3-2'",
    );
  });

  it('rejects a loop past the last bar', () => {
    expect(errorsFor(`loop: 2-5\ntrack a role=lead\n${bars}`)).toContain(
      'line 10: loop bar 5 is past the last bar (the song has 4 bars)',
    );
  });
});
