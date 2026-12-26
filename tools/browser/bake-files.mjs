// Turns a game's songs into audio files, so the shipped game plays finished audio instead of running
// the synth: one file per part (intro, loop) and layer, and a `<song>.baked.json` that says how they
// fit together, all beside the songs. GameAudio (src/game/song-files.ts) finds them there by itself.
//   toneweft bake <song|dir> [--out <dir>] [--format mp3|wav] [--bitrate 96] [--mono] [--style <id>]
//                 [--max-mb 50] [--force] [--check]
// Songs that haven't changed are skipped, and each song is saved as soon as it is done, so a stopped
// run carries on where it was. --check bakes nothing and exits 1 if a song's files are out of date.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { isCurrent, manifestFile, manifestFiles, parseBakeArgs, readManifest, songFiles, songId, sourceHash, stemArgs, stemFile } from './bake-options.mjs';

function fail(message, code = 1) {
  console.error(`toneweft bake: ${message}`);
  process.exit(code);
}

let options;
let songs;
try {
  options = parseBakeArgs(process.argv.slice(2));
  songs = songFiles(options.target);
} catch (error) {
  fail(error.message, 2);
}
const { format, bitrate, maxMb, style, mono } = options;
const out = options.out ?? (statSync(options.target).isDirectory() ? options.target : dirname(options.target));
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

/** Seconds one song may take. */
const TIMEOUT = Number(process.env.BAKE_TIMEOUT) || 600;
/** 16-bit files clip above full scale, and an MP3 can overshoot its source a little. */
const MAX_PEAK = 0.89;

const work = songs.map((song) => {
  const text = readFileSync(song, 'utf8');
  return { song, id: songId(song), text, hash: sourceHash(text, options, version) };
});
const stale = work.filter(({ id, hash }) => options.force || !isCurrent(out, id, hash));

if (options.check) {
  for (const { song } of stale) console.error(`${basename(song)}: not baked, or changed since`);
  if (stale.length > 0) fail(`${stale.length} of ${songs.length} songs need \`toneweft bake\``);
  console.log(`${songs.length} songs, all baked and up to date`);
  process.exit(0);
}
for (const { song } of work.filter((item) => !stale.includes(item))) console.log(`${basename(song)}: unchanged`);
if (stale.length === 0) process.exit(0);
if (format === 'mp3' && spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0) {
  fail('MP3 files need ffmpeg: install it, or use --format wav (about ten times larger)');
}

const { openEdge } = await import('./cdp.mjs');
const { startServer } = await import('./server.mjs');
const { fetchWav } = await import('./page-wav.mjs');

/** Bakes a cue in the page and leaves its stems there; returns their timing and the loudest peak. */
function bakeInPage(page, base, text) {
  return page.ev(`(async () => { try {
    const from = (file) => import(${JSON.stringify(base)} + 'src/' + file);
    const { parseSong } = await from('music/song.ts');
    const { bakeCue } = await from('game/bake.ts');
    const { textHash } = await from('game/text-hash.ts');
    const { encodeWav } = await from('audio/wav.ts');
    const text = ${JSON.stringify(text)};
    const parsed = parseSong(text);
    if (!parsed.ok) return { error: parsed.errors.join('\\n') };
    // Said before the slow part. The browser unpacks the whole song, so a small file still takes this much.
    const { cueBytes, GAME_CUE_QUALITY } = await from('music/cue.ts');
    const mb = (channels) => cueBytes(parsed.song, { ...GAME_CUE_QUALITY, channels }) / 1e6;
    const memory = mb(${mono ? 1 : 2});
    if (memory > ${maxMb}) return { error: 'would take ' + memory.toFixed(0) + ' MB of memory in the game, over the limit of ${maxMb} MB. '
      + 'Loop fewer bars (its loop: header)' + (${!mono} ? ', or bake with --mono for ' + mb(1).toFixed(0) + ' MB' : '') + '. --max-mb raises the limit.' };
    const cue = await bakeCue(parsed.song, ${JSON.stringify({ mono, ...(style ? { style } : {}) })});
    const parts = Object.entries({ intro: cue.intro, loop: cue.loop }).filter(([, part]) => part);
    let peak = 0;
    for (const [, part] of parts) for (const stem of Object.values(part.stems)) {
      for (let c = 0; c < stem.numberOfChannels; c += 1) for (const x of stem.getChannelData(c)) peak = Math.max(peak, Math.abs(x));
    }
    window.__toWav = (name, layer, gain) => {
      const stem = cue[name].stems[layer];
      const channels = Array.from({ length: stem.numberOfChannels }, (_, c) => stem.getChannelData(c).map((x) => x * gain));
      window.__wav = new Uint8Array(encodeWav(channels, stem.sampleRate));
      return window.__wav.length;
    };
    return { song: textHash(text), preroll: cue.preroll, layers: cue.layers, peak, memory,
      parts: parts.map(([name, { seconds }]) => ({ name, seconds })) };
  } catch (error) { return { error: String(error && error.stack || error) }; } })()`);
}

/** Writes a file whole or not at all, so a stopped run leaves no half file behind. */
function save(path, write) {
  const partial = `${path}.part`;
  try {
    write(partial);
    renameSync(partial, path);
  } finally {
    rmSync(partial, { force: true });
  }
  return statSync(path).size;
}

async function bakeSong(page, base, { song, id, text, hash }) {
  const started = Date.now();
  let timer;
  const deadline = new Promise((done) => {
    timer = setTimeout(() => done({ error: `no result in ${TIMEOUT} s (BAKE_TIMEOUT raises it)` }), TIMEOUT * 1000);
  });
  const cue = await Promise.race([bakeInPage(page, base, text), deadline]);
  clearTimeout(timer);
  if (!cue) throw new Error('the browser stopped during the bake');
  if (cue.error) throw new Error(cue.error);

  const gain = cue.peak > MAX_PEAK ? MAX_PEAK / cue.peak : 1;
  const before = manifestFiles(readManifest(out, id));
  const manifest = {
    format: 'toneweft-cue', version: 1, song: cue.song, preroll: cue.preroll, level: 1 / gain,
    layers: cue.layers, intro: null, loop: null, source: hash,
  };
  let bytes = 0;
  for (const { name, seconds } of cue.parts) {
    const files = {};
    for (const layer of cue.layers) {
      const size = await page.ev(`window.__toWav(${JSON.stringify(name)}, ${JSON.stringify(layer)}, ${gain})`);
      if (typeof size !== 'number') throw new Error('the browser stopped before the audio was copied');
      const wav = await fetchWav(page, size);
      files[layer] = stemFile(id, name, layer, format);
      bytes += save(join(out, files[layer]), (path) => {
        if (format === 'wav') return writeFileSync(path, wav);
        const run = spawnSync('ffmpeg', stemArgs(bitrate, path), { input: wav, stdio: ['pipe', 'ignore', 'pipe'] });
        if (run.error || run.status !== 0) throw new Error(`ffmpeg failed: ${run.error?.message ?? run.stderr}`.trim());
      });
    }
    manifest[name] = { seconds, files };
  }
  // The manifest goes last: until it is there, the song still counts as out of date.
  save(join(out, manifestFile(id)), (path) => writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`));
  const now = new Set(manifestFiles(manifest));
  for (const file of before) if (!now.has(file) && file === basename(file)) rmSync(join(out, file), { force: true });

  console.log(`${basename(song)}: ${now.size} files, ${(bytes / 1e6).toFixed(2)} MB to download, ${cue.memory.toFixed(0)} MB of memory, ${Math.round((Date.now() - started) / 1000)} s`);
}

let server;
let page;
let failed = 0;
try {
  mkdirSync(out, { recursive: true });
  server = await startServer();
  page = await openEdge();
  const base = new URL(server.url).pathname;
  for (const item of stale) {
    // A fresh page for every song, so a long run doesn't pile up audio.
    await page.goto(server.url, 1500);
    try {
      await bakeSong(page, base, item);
    } catch (error) {
      failed += 1;
      console.error(`${basename(item.song)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failed < stale.length) console.log(`Saved in ${out}`);
} catch (error) {
  failed += 1;
  console.error(`toneweft bake: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await page?.close().catch(() => {});
  await server?.close();
}
process.exitCode = failed > 0 ? 1 : 0;
