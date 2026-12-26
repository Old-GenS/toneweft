// What a song costs to play: renders it offline with the current engine source and prints the time as
// a share of one CPU core, for the base layer, for every layer together and for each track alone. The
// numbers belong to the machine they were taken on, so compare songs measured on the same one.
//   npm run song-cpu -- <song> [<song> ...] [--tracks] [--fallback]
// --tracks adds each track (each includes about 2% of shared reverb and mixing). --fallback measures
// browsers without AudioWorklet, where measured instruments cost several times more.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { openEdge } from './cdp.mjs';
import { startServer } from './server.mjs';

const files = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const tracks = process.argv.includes('--tracks');
const fallback = process.argv.includes('--fallback');
if (files.length === 0) {
  console.error('usage: npm run song-cpu -- <song> [<song> ...] [--tracks] [--fallback]');
  process.exit(1);
}

const server = await startServer();
let page;
try {
  page = await openEdge();
  await page.goto(server.url, 1500);
  const base = new URL(server.url).pathname;
  for (const file of files) {
    const setup = await page.ev(`(async () => { try {
      const { Engine } = await import(${JSON.stringify(`${base}src/audio/engine.ts`)});
      const { parseSong } = await import(${JSON.stringify(`${base}src/music/song.ts`)});
      const parsed = parseSong(${JSON.stringify(readFileSync(file, 'utf8'))});
      if (!parsed.ok) return { error: parsed.errors.join('; ') };
      const song = parsed.song;
      window.cost = async (ids) => {
        const kept = { ...song, tracks: song.tracks.filter((track) => ids.includes(track.id)) };
        // GameAudio's setup: no master chain, and a reverb a game can afford.
        const measure = async () => {
          const probe = new Engine(new OfflineAudioContext(2, 1, 44100));
          probe.load(kept);
          const seconds = probe.duration;
          probe.dispose();
          const ctx = new OfflineAudioContext(2, Math.ceil((seconds + 1) * 44100), 44100);
          const engine = new Engine(ctx, { masterChain: false, meters: false, reverbMaxSeconds: 1.6 });
          engine.load(kept);
          await engine.ready();
          if (${fallback}) engine.voiceKit.measuredWorklet = false;
          const booked = engine.bookOffline(ctx);
          const started = performance.now();
          await Promise.all([ctx.startRendering(), booked]);
          const percent = (performance.now() - started) / (seconds + 1) / 10;
          engine.dispose();
          return percent;
        };
        return measure();
      };
      return { tracks: song.tracks.map((track) => ({ id: track.id, layer: track.layer })) };
    } catch (error) { return { error: String(error && error.stack || error) }; } })()`);
    if (!setup || setup.error) throw new Error(setup?.error ?? 'the browser stopped');
    const all = setup.tracks.map((track) => track.id);
    const baseIds = setup.tracks.filter((track) => track.layer === 'base').map((track) => track.id);
    const cost = async (ids) => {
      const percent = await page.ev(`window.cost(${JSON.stringify(ids)})`);
      if (typeof percent !== 'number') throw new Error('the render failed');
      return `${percent.toFixed(1)}%`;
    };
    // Printed as they come: a long song takes a while.
    if (baseIds.length > 0 && baseIds.length < all.length) console.log(`${basename(file)}  base layer: ${await cost(baseIds)} of a core`);
    console.log(`${basename(file)}  every layer: ${await cost(all)} of a core${fallback ? ' (no AudioWorklet)' : ''}`);
    if (tracks) for (const { id, layer } of setup.tracks) console.log(`  ${id} (${layer}): ${await cost([id])}`);
  }
} catch (error) {
  console.error(`song-cpu: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await page?.close().catch(() => {});
  await server.close();
}
