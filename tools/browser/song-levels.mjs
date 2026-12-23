// Song levels: the level trim (dB) that brings each song, in each style, to the same loudness.
// Toneweft's master only compresses gently, so hosts match loudness between songs with a measured
// table instead: engine.setTrim(trimFor(id, style)) whenever the song or style changes.
// Ported from Drumline Radio's tools/browser/song-levels.mjs (MIT, same author).
//
// It renders each song offline through the real Engine and default master chain with its current
// trim applied, measures the stereo output's integrated loudness (BS.1770-4: K-weighted, 400 ms
// blocks, absolute and relative gates; gated-loudness.mjs), and moves the trim toward the target
// (-14 LUFS by default). Measuring with the current trim in place means a second run corrects what
// the compressor changed, so the table converges: run it again after big changes. Trims are rounded
// to 0.5 dB and kept within ±24 dB. Full usage: docs/song-levels.md.
//   toneweft song-levels <dir> [--table <file.json|file.ts>] [--write] [--resume]
//                              [--songs a,b] [--styles a,b|home] [--target -14]
//   toneweft song-levels --merge <dir> --table <file> [--songs a,b]
// With --write the table is saved after every song (a stopped run keeps what it measured) and
// --resume skips the song/style pairs the stopped run finished (kept in <table>.progress.json).
// --merge renders nothing: each subfolder of <dir> holds a table named like --table, measured for
// the style it is named after, and only that style's column is taken from it (one CI job per style).
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gatedLoudness } from './gated-loudness.mjs';
import {
  DEFAULT_TARGET_LUFS, collectStyleTables, nextTrim, readTable, writeTable,
} from './song-levels-table.mjs';

const STYLES = ['synthwave', 'chiptune', 'orchestral', 'techno', 'lofi', 'cinematic', 'altrock', 'ambient', 'studio'];

const VALUE_OPTIONS = ['--table', '--songs', '--styles', '--target', '--merge'];
const FLAGS = ['--write', '--resume'];
const options = {};
const positional = [];
{
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (FLAGS.includes(arg)) options[arg] = true;
    else if (VALUE_OPTIONS.includes(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) fail(`${arg} needs a value`);
      options[arg] = value;
      i += 1;
    } else if (arg.startsWith('--')) fail(`unknown option ${arg}`);
    else positional.push(arg);
  }
}
const option = (name) => options[name];
function fail(message) {
  console.error(`toneweft song-levels: ${message}`);
  process.exit(2);
}
const list = (name) => option(name)?.split(',').map((s) => s.trim()).filter(Boolean);
const write = Boolean(options['--write']);
const resume = Boolean(options['--resume']);
const onlySongs = list('--songs');
const onlyStyles = list('--styles');
const tableArg = option('--table');
const tablePath = tableArg && resolve(tableArg);
const mergeDir = option('--merge');
const target = option('--target') === undefined ? DEFAULT_TARGET_LUFS : Number(option('--target'));
if (!Number.isFinite(target) || target >= 0) fail('--target needs a loudness in LUFS below 0, such as -14');
if ((write || resume || mergeDir) && !tablePath) fail('--write, --resume and --merge need --table <file.json|file.ts>');
const badStyles = (onlyStyles ?? []).filter((s) => s !== 'home' && !STYLES.includes(s));
if (badStyles.length) fail(`unknown style ${badStyles.join(', ')}; use ${STYLES.join(', ')} or home`);

if (mergeDir) {
  const { table, counts } = collectStyleTables(resolve(mergeDir), tablePath, STYLES, onlySongs);
  for (const [folder, count] of counts) console.log(`${folder}: ${count} trims`);
  if (!counts.length) fail(`no table in any subfolder of ${mergeDir}`);
  writeTable(tablePath, table, target);
  console.log(`wrote ${tablePath}`);
  process.exit(0);
}

const [dirArg] = positional;
if (!dirArg) fail('missing <dir>, the folder of .song files');
const dir = resolve(dirArg);
if (!existsSync(dir)) fail(`no folder at ${dir}`);
const songIds = readdirSync(dir).filter((f) => f.endsWith('.song')).map((f) => f.slice(0, -5)).sort()
  .filter((id) => !onlySongs || onlySongs.includes(id));
if (!songIds.length) fail(`no songs to measure in ${dir}`);
const styles = onlyStyles ?? STYLES;

const table = tablePath ? readTable(tablePath) : {};
// The pairs a stopped run finished, for --resume; written next to the table after every song and
// deleted when a run finishes.
const progressPath = tablePath && `${tablePath}.progress.json`;
const done = new Set(resume && existsSync(progressPath) ? JSON.parse(readFileSync(progressPath, 'utf8')) : []);
if (write && !resume) rmSync(progressPath, { force: true });

const { openEdge } = await import('./cdp.mjs');
const { startServer } = await import('./server.mjs');
const server = await startServer();
const base = new URL(server.url).pathname;
/** Seconds one render may take before its browser is replaced; a long song renders in under two minutes. */
const RENDER_TIMEOUT = Number(process.env.SONG_LEVELS_TIMEOUT) || 300;
const TRIES = Math.max(1, Number(process.env.SONG_LEVELS_TRIES) || 2);
let page;
async function freshPage() {
  await page?.close().catch(() => {});
  page = undefined;
  page = await openEdge();
  await page.goto(server.url, 2500);
}

/** Renders one song in one style with `trims` (its current row) and returns { lufs, style }. */
function measure(text, style, trims) {
  return page.ev(`(async () => { try {
    const { parseSong, buildTimeline, Engine } = await import(${JSON.stringify(`${base}src/index.ts`)});
    const gatedLoudness = ${gatedLoudness.toString()};
    const parsed = parseSong(${JSON.stringify(text)});
    if (!parsed.ok) return { error: parsed.errors[0] };
    const style = ${JSON.stringify(style)} === 'home' ? parsed.song.meta.style : ${JSON.stringify(style)};
    const trim = ${JSON.stringify(trims)}[style] ?? 0;
    const rate = 22050, duration = buildTimeline(parsed.song).duration + 2;
    const ctx = new OfflineAudioContext(2, Math.ceil(duration * rate), rate);
    // The engine plays into a K-weighting pair per channel (BS.1770: +4 dB shelf above about
    // 1.7 kHz, high-pass below about 40 Hz) before the destination.
    const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
    for (const c of [0, 1]) {
      const shelf = ctx.createBiquadFilter(); shelf.type = 'highshelf'; shelf.frequency.value = 1681.97; shelf.gain.value = 4;
      const high = ctx.createBiquadFilter(); high.type = 'highpass'; high.frequency.value = 38.13; high.Q.value = 20 * Math.log10(0.5); // Web Audio reads this in dB, not linear
      split.connect(shelf, c); shelf.connect(high); high.connect(merge, 0, c);
    }
    merge.connect(ctx.destination);
    const engine = new Engine(ctx, { destination: split, meters: false });
    engine.load(parsed.song); engine.setStyle(style); engine.setTrim(trim, true);
    await engine.ready();
    engine.bookOffline(ctx);
    const buf = await ctx.startRendering();
    engine.dispose();
    const l = buf.getChannelData(0), r = buf.getChannelData(1);
    // BS.1770 sums the channels' mean squares: one signal whose square is l^2 + r^2.
    const both = new Float32Array(l.length);
    for (let i = 0; i < l.length; i += 1) both[i] = Math.sqrt(l[i] * l[i] + r[i] * r[i]);
    return { lufs: gatedLoudness(both, 0, both.length, rate), style, trim };
  } catch (error) { return { error: String(error) }; } })()`);
}

/** One render with a deadline; a hang, a vanished page or a browser error gets a fresh browser. */
async function measureWithRetry(id, text, style, trims) {
  for (let tries = 1; ; tries += 1) {
    let timer;
    let result;
    try {
      if (!page) await freshPage();
      // unref'd, so a finished run exits at once instead of waiting out the last render's timer.
      const deadline = new Promise((done) => { timer = setTimeout(() => done(null), RENDER_TIMEOUT * 1000); timer.unref(); });
      result = await Promise.race([measure(text, style, trims), deadline]);
    } catch (error) {
      result = { error: String(error), browser: true };
    } finally {
      clearTimeout(timer);
    }
    if (result && !result.browser && (result.error || Number.isFinite(result.lufs))) return result;
    const why = result ? result.error : `no result in ${RENDER_TIMEOUT} s`;
    if (tries >= TRIES) return { error: why };
    console.log(`${id} in ${style}: ${why}; retrying in a fresh browser (${tries + 1} of ${TRIES})`);
    await page?.close().catch(() => {});
    page = undefined;
  }
}

const sign = (db) => `${db >= 0 ? '+' : ''}${db}`;
let failed = false;
try {
  for (const id of songIds) {
    const text = readFileSync(resolve(dir, `${id}.song`), 'utf8');
    const row = {};
    for (const style of styles) {
      if (done.has(`${id} ${style}`)) continue;
      const result = await measureWithRetry(id, text, style, table[id] ?? {});
      if (result.error) {
        console.error(`${id} in ${style}: ${result.error}`);
        failed = true;
        continue;
      }
      // gatedLoudness gives -120 for silence: a song with nothing to measure keeps its trim.
      if (!(result.lufs > -70)) {
        console.log(`${id.padEnd(30)} ${result.style.padEnd(11)} silent; trim left at ${sign(result.trim)} dB`);
        continue;
      }
      const trim = nextTrim(result.trim, result.lufs, target);
      row[result.style] = trim;
      (table[id] ??= {})[result.style] = trim;
      console.log(`${id.padEnd(30)} ${result.style.padEnd(11)} ${result.lufs.toFixed(1).padStart(6)} LUFS at trim ${sign(result.trim)} → trim ${sign(trim)} dB`);
      done.add(`${id} ${style}`);
    }
    // Saved after every song, so a stopped run keeps what it measured and --resume starts after it.
    if (write) {
      if (Object.keys(row).length) writeTable(tablePath, { [id]: row }, target);
      writeFileSync(progressPath, JSON.stringify([...done]));
    }
  }
  if (write) {
    if (!failed) rmSync(progressPath, { force: true });
    console.log(`wrote ${tablePath}`);
  }
} finally {
  await page?.close().catch(() => {});
  await server.close();
}
if (failed) {
  console.error(write ? 'some renders failed; rerun with --resume to retry them' : 'some renders failed');
  process.exitCode = 1;
}
