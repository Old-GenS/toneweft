import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { STYLES } from '../src/music/roles';
import {
  collectStyleTables, formatTable, mergeTables, nextTrim, parseTable, readTable, writeTable,
} from '../tools/browser/song-levels-table.mjs';

const dirs = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'toneweft-song-levels-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('nextTrim', () => {
  it('moves the trim by the distance to the target, rounded to 0.5 dB', () => {
    expect(nextTrim(0, -16.3)).toBe(2.5);
    expect(nextTrim(2, -13.1)).toBe(1);
    expect(nextTrim(0, -14.1)).toBe(0);
    expect(Object.is(nextTrim(0, -13.9), -0)).toBe(false);
  });

  it('takes another target', () => {
    expect(nextTrim(0, -20, -16)).toBe(4);
  });

  it('keeps the trim within ±24 dB', () => {
    expect(nextTrim(10, -60)).toBe(24);
    expect(nextTrim(-10, 10)).toBe(-24);
  });
});

describe('table files', () => {
  const table = { b: { lofi: -1.5, chiptune: 2 }, a: { studio: 0.5 } };

  it('round-trips JSON and the TypeScript module', () => {
    for (const name of ['levels.json', 'song-levels.ts']) {
      const text = formatTable(table, name);
      expect(parseTable(text, name)).toEqual(table);
    }
    const ts = formatTable(table, 'song-levels.ts', -16);
    expect(ts).toContain('export const SONG_TRIMS');
    expect(ts).toContain('export function trimFor(id: string, style: StyleId): number');
    expect(ts).toContain('-16 LUFS');
  });

  it('reads an absent file as empty and names a broken one', () => {
    const dir = tempDir();
    expect(readTable(join(dir, 'none.json'))).toEqual({});
    writeFileSync(join(dir, 'bad.json'), '{ nope');
    expect(() => readTable(join(dir, 'bad.json'))).toThrow(/bad\.json/);
  });

  it('merges per song and style, sorted', () => {
    const merged = mergeTables(table, { b: { lofi: 0 }, c: { ambient: 1 } });
    expect(merged).toEqual({ a: { studio: 0.5 }, b: { chiptune: 2, lofi: 0 }, c: { ambient: 1 } });
    expect(Object.keys(merged)).toEqual(['a', 'b', 'c']);
    expect(Object.keys(merged.b)).toEqual(['chiptune', 'lofi']);
    expect(table.b.lofi).toBe(-1.5);
  });

  it('writes by merging into the file, and leaves no lock', () => {
    const dir = tempDir();
    const path = join(dir, 'song-levels.ts');
    writeTable(path, { a: { lofi: 1 } });
    writeTable(path, { a: { studio: 2 }, b: { lofi: -3 } });
    expect(readTable(path)).toEqual({ a: { lofi: 1, studio: 2 }, b: { lofi: -3 } });
    expect(() => readFileSync(`${path}.lock`)).toThrow();
  });
});

describe('collectStyleTables', () => {
  it("takes only a style folder's own column, and everything from other folders", () => {
    const dir = tempDir();
    const put = (folder, name, value) => {
      mkdirSync(join(dir, folder), { recursive: true });
      writeFileSync(join(dir, folder, name), formatTable(value, name));
    };
    put('lofi', 'song-levels.ts', { a: { lofi: 1, studio: 9 }, b: { lofi: 2 } });
    put('studio', 'song-levels.ts', { a: { lofi: 9, studio: 3 } });
    put('home', 'other-name.json', { c: { ambient: 4 } });
    const { table, counts } = collectStyleTables(dir, 'out/song-levels.ts', STYLES);
    expect(table).toEqual({ a: { lofi: 1, studio: 3 }, b: { lofi: 2 }, c: { ambient: 4 } });
    expect(counts).toEqual([['home', 1], ['lofi', 2], ['studio', 1]]);

    const some = collectStyleTables(dir, 'song-levels.ts', STYLES, ['a']);
    expect(some.table).toEqual({ a: { lofi: 1, studio: 3 } });
  });
});

describe('song-levels command', () => {
  it('knows every style', () => {
    const source = readFileSync(join(import.meta.dirname, '../tools/browser/song-levels.mjs'), 'utf8');
    const list = /const STYLES = (\[[^\]]*\]);/.exec(source)?.[1] ?? '[]';
    expect(JSON.parse(list.replace(/'/g, '"'))).toEqual([...STYLES]);
  });
});
