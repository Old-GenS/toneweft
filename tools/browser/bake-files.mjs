// Turns a game's songs and sounds into audio files, so the shipped game plays finished audio instead of making
// it: for a song one file per part (intro, loop) and layer, for a `.sfx` file one with every sound, and a
// `.baked.json` that says how they fit together, all beside the text. GameAudio finds them there by itself
// (src/game/song-files.ts and sound-files.ts).
//   toneweft bake <song|sfx|dir> [--out <dir>] [--format mp3|wav] [--bitrate 96] [--mono] [--style <id>]
//                 [--max-mb 50] [--reverb 2.8] [--force] [--check]
// Files that haven't changed are skipped, and each is saved as soon as it is done, so a stopped
// run carries on where it was. --check bakes nothing and exits 1 if any are out of date.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { gatedLoudness } from './gated-loudness.mjs';
import { kWeighting } from './k-weighting.mjs';
import { isCurrent, isSounds, manifestFile, manifestFiles, parseBakeArgs, readManifest, songFiles, songId, sourceHash, stemArgs, stemFile } from './bake-options.mjs';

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
const { format, bitrate, maxMb, reverb, style, mono } = options;
const out = options.out ?? (statSync(options.target).isDirectory() ? options.target : dirname(options.target));
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

/** Seconds one song may take. */
const TIMEOUT = Number(process.env.BAKE_TIMEOUT) || 600;
/** 16-bit files clip above full scale, and an MP3 can overshoot its source a little. */
const MAX_PEAK = 0.89;
/**
 * How loud every song plays in a game, in LUFS, before `GameAudio`'s music bus. Every song is measured and
 * brought here, as `song-levels` does for a music app, so nobody sets volumes by hand. It is the level the
 * mixes of EmberSwarm's songs were accepted at, just under the sound effects (a mono file counted from both speakers).
 */
const LOUDNESS = -31;

const work = songs.map((song) => {
  const text = readFileSync(song, 'utf8');
  return { song, id: songId(song), text, hash: sourceHash(text, options, version, isSounds(song)) };
});
const stale = work.filter(({ id, hash }) => options.force || !isCurrent(out, id, hash));

if (options.check) {
  for (const { song } of stale) console.error(`${basename(song)}: not baked, or changed since`);
  if (stale.length > 0) fail(`${stale.length} of ${songs.length} files need \`toneweft bake\``);
  console.log(`${songs.length} files, all baked and up to date`);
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
    // The base layer's loudness is the song's: the others come and go over it.
    const kWeighting = ${kWeighting.toString()};
    ${gatedLoudness.toString()}
    const heard = cue.layers.includes('base') ? ['base'] : cue.layers;
    const first = cue.loop.stems[heard[0]];
    const weigh = new OfflineAudioContext(first.numberOfChannels, Math.round(cue.loop.seconds * first.sampleRate), first.sampleRate);
    const { input, output } = kWeighting(weigh);
    output.connect(weigh.destination);
    for (const layer of heard) {
      const source = weigh.createBufferSource();
      source.buffer = cue.loop.stems[layer];
      source.connect(input);
      source.start(0, cue.preroll);
    }
    const weighed = await weigh.startRendering();
    // BS.1770 adds the channels' powers; a mono file comes out of both speakers.
    const power = new Float32Array(weighed.length);
    for (let c = 0; c < weighed.numberOfChannels; c += 1) weighed.getChannelData(c).forEach((x, i) => { power[i] += x * x; });
    const lufs = gatedLoudness(power.map((x) => Math.sqrt(x * (weighed.numberOfChannels === 1 ? 2 : 1))), 0, power.length, weigh.sampleRate);
    if (!(lufs > -70)) return { error: 'its loop is silent, so there is nothing to bake. \`toneweft check\` on the song says where' };
    window.__toWav = (name, layer, gain) => {
      const stem = cue[name].stems[layer];
      const channels = Array.from({ length: stem.numberOfChannels }, (_, c) => stem.getChannelData(c).map((x) => x * gain));
      window.__wav = new Uint8Array(encodeWav(channels, stem.sampleRate));
      return window.__wav.length;
    };
    return { song: textHash(text), preroll: cue.preroll, layers: cue.layers, peak, memory, lufs,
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

/** Saves audio as the format asked for, and returns its size. */
function saveAudio(file, wav) {
  return save(join(out, file), (path) => {
    if (format === 'wav') return writeFileSync(path, wav);
    const run = spawnSync('ffmpeg', stemArgs(bitrate, path), { input: wav, stdio: ['pipe', 'ignore', 'pipe'] });
    if (run.error || run.status !== 0) throw new Error(`ffmpeg failed: ${run.error?.message ?? run.stderr}`.trim());
  });
}

async function fetchAudio(page, size) {
  if (typeof size !== 'number') throw new Error('the browser stopped before the audio was copied');
  return fetchWav(page, size);
}

async function bakeSoundFile(page, base, { song: path, id, text, hash }) {
  const started = Date.now();
  const baked = await withDeadline(page.ev(`(async () => { try {
    const from = (file) => import(${JSON.stringify(base)} + 'src/' + file);
    const { parseSfx } = await from('sfx/parse.ts');
    const { bakeSounds } = await from('game/bake.ts');
    const { textHash } = await from('game/text-hash.ts');
    const { encodeWav } = await from('audio/wav.ts');
    const text = ${JSON.stringify(text)};
    const parsed = parseSfx(text);
    if (!parsed.ok) return { error: parsed.errors.join('\\n') };
    const { channels, sounds } = await bakeSounds(parsed.bank, ${reverb}, ${mono});
    window.__wav = new Uint8Array(encodeWav(channels, 44100));
    return { text: textHash(text), types: parsed.bank.types, sounds, size: window.__wav.length };
  } catch (error) { return { error: String(error && error.stack || error) }; } })()`));
  const wav = await fetchAudio(page, baked.size);
  const file = `${id}.${format}`;
  const before = manifestFiles(readManifest(out, id));
  const bytes = saveAudio(file, wav);
  const manifest = { format: 'toneweft-sounds', version: 2, text: baked.text, reverb, file, types: baked.types, sounds: baked.sounds, source: hash };
  save(join(out, manifestFile(id)), (partial) => writeFileSync(partial, `${JSON.stringify(manifest)}\n`));
  for (const old of before) if (old !== file && old === basename(old)) rmSync(join(out, old), { force: true });
  const memory = baked.sounds.reduce((sum, sound) => sum + sound.seconds * sound.channels * 44100 * 4, 0);
  console.log(`${basename(path)}: ${baked.sounds.length} sounds, ${(bytes / 1e6).toFixed(2)} MB to download, ${(memory / 1e6).toFixed(0)} MB of memory, ${Math.round((Date.now() - started) / 1000)} s`);
}

/** What the page answers, or an Error with why it has nothing. */
async function withDeadline(answer) {
  let timer;
  const deadline = new Promise((done) => {
    timer = setTimeout(() => done({ error: `no result in ${TIMEOUT} s (BAKE_TIMEOUT raises it)` }), TIMEOUT * 1000);
  });
  const result = await Promise.race([answer, deadline]);
  clearTimeout(timer);
  if (!result) throw new Error('the browser stopped during the bake');
  if (result.error) throw new Error(result.error);
  return result;
}

async function bakeSong(page, base, { song, id, text, hash }) {
  const started = Date.now();
  const cue = await withDeadline(bakeInPage(page, base, text));

  // The files are saved as loud as they can be, so they sound right in any player and a quiet song loses nothing to
  // MP3. The manifest's level turns them to the game's loudness.
  const gain = MAX_PEAK / cue.peak;
  const matchDb = LOUDNESS - cue.lufs;
  const before = manifestFiles(readManifest(out, id));
  const manifest = {
    format: 'toneweft-cue', version: 1, song: cue.song, preroll: cue.preroll, level: 10 ** (matchDb / 20) / gain, matchDb: +matchDb.toFixed(2),
    layers: cue.layers, intro: null, loop: null, source: hash,
  };
  let bytes = 0;
  for (const { name, seconds } of cue.parts) {
    const files = {};
    for (const layer of cue.layers) {
      const size = await page.ev(`window.__toWav(${JSON.stringify(name)}, ${JSON.stringify(layer)}, ${gain})`);
      const wav = await fetchAudio(page, size);
      files[layer] = stemFile(id, name, layer, format);
      bytes += saveAudio(files[layer], wav);
    }
    manifest[name] = { seconds, files };
  }
  // The manifest goes last: until it is there, the song still counts as out of date.
  save(join(out, manifestFile(id)), (path) => writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`));
  const now = new Set(manifestFiles(manifest));
  for (const file of before) if (!now.has(file) && file === basename(file)) rmSync(join(out, file), { force: true });

  console.log(`${basename(song)}: ${now.size} files, ${(bytes / 1e6).toFixed(2)} MB to download, ${cue.memory.toFixed(0)} MB of memory, volume ${matchDb < 0 ? '' : '+'}${matchDb.toFixed(1)} dB to match, ${Math.round((Date.now() - started) / 1000)} s`);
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
      await (isSounds(item.song) ? bakeSoundFile : bakeSong)(page, base, item);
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
