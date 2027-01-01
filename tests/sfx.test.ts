import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSfx } from '../src/sfx/parse';

const root = resolve(import.meta.dirname, '..');
const starter = readFileSync(resolve(root, 'starter.sfx'), 'utf8');
const demo = readFileSync(resolve(root, 'examples/demo.sfx'), 'utf8');

function bank(text: string) {
  const result = parseSfx(text);
  if (!result.ok) throw new Error(result.errors.join('; '));
  return result.bank;
}

function errors(text: string): string[] {
  const result = parseSfx(text);
  return result.ok ? [] : result.errors;
}

describe('parseSfx', () => {
  it('parses the demo sounds in file order', () => {
    const parsed = bank(demo);
    expect(parsed.sounds.map((sound) => sound.name)).toEqual(['hit', 'crit', 'heal', 'click', 'boss', 'levelup']);
  });

  it('expands notes to evenly spaced tone layers', () => {
    const heal = bank(demo).sounds.find((sound) => sound.name === 'heal')!;
    expect(heal.layers).toHaveLength(3);
    expect(heal.layers.map((layer) => layer.kind)).toEqual(['tone', 'tone', 'tone']);
    expect(heal.layers.map((layer) => layer.at)).toEqual([0, 0.06, 0.12]);
    expect(heal.layers[0].from).toBeCloseTo(523.25, 1);
    for (const layer of heal.layers) {
      expect(layer.to).toBeCloseTo(layer.from * 1.15, 5);
    }
  });

  it('reads vary and limit, and keeps the defaults', () => {
    const sounds = bank(demo).sounds;
    const hit = sounds.find((sound) => sound.name === 'hit')!;
    expect(hit.vary).toEqual({ pitch: 6, vol: 10 });
    expect(hit.voices).toBe(4);
    expect(hit.gap).toBe(0.03);
    const heal = sounds.find((sound) => sound.name === 'heal')!;
    expect(heal.voices).toBe(6);
    expect(heal.gap).toBe(0.015);
    expect(heal.vary).toEqual({ pitch: 0, vol: 0 });
    expect(heal.layers[0].attack).toBe(0.01);
    expect(heal.layers[0].q).toBe(1);
    expect(heal.layers[0].verb).toBe(0.25);
  });

  it('sorts sounds into types with shared rules', () => {
    const tone = '  tone sine 440 dur=0.1 vol=0.1\n';
    const parsed = bank(`type danger duck=6\ntype attack voices=4\nsfx hurt type=danger\n${tone}sfx bolt type=attack\n${tone}sfx click\n${tone}`);
    expect(parsed.types).toEqual([{ name: 'danger', voices: 32, duck: 6 }, { name: 'attack', voices: 4, duck: 0 }]);
    expect(parsed.sounds.map((sound) => sound.type)).toEqual(['danger', 'attack', undefined]);
    expect(errors(`sfx a type=nope\n${tone}`)).toEqual(["line 1: no type 'nope' above this line"]);
    expect(errors(`type a\ntype a\nsfx b\n${tone}`)).toEqual(["line 2: duplicate type 'a'"]);
    expect(errors(`type a voices=0\nsfx b\n${tone}`)).toEqual(["line 1: 'voices' must be an integer from 1 to 32, got 0"]);
    expect(errors(`type\nsfx b\n${tone}`)).toEqual(["line 1: expected 'type <name> [voices=<n>] [duck=<dB>]'"]);
    expect(errors(`sfx a loud=1\n`)[0]).toBe("line 1: expected 'sfx <name> [type=<type>]'");
  });

  it('uses the longest layer for the sound length', () => {
    const boss = bank(demo).sounds.find((sound) => sound.name === 'boss')!;
    expect(boss.length).toBe(1.2);
  });

  it('reports an unknown keyword with its line', () => {
    expect(errors('sfx a\n  tone sine 440 dur=0.1 vol=0.1\n  wobble\n')).toEqual([
      "line 3: unknown keyword 'wobble'",
    ]);
  });

  it('rejects a volume above 1', () => {
    const found = errors('sfx a\n  tone sine 440 dur=0.1 vol=2\n');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^line 2: 'vol'/);
  });

  it('rejects a duplicate name', () => {
    const found = errors('sfx a\n  tone sine 440 dur=0.1 vol=0.1\nsfx a\n  tone sine 440 dur=0.1 vol=0.1\n');
    expect(found).toContain("line 3: duplicate sound name 'a'");
  });

  it('rejects a layer before any sfx', () => {
    const found = errors('tone sine 440 dur=0.1 vol=0.1\n');
    expect(found).toEqual(['line 1: tone before any sfx']);
  });

  it('rejects a layer without dur', () => {
    const found = errors('sfx a\n  tone sine 440 vol=0.1\n');
    expect(found).toContain("line 2: missing required option 'dur'");
  });

  it('rejects a trailing comment on a layer line', () => {
    const found = errors('sfx a\n  tone sine 440 dur=0.1 vol=0.1 # note\n');
    expect(found[0]).toMatch(/^line 2:/);
  });

  it('rejects an empty file', () => {
    const found = errors('');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^line 1:/);
  });

  it('collects errors instead of stopping at the first', () => {
    const found = errors('sfx a\n  tone sine 440 vol=0.1\n  noise bad 300 dur=0.1 vol=0.1\n');
    expect(found.length).toBeGreaterThanOrEqual(2);
  });
});

describe('a bank with mistakes', () => {
  it('keeps every sound that has none', () => {
    const good = (name: string) => `sfx ${name}\n  tone sine 440 dur=0.1 vol=0.1\n`;
    const text = `${good('one')}sfx loud\n  tone sine 440 dur=0.1 vol=9\n${good('two')}sfx empty\n${good('three')}${good('two')}${good('four')}  wobble\nsfx last\n  tone sine 440`;
    const result = parseSfx(text);
    expect(result.ok).toBe(false);
    expect(result.bank.sounds.map((sound) => sound.name)).toEqual(['one', 'two', 'three']);
    expect(result.ok ? [] : result.broken).toEqual(['loud', 'empty', 'four', 'last']);
  });
});

describe('wobble', () => {
  const layers = (line: string) => bank(`sfx a\n  ${line}`).sounds[0].layers;

  it('shakes a tone, every note of a run, or a noise', () => {
    expect(layers('tone sine 440 dur=1 vol=0.1 wobble=6:0.5')[0].wobble).toEqual({ from: 6, to: 6, semitones: 0.5 });
    expect(layers('noise bandpass 900 dur=1 vol=0.1 wobble=30>5:7')[0].wobble).toEqual({ from: 30, to: 5, semitones: 7 });
    expect(layers('notes sine C5 E5 dur=1 vol=0.1 wobble=6:1').map((layer) => layer.wobble?.semitones)).toEqual([1, 1]);
    expect(layers('tone sine 440 dur=1 vol=0.1')[0].wobble).toBeUndefined();
  });

  it.each(['6', '6:', ':1', '0:1', '2001:1', '6:0', '6:25', '6>:1', '6>7>8:1', '6:1:1', 'x:1'])('refuses wobble=%s', (value) => {
    const result = parseSfx(`sfx a\n  tone sine 440 dur=1 vol=0.1 wobble=${value}`);
    expect(result.ok ? [] : result.errors).toEqual([expect.stringMatching(/^line 2: 'wobble' needs /)]);
  });

  it('refuses a second one', () => {
    const result = parseSfx('sfx a\n  tone sine 440 dur=1 vol=0.1 wobble=6:1 wobble=7:1');
    expect(result.ok ? [] : result.errors).toEqual(["line 2: duplicate option 'wobble'"]);
  });
});

describe('starter bank', () => {
  it('parses and covers the common game sound names', () => {
    const parsed = bank(starter);
    expect(parsed.sounds.map((sound) => sound.name)).toEqual([
      'click', 'hover', 'confirm', 'back', 'error',
      'hit', 'crit', 'block', 'heal', 'powerup', 'ult',
      'coin', 'pickup',
      'jump', 'land', 'explode', 'laser', 'boss',
      'victory', 'defeat',
      'message', 'alarm', 'drop',
    ]);
  });

  it('keeps every starter sound one-shot length with a repeat limit', () => {
    for (const sound of bank(starter).sounds) {
      expect(sound.length).toBeGreaterThan(0);
      expect(sound.length).toBeLessThanOrEqual(2);
      expect(sound.gap).toBeGreaterThan(0);
    }
  });

  it('varies the frequently repeated sounds', () => {
    const sounds = bank(starter).sounds;
    for (const name of ['click', 'hit', 'crit', 'explode', 'land']) {
      const sound = sounds.find((item) => item.name === name)!;
      expect(sound.vary.pitch > 0 || sound.vary.vol > 0).toBe(true);
    }
  });
});

describe('squash', () => {
  it('is the level a sound is held under, and off by default', () => {
    expect(bank('sfx a\n  tone sine 100 dur=1 vol=1\n  squash -9').sounds[0].squash).toBe(-9);
    expect(bank('sfx a\n  tone sine 100 dur=1 vol=1').sounds[0].squash).toBeNull();
  });

  it.each(['squash', 'squash 3', 'squash loud', 'squash -9 -3'])('refuses "%s"', (line) => {
    expect(errors(`sfx a\n  tone sine 100 dur=1 vol=1\n  ${line}`).join()).toContain('squash needs a level from -40 to below 0 dB');
  });
});

describe('band layers', () => {
  const layer = (line: string) => bank(`sfx thud\n  ${line}`).sounds[0];

  it('reads the points as seconds and dB, and lasts as long as they do', () => {
    const sound = layer('band 57 0:-30 8:-14 400:-70');
    expect(sound.layers).toMatchObject([{ kind: 'band', from: 57, points: [[0, -30], [0.008, -14], [0.4, -70]] }]);
    expect(sound.length).toBe(0.4);
  });

  it.each([
    ['band', "a frequency from 20 to 20000 Hz, got ''"],
    ['band 5 0:-3 9:-9', 'a frequency from 20 to 20000 Hz'],
    ['band 100 0:-3', 'two or more <ms>:<dB>'],
    ['band 100 9:-3 4:-9', 'in order'],
    ['band 100 0:-3 4:9', 'from -120 to 0 dB'],
    ['band 100 0:-3 4', 'two or more <ms>:<dB>'],
    ['band 100 0:-3 at=1', 'two or more <ms>:<dB>'],
  ])('explains what is wrong with "%s"', (line, says) => {
    expect(errors(`sfx thud\n  ${line}`).join()).toContain(says);
  });
});

describe('hold and lowpass', () => {
  const layers = (line: string) => bank(`sfx a\n  ${line}`).sounds[0].layers;

  it('holds a tone, every note of a run, or a noise', () => {
    expect(layers('tone sine 440 dur=1 vol=0.1 hold=0.5')[0].hold).toBe(0.5);
    expect(layers('noise bandpass 900 dur=1 vol=0.1 hold=0.5')[0].hold).toBe(0.5);
    expect(layers('notes sine C5 E5 dur=1 vol=0.1 hold=0.5').map((layer) => layer.hold)).toEqual([0.5, 0.5]);
    expect(layers('tone sine 440 dur=1 vol=0.1')[0].hold).toBe(0);
  });

  it('refuses a hold that leaves no time to die away', () => {
    expect(errors('sfx a\n  tone sine 440 dur=1 vol=0.1 attack=0.5 hold=0.5')).toEqual([expect.stringMatching(/^line 2: 'hold' must end/)]);
  });

  it('filters a tone, still or moving', () => {
    expect(layers('tone sawtooth 110 dur=1 vol=0.1 lowpass=400 q=3')[0]).toMatchObject({ lowpass: { from: 400, to: 400 }, q: 3 });
    expect(layers('notes sawtooth D4 A4 dur=1 vol=0.1 lowpass=2000>300')[1].lowpass).toEqual({ from: 2000, to: 300 });
    expect(layers('tone sawtooth 110 dur=1 vol=0.1')[0].lowpass).toBeUndefined();
  });

  it.each(['10', 'x', '400>', '400>300>200', '400:0.1'])('refuses lowpass=%s', (value) => {
    expect(errors(`sfx a\n  tone sine 440 dur=1 vol=0.1 lowpass=${value}`)).toEqual([expect.stringMatching(/^line 2: /)]);
  });

  it('refuses a filter on noise, which has its own, and q on a tone without one', () => {
    expect(errors('sfx a\n  noise bandpass 900 dur=1 vol=0.1 lowpass=400')).toEqual(["line 2: unknown option 'lowpass'"]);
    expect(errors('sfx a\n  tone sine 440 dur=1 vol=0.1 q=3')).toEqual(["line 2: unknown option 'q'"]);
  });
});

describe('drive, fm, sweep, decay and sustain', () => {
  const layers = (line: string) => bank(`sfx a\n  ${line}`).sounds[0].layers;

  it('reads each, and leaves them off by default', () => {
    expect(layers('tone sine 440 dur=1 vol=0.1 drive=0.5 fm=1.4:5>0')[0]).toMatchObject({ drive: 0.5, fm: { ratio: 1.4, from: 5, to: 0 } });
    expect(layers('notes sine C5 E5 dur=1 vol=0.1 fm=2:3')[1].fm).toEqual({ ratio: 2, from: 3, to: 3 });
    expect(layers('tone sawtooth 110 dur=1 vol=0.1 lowpass=2000>200 sweep=0.1')[0].sweep).toBe(0.1);
    expect(layers('noise bandpass 900>200 dur=1 vol=0.1 sweep=0.1 drive=0.3')[0]).toMatchObject({ sweep: 0.1, drive: 0.3 });
    expect(layers('tone sine 440 dur=1 vol=0.1 decay=0.1 sustain=0.3 hold=0.5')[0]).toMatchObject({ decay: 0.1, sustain: 0.3, hold: 0.5 });
    const plain = layers('tone sine 440 dur=1 vol=0.1')[0];
    expect(plain).toMatchObject({ drive: 0, decay: 0, sustain: 1 });
    expect([plain.fm, plain.sweep]).toEqual([undefined, undefined]);
  });

  it.each([
    ['tone sine 440 dur=1 vol=0.1 fm=2', "'fm' needs <ratio>:<index>"],
    ['tone sine 440 dur=1 vol=0.1 fm=2:30', "'fm' needs <ratio>:<index>"],
    ['noise lowpass 440 dur=1 vol=0.1 fm=2:3', "unknown option 'fm'"],
    ['tone sine 440 dur=1 vol=0.1 sweep=0.1', "unknown option 'sweep'"],
    ['tone sine 440 dur=1 vol=0.1 drive=2', "'drive' must be"],
    ['tone sine 440 dur=1 vol=0.1 sustain=0.5', "'decay' and 'sustain' go together"],
    ['tone sine 440 dur=1 vol=0.1 sustain=0.5 decay=1', "'decay' must end before 'dur'"],
  ])('refuses %s', (line, says) => {
    expect(errors(`sfx a\n  ${line}`)).toEqual([expect.stringContaining(says)]);
  });
});
