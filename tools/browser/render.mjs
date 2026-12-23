// Renders one song to an audio file: the real Engine and default master chain in an
// OfflineAudioContext, levelled to a target loudness (-14 LUFS by default) through the song's trim,
// as `song-levels` does for a whole library. MP3 needs ffmpeg; without it the result is a WAV.
//   toneweft render <song> [--out <file.mp3|file.wav>] [--style <id>] [--target -14]
// A `loop:` header is ignored: the song plays once, straight through, with 3 s for the tail.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { gatedLoudness } from './gated-loudness.mjs';
import { ffmpegArgs, parseRenderArgs, wavPath } from './render-options.mjs';
import { nextTrim } from './song-levels-table.mjs';

function fail(message, code = 1) {
  console.error(`toneweft render: ${message}`);
  process.exit(code);
}

let options;
try {
  options = parseRenderArgs(process.argv.slice(2));
} catch (error) {
  fail(error.message, 2);
}
const { song, out, format, style, target } = options;
if (!existsSync(song)) fail(`no song at ${song}`);

/** Seconds one render may take. */
const TIMEOUT = Number(process.env.RENDER_TIMEOUT) || 600;
/** The level is measured on a half-rate render, about twice as fast, then set on the real one. */
const MEASURE_RATE = 22050;
const FILE_RATE = 44100;
/** The master compresses, so a trim can land off target; past this many LU the song is rendered again. */
const CLOSE_ENOUGH = 1;
/** Milliseconds between progress lines, so a long render does not look stuck. */
const PROGRESS_MS = 10_000;
/** Bytes of WAV fetched from the page at a time. */
const CHUNK = 6_000_000;

const { openEdge } = await import('./cdp.mjs');
const { startServer } = await import('./server.mjs');

/** Renders in the page at `rate` with `trim` and keeps the WAV there; returns its loudness, peak, size and tags. */
function renderInPage(page, base, text, trim, rate) {
  return page.ev(`(async () => { try {
    const { parseSong, buildTimeline, encodeWav, Engine } = await import(${JSON.stringify(`${base}src/index.ts`)});
    const gatedLoudness = ${gatedLoudness.toString()};
    const parsed = parseSong(${JSON.stringify(text)});
    if (!parsed.ok) return { error: parsed.errors.join('\\n') };
    const { title, composer, arranger, year, style: home } = parsed.song.meta;
    const style = ${JSON.stringify(style)} ?? home;
    const rate = ${rate};
    window.__progress = 0;
    const ctx = new OfflineAudioContext(2, Math.ceil((buildTimeline(parsed.song).duration + 3) * rate), rate);
    const engine = new Engine(ctx, { meters: false });
    engine.load(parsed.song);
    engine.setStyle(style);
    engine.setTrim(${trim}, true);
    await engine.ready();
    engine.bookOffline(ctx, (fraction) => { window.__progress = fraction; });
    const buffer = await ctx.startRendering();
    engine.dispose();

    // Loudness as BS.1770 defines it: K-weight each channel, then sum their mean squares.
    const weigh = new OfflineAudioContext(2, buffer.length, rate);
    const source = weigh.createBufferSource(); source.buffer = buffer;
    const shelf = weigh.createBiquadFilter(); shelf.type = 'highshelf'; shelf.frequency.value = 1681.97; shelf.gain.value = 4;
    const high = weigh.createBiquadFilter(); high.type = 'highpass'; high.frequency.value = 38.13;
    high.Q.value = 20 * Math.log10(0.5); // Web Audio reads a high-pass Q in dB; the standard's 0.5 is linear.
    source.connect(shelf); shelf.connect(high); high.connect(weigh.destination); source.start();
    const weighted = await weigh.startRendering();
    const l = weighted.getChannelData(0), r = weighted.getChannelData(1);
    const both = new Float32Array(l.length);
    for (let i = 0; i < l.length; i += 1) both[i] = Math.sqrt(l[i] * l[i] + r[i] * r[i]);

    const channels = [buffer.getChannelData(0), buffer.getChannelData(1)];
    let peak = 0;
    for (const data of channels) for (const x of data) peak = Math.max(peak, Math.abs(x));
    window.__wav = new Uint8Array(encodeWav(channels, rate));
    return {
      lufs: gatedLoudness(both, 0, both.length, rate), peak, bytes: window.__wav.length,
      seconds: buffer.duration, style, meta: { title, composer, arranger, year },
    };
  } catch (error) { return { error: String(error && error.stack || error) }; } })()`);
}

/** One render with progress lines and a deadline; throws when it fails. */
async function render(page, base, text, trim, rate, label) {
  console.log(`${label}...`);
  const started = Date.now();
  const progress = setInterval(async () => {
    const fraction = await page.ev('window.__progress');
    if (fraction > 0) console.log(`  ${Math.round(fraction * 100)}% after ${Math.round((Date.now() - started) / 1000)} s`);
  }, PROGRESS_MS);
  let timer;
  const deadline = new Promise((done) => {
    timer = setTimeout(() => done({ error: `no result in ${TIMEOUT} s (RENDER_TIMEOUT raises it)` }), TIMEOUT * 1000);
  });
  const result = await Promise.race([renderInPage(page, base, text, trim, rate), deadline]);
  clearInterval(progress);
  clearTimeout(timer);
  if (!result) throw new Error('the browser stopped during the render');
  if (result.error) throw new Error(result.error);
  if (!(result.lufs > -70)) throw new Error('the song renders as silence');
  return result;
}

/** Copies the finished WAV out of the page. */
async function fetchWav(page, bytes) {
  const parts = [];
  for (let from = 0; from < bytes; from += CHUNK) {
    const part = await page.ev(`new Promise((done, failed) => {
      const reader = new FileReader();
      reader.onload = () => done(reader.result.slice(reader.result.indexOf(',') + 1));
      reader.onerror = () => failed(reader.error);
      reader.readAsDataURL(new Blob([window.__wav.subarray(${from}, ${from + CHUNK})]));
    })`);
    if (typeof part !== 'string') throw new Error('the browser stopped before the audio was copied');
    parts.push(Buffer.from(part, 'base64'));
  }
  const wav = Buffer.concat(parts);
  if (wav.length !== bytes) throw new Error(`copied ${wav.length} of ${bytes} bytes from the browser`);
  return wav;
}

let server;
let page;
try {
  const text = readFileSync(song, 'utf8');
  server = await startServer();
  page = await openEdge();
  await page.goto(server.url, 1500);
  const base = new URL(server.url).pathname;

  const measured = await render(page, base, text, 0, MEASURE_RATE, 'Measuring loudness');
  let trim = nextTrim(0, measured.lufs, target);
  let result = await render(page, base, text, trim, FILE_RATE, 'Rendering');
  if (Math.abs(result.lufs - target) > CLOSE_ENOUGH && nextTrim(trim, result.lufs, target) !== trim) {
    trim = nextTrim(trim, result.lufs, target);
    result = await render(page, base, text, trim, FILE_RATE, 'Correcting the level');
  }

  const wav = await fetchWav(page, result.bytes);
  mkdirSync(dirname(out), { recursive: true });
  let saved = out;
  if (format === 'mp3') {
    const run = spawnSync('ffmpeg', ffmpegArgs(result.meta, out), { input: wav, stdio: ['pipe', 'ignore', 'pipe'] });
    if (run.error || run.status !== 0) {
      const why = run.error?.code === 'ENOENT' ? 'ffmpeg is not installed' : `ffmpeg failed: ${run.error?.message ?? run.stderr}`.trim();
      saved = wavPath(out);
      console.error(`toneweft render: no MP3 written, ${why}. Saving a WAV instead.`);
    }
  }
  if (saved !== out || format === 'wav') writeFileSync(saved, wav);

  const time = `${Math.floor(result.seconds / 60)}:${String(Math.floor(result.seconds % 60)).padStart(2, '0')}`;
  const peak = (20 * Math.log10(result.peak)).toFixed(1);
  console.log(`${result.meta.title}, ${result.style}, ${time}, ${result.lufs.toFixed(1)} LUFS, peak ${peak} dBFS, ${(statSync(saved).size / 1e6).toFixed(1)} MB`);
  console.log(`Saved: ${saved}`);
} catch (error) {
  console.error(`toneweft render: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await page?.close().catch(() => {});
  await server?.close();
}
