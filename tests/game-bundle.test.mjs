// Holds `toneweft/game` to its promise: one class, a small download, and no synth unless a song needs it.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';
import * as game from '../src/game/index';
import * as engine from '../src/index';

const root = resolve(import.meta.dirname, '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');

/** Bundles a game that uses GameAudio, as Vite does for its players. */
async function bundle() {
  const entry = resolve(root, 'src/game/index.ts');
  const { output } = await build({
    root, configFile: false, logLevel: 'silent',
    build: { write: false, minify: true, modulePreload: false, rollupOptions: { input: 'virtual:game' } },
    plugins: [{
      name: 'game',
      resolveId: (id) => (id === 'virtual:game' ? id : null),
      load: (id) => (id === 'virtual:game' ? `import { GameAudio } from ${JSON.stringify(entry)}; new GameAudio({ music: 'music/' });` : null),
    }],
  });
  const chunks = new Map(output.filter((file) => file.type === 'chunk').map((chunk) => [chunk.fileName, chunk]));
  /** What the browser downloads before the game asks for anything. */
  const first = new Set();
  const visit = (chunk) => {
    if (first.has(chunk)) return;
    first.add(chunk);
    chunk.imports.forEach((name) => visit(chunks.get(name)));
  };
  visit([...chunks.values()].find((chunk) => chunk.isEntry));
  return [...first];
}

describe('toneweft/game', () => {
  it('exports GameAudio and nothing else', () => {
    expect(Object.keys(game)).toEqual(['GameAudio']);
  });

  it('is the only way to play game audio: the main entry has none of it', () => {
    const names = Object.keys(engine).filter((name) => /game(?!Loop)|bake|sfx/i.test(name) && name !== 'GAME_CUE_QUALITY');
    expect(names).toEqual([]);
  });

  it('downloads at most 10 KB, without the synth', async () => {
    const chunks = await bundle();
    const modules = chunks.flatMap((chunk) => Object.keys(chunk.modules)).map((id) => id.split(/[\\/]src[\\/]/)[1]).filter(Boolean);
    expect(modules).toContain('game/game-audio.ts');
    expect(modules.filter((id) => id.startsWith('audio/'))).toEqual([]);
    // Nor the parser and maker of the sound effects: a shipped game plays baked ones.
    expect(modules.filter((id) => id.startsWith('sfx/') || id === 'game/sfx.ts')).toEqual([]);
    const bytes = chunks.reduce((sum, chunk) => sum + gzipSync(chunk.code).length, 0);
    expect(bytes).toBeLessThan(10 * 1024);
  }, 30_000);

  it('touches the engine only in the file it loads on demand, and in the bake', () => {
    const users = readdirSync(resolve(root, 'src/game')).filter((file) => read(`src/game/${file}`).includes("from '../audio/"));
    expect(users.sort()).toEqual(['bake.ts', 'live-song.ts']);
    expect(read('src/game/song-files.ts')).toContain("await import('./live-song')");
  });
});
