import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSfx } from '../src/sfx/parse';

const root = resolve(import.meta.dirname, '..');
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
