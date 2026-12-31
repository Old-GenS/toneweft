import { readdirSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cueLayers, cueWarnings } from '../src/music/cue';
import { parseSong } from '../src/music/song';
import { isHeavySound, kindErrors } from '../src/sfx/kind';
import { parseSfx } from '../src/sfx/parse';

// The library's rules (library/README.md), so it stays modular as it grows.
const root = resolve(import.meta.dirname, '..');
const read = (path: string): string => readFileSync(resolve(root, path), 'utf8');
const names = (folder: string, extension: string): string[] =>
  readdirSync(resolve(root, folder)).filter((file) => file.endsWith(extension)).map((file) => basename(file, extension)).sort();

interface Labels { use: string[]; mood: string[]; energy: Record<string, number> }
const vocabulary = JSON.parse(read('library/vocabulary.json')) as Pick<Labels, 'use' | 'mood'>;
const pieces = names('library/pieces', '.song');

describe('the library', () => {
  it('stays out of the engine, and ships only its songs and sounds', () => {
    const files = JSON.parse(read('package.json')).files as string[];
    expect(files.filter((file) => file.startsWith('library'))).toEqual(['library/pieces/*.song', 'library/sounds/*.sfx']);
    const importers = readdirSync(resolve(root, 'src'), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && /from '[^']*library\//.test(read(`src/${file}`)));
    expect(importers).toEqual([]);
  });

  it('lists every song in the games page, which tells people to copy them', () => {
    expect(pieces.filter((name) => !read('docs/games.md').includes(`| \`${name}\` |`))).toEqual([]);
  });

  it('has sounds that sit beside the starter ones: no name twice, each with a limit, none long', () => {
    const library = names('library/sounds', '.sfx').map((name) => read(`library/sounds/${name}.sfx`)).join('\n');
    const all = parseSfx(`${read('starter.sfx')}\n${library}`);
    expect(all.ok ? [] : all.errors).toEqual([]);
    if (all.ok) expect(all.bank.sounds.filter((sound) => sound.length > 6).map((sound) => sound.name)).toEqual([]);
    const sounds = [...library.matchAll(/^sfx (\S+)/gm)].map((match) => match[1]);
    expect(library.match(/^  limit /gm)).toHaveLength(sounds.length);
    for (const page of ['docs/sfx-format.md', 'skills/toneweft/references/sfx.md']) {
      expect(sounds.filter((name) => !read(page).includes(`\`${name}\``))).toEqual([]);
    }
  });

  it('keeps the heavy sounds in one file of their own, as the measured instruments are kept apart', () => {
    for (const path of ['starter.sfx', ...names('library/sounds', '.sfx').map((name) => `library/sounds/${name}.sfx`)]) {
      const { bank } = parseSfx(read(path));
      expect(bank.sounds.filter((sound) => isHeavySound(sound) !== path.endsWith('/heavy.sfx')).map((sound) => sound.name), path).toEqual([]);
      expect(kindErrors(read(path), bank), path).toEqual([]);
    }
  });

  it('has a label file for every piece and no strays', () => {
    expect(names('library/pieces', '.json')).toEqual(pieces);
  });

  it.each(pieces)('%s is a clean game cue with complete labels', (name) => {
    const text = read(`library/pieces/${name}.song`);
    const parsed = parseSong(text);
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    expect(parsed.song.meta.loop).not.toBeNull();
    expect(cueWarnings(parsed.song)).toEqual([]);

    const labels = JSON.parse(read(`library/pieces/${name}.json`)) as Labels;
    expect(Object.keys(labels).sort()).toEqual(['energy', 'mood', 'use']);
    for (const kind of ['use', 'mood'] as const) {
      expect(labels[kind].length).toBeGreaterThan(0);
      expect(labels[kind].filter((word) => !vocabulary[kind].includes(word))).toEqual([]);
    }
    expect(Object.keys(labels.energy).sort()).toEqual(cueLayers(parsed.song).sort());
    for (const energy of Object.values(labels.energy)) expect([1, 2, 3, 4, 5]).toContain(energy);
    expect(pieces.filter((other) => other !== name && text.includes(other))).toEqual([]);
  });

  it('has no two songs that open alike, unless they are a set', () => {
    /** The first four notes of the lead: their rhythm, and whether each note goes up, down or stays. */
    const opening = (name: string): string => {
      const parsed = parseSong(read(`library/pieces/${name}.song`));
      if (!parsed.ok) throw new Error(parsed.errors.join('; '));
      const notes = parsed.song.tracks.find((track) => track.role === 'lead')!.notes.slice(0, 4);
      return notes.map((note, i) => `${note.ticks}${i === 0 ? '' : Math.sign(note.pitches[0] - notes[i - 1].pitches[0])}`).join(' ');
    };
    const sets = names('library/sets', '.json').map((name) => (JSON.parse(read(`library/sets/${name}.json`)) as { pieces: string[] }).pieces);
    const alike = pieces.flatMap((a, i) => pieces.slice(i + 1)
      .filter((b) => opening(a) === opening(b) && !sets.some((set) => set.includes(a) && set.includes(b))).map((b) => `${a} and ${b}`));
    expect(alike).toEqual([]);
  });

  it.each(names('library/sets', '.json'))('the %s set names only pieces that exist', (name) => {
    const set = JSON.parse(read(`library/sets/${name}.json`)) as { pieces: string[] };
    expect(set.pieces.length).toBeGreaterThan(0);
    expect(set.pieces.filter((piece) => !pieces.includes(piece))).toEqual([]);
  });
});
