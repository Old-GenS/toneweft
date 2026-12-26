import { afterEach, describe, expect, it, vi } from 'vitest';
import { suggest } from '../src/game/hints';
import { downloadSong, readBakedManifest } from '../src/game/song-files';
import { textHash } from '../src/game/text-hash';

const TEXT = 'title: Boss\n';
const manifest = (change = {}): Record<string, unknown> => ({
  format: 'toneweft-cue', version: 1, song: textHash(TEXT), preroll: 0.05, level: 1, layers: ['base', 'boss'],
  intro: null, loop: { seconds: 8, files: { base: 'the boss.loop.base.mp3', boss: 'the boss.loop.boss.mp3' } }, source: 'abc', ...change,
});

/** Serves these files and 404s the rest. */
function serve(files: Record<string, string>): string[] {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);
    return url in files ? new Response(files[url]) : new Response('', { status: 404 });
  });
  return asked;
}
const audio = { 'music/the%20boss.loop.base.mp3': 'x', 'music/the%20boss.loop.boss.mp3': 'y' };
const load = () => downloadSong('music/', 'the boss');

afterEach(() => { vi.unstubAllGlobals(); });

describe('downloadSong', () => {
  it('takes the baked files when they were made from this song', async () => {
    serve({ 'music/the%20boss.song': TEXT.replace('\n', '\r\n'), 'music/the%20boss.baked.json': JSON.stringify(manifest()), ...audio });
    const files = await load();
    expect([...files.baked!.audio.keys()].sort()).toEqual(['the boss.loop.base.mp3', 'the boss.loop.boss.mp3']);
  });

  it('plays live when the song was never baked, or edited since, or a file is missing', async () => {
    const json = JSON.stringify(manifest());
    const reason = async (files: Record<string, string>) => {
      serve(files);
      const result = await load();
      expect(result.baked).toBeNull();
      expect(result.text).not.toBeNull();
      return result.reason;
    };
    expect(await reason({ 'music/the%20boss.song': TEXT })).toContain('not been baked');
    expect(await reason({ 'music/the%20boss.song': `${TEXT}# edited`, 'music/the%20boss.baked.json': json, ...audio })).toContain('changed since');
    expect(await reason({ 'music/the%20boss.song': TEXT, 'music/the%20boss.baked.json': json })).toContain('is missing');
  });

  it('needs no song text when the files are there', async () => {
    serve({ 'music/the%20boss.baked.json': JSON.stringify(manifest()), ...audio });
    expect(await load()).toMatchObject({ text: null, baked: { manifest: { layers: ['base', 'boss'] } } });
  });

  it('says so when there is no such song, also when the server answers with a page', async () => {
    serve({});
    await expect(load()).rejects.toThrow("no song called 'the boss': there is no music/the%20boss.song");
    serve({ 'music/the%20boss.song': '<!doctype html>', 'music/the%20boss.baked.json': '<!doctype html>' });
    await expect(load()).rejects.toThrow('no song called');
  });
});

describe('readBakedManifest', () => {
  it('refuses one that is newer, incomplete or not ours', () => {
    const read = (change: object) => readBakedManifest(JSON.stringify(manifest(change)));
    expect(read({}).layers).toEqual(['base', 'boss']);
    expect(() => read({ version: 2 })).toThrow('newer Toneweft');
    expect(() => read({ format: 'other' })).toThrow('not written by toneweft bake');
    expect(() => readBakedManifest('{ broken')).toThrow('not written by toneweft bake');
    for (const change of [{ loop: null }, { layers: [] }, { layers: ['base', 'rage'] }, { level: 0 }, { intro: { seconds: 0, files: {} } }]) {
      expect(() => read(change)).toThrow('incomplete');
    }
  });
});

describe('textHash', () => {
  it('notices any edit but not line endings', () => {
    expect(textHash('a\r\nb')).toBe(textHash('a\nb'));
    const songs = Array.from({ length: 500 }, (_, i) => `tempo: ${i}`);
    expect(new Set([...songs, 'ab', 'ba', ''].map(textHash)).size).toBe(503);
    expect(textHash('a')).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('suggest', () => {
  it('names the near miss, or lists what there is', () => {
    const known = ['hit', 'explosion', 'coin'];
    expect(suggest('explosionn', known)).toBe(" Did you mean 'explosion'?");
    expect(suggest('Hit', known)).toBe(" Did you mean 'hit'?");
    expect(suggest('jump', known)).toBe(' There is: hit, explosion, coin.');
    expect(suggest('jump', [])).toBe('');
  });
});
