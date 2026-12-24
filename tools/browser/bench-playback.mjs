// Playback benchmark (offline work): renders the fixture songs in tools/bench/fixtures/ through the
// real Engine in an OfflineAudioContext and records wall time and load numbers. This measures CPU
// work per audio second, not live audio-thread deadlines (see docs/benchmarking.md); use
// bench:realtime and the target page for live render-capacity/underrun checks.
//   npm run bench:playback -- [--runs N] [--only a,b] [--json file] [--compare baseline.json]
//                            [--threshold PERCENT]
// --runs defaults to 3 (median reported); the first render is a warm-up and is not recorded.
// --json writes the full result as JSON (usable as a baseline with --compare). --compare fails
// (exit 1) when a fixture's cost relative to the synth-5 control regresses by more than --threshold
// percent (default 15), since absolute times vary between machines.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openEdge } from './cdp.mjs';
import { startServer } from './server.mjs';

const root = resolve(import.meta.dirname, '../..');
const fixtureDir = join(root, 'tools/bench/fixtures');
const ORDER = ['rest', 'guitar-1', 'guitar-5', 'piano-1', 'piano-5', 'carol-5', 'synth-5'];

function fail(message) {
  console.error(`toneweft bench:playback: ${message}`);
  process.exit(2);
}

const options = { runs: 3, threshold: 15, only: null, json: null, compare: null };
{
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) fail(`${arg} needs a value`);
      i += 1;
      return next;
    };
    if (arg === '--runs') options.runs = Number(value());
    else if (arg === '--only') options.only = value().split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg === '--json') options.json = value();
    else if (arg === '--compare') options.compare = value();
    else if (arg === '--threshold') options.threshold = Number(value());
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: npm run bench:playback -- [--runs N] [--only a,b] [--json file] [--compare baseline.json] [--threshold PERCENT]');
      process.exit(0);
    } else fail(`unknown option ${arg}`);
  }
}
if (!Number.isInteger(options.runs) || options.runs < 1 || options.runs > 20) fail('--runs must be an integer from 1 to 20');
if (!(options.threshold >= 0)) fail('--threshold must be a number >= 0');

const available = new Set(readdirSync(fixtureDir).filter((file) => file.endsWith('.song')).map((file) => file.slice(0, -5)));
let names = ORDER.filter((name) => available.has(name));
const other = [...available].filter((name) => !ORDER.includes(name)).sort();
names = [...names, ...other];
if (options.only) {
  const unknown = options.only.filter((name) => !available.has(name));
  if (unknown.length) fail(`unknown fixture(s): ${unknown.join(', ')}`);
  names = names.filter((name) => options.only.includes(name));
} else if (!names.includes('synth-5')) {
  names.push('synth-5');
}
if (!names.length) fail(`no fixtures in ${fixtureDir}`);
const fixtures = names.map((name) => ({
  name,
  text: readFileSync(join(fixtureDir, `${name}.song`), 'utf8'),
}));

const server = await startServer();
let browser;
try {
  browser = await openEdge();
  await browser.goto(server.url, 1500);
  const base = new URL(server.url).pathname;
  const result = await browser.ev(`(async () => {
    try {
      const { parseSong } = await import(${JSON.stringify(base + 'src/music/song.ts')});
      const { buildTimeline } = await import(${JSON.stringify(base + 'src/music/timing.ts')});
      const { Engine } = await import(${JSON.stringify(base + 'src/audio/engine.ts')});
      const { songLoad } = await import(${JSON.stringify(base + 'tools/analysis/report.ts')});
      const fixtures = ${JSON.stringify(fixtures)};
      const runs = ${options.runs};
      const TAIL_SECONDS = 2;
      const RATE = 44100;
      const parsed = fixtures.map((f) => {
        const result = parseSong(f.text);
        if (!result.ok) throw new Error(f.name + ': ' + result.errors.join('; '));
        return { name: f.name, song: result.song };
      });
      async function renderOnce(song) {
        const timeline = buildTimeline(song);
        const seconds = timeline.duration + TAIL_SECONDS;
        const ctx = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE);
        const engine = new Engine(ctx);
        engine.load(song);
        engine.setStyle(song.meta.style);
        await engine.ready();
        const booked = engine.bookOffline(ctx);
        const started = performance.now();
        await Promise.all([ctx.startRendering(), booked]);
        const ms = performance.now() - started;
        engine.dispose();
        return { ms, seconds };
      }
      const warm = parsed.find((f) => f.name === 'guitar-1') ?? parsed[0];
      await renderOnce(warm.song);
      const out = {};
      for (const { name, song } of parsed) {
        const timeline = buildTimeline(song);
        const load = songLoad(song);
        const seconds = timeline.duration + TAIL_SECONDS;
        const times = [];
        for (let i = 0; i < runs; i += 1) times.push((await renderOnce(song)).ms);
        const sorted = [...times].sort((a, b) => a - b);
        const median = sorted.length % 2
          ? sorted[(sorted.length - 1) / 2]
          : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
        out[name] = {
          audioSeconds: Number(timeline.duration.toFixed(3)),
          renderedSeconds: Number(seconds.toFixed(3)),
          runsMs: times.map((v) => Number(v.toFixed(1))),
          medianMs: Number(median.toFixed(1)),
          minMs: Number(sorted[0].toFixed(1)),
          msPerAudioSecond: Number((median / seconds).toFixed(1)),
          realtimeFactor: Number((seconds / (median / 1000)).toFixed(2)),
          load: { mean: Number(load.mean.toFixed(1)), peak: load.peak, measuredTracks: load.measuredTracks },
        };
      }
      return { userAgent: navigator.userAgent, sampleRate: RATE, tailSeconds: TAIL_SECONDS, fixtures: out };
    } catch (error) {
      return { error: String((error && error.stack) || error) };
    }
  })()`);
  if (!result || result.error) throw new Error(result ? result.error : 'the browser returned no result');

  const synth = result.fixtures['synth-5'];
  const synthMedian = synth?.medianMs;
  for (const entry of Object.values(result.fixtures)) {
    entry.ratioToSynth = synthMedian && entry !== synth ? Number((entry.medianMs / synthMedian).toFixed(2)) : null;
  }

  let baseline = null;
  if (options.compare) {
    const baselinePath = resolve(options.compare);
    if (!existsSync(baselinePath)) fail(`baseline not found: ${baselinePath}`);
    try {
      baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
    } catch (error) {
      fail(`cannot read baseline ${baselinePath}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const rows = names.map((name) => {
    const entry = result.fixtures[name];
    const before = baseline?.fixtures?.[name]?.ratioToSynth;
    const delta = typeof before === 'number' && typeof entry.ratioToSynth === 'number' && before > 0
      ? ((entry.ratioToSynth - before) / before) * 100
      : null;
    return { name, entry, before, delta };
  });

  console.log(`offscreen render benchmark (${options.runs} run${options.runs === 1 ? '' : 's'}, median; includes ${result.tailSeconds}s tail)`);
  console.log('fixture    tracks  load mean/peak   audio s  median ms  ms/audio s  × realtime  vs synth-5  vs baseline');
  for (const { name, entry, before, delta } of rows) {
    const loadText = `${String(entry.load.mean).padStart(5)}/${String(entry.load.peak).padEnd(3)}`;
    const ratioText = entry.ratioToSynth === null ? '—' : `${entry.ratioToSynth.toFixed(2)}×`;
    const deltaText = delta === null ? '—' : `${delta >= 0 ? '+' : ''}${delta.toFixed(0)}%`;
    console.log(
      `${name.padEnd(11)} ${String(entry.load.measuredTracks).padStart(6)}  ${loadText.padEnd(15)} ` +
        `${entry.audioSeconds.toFixed(1).padStart(7)}  ${entry.medianMs.toFixed(0).padStart(9)}  ` +
        `${entry.msPerAudioSecond.toFixed(0).padStart(10)}  ${entry.realtimeFactor.toFixed(2).padStart(10)}  ` +
        `${ratioText.padStart(10)}  ${deltaText.padStart(11)}`,
    );
  }

  if (options.json) {
    const jsonPath = resolve(options.json);
    const payload = {
      version: 1,
      generatedAt: new Date().toISOString(),
      runs: options.runs,
      sampleRate: result.sampleRate,
      tailSeconds: result.tailSeconds,
      userAgent: result.userAgent,
      fixtures: result.fixtures,
    };
    writeFileSync(jsonPath, `${JSON.stringify(payload, null, 2)}\n`);
    console.log(`wrote ${jsonPath}`);
  }

  if (baseline) {
    const gated = rows.filter(({ entry }) => entry.load.measuredTracks > 0);
    const regressions = gated.filter(({ delta }) => delta !== null && delta > options.threshold);
    for (const { name, delta } of regressions) {
      console.error(`REGRESSION ${name}: ${delta >= 0 ? '+' : ''}${delta.toFixed(0)}% vs baseline (threshold ${options.threshold}%)`);
    }
    const unchecked = gated.filter(({ entry }) => entry.ratioToSynth === null && names.includes('synth-5') && entry.load.measuredTracks > 0);
    if (regressions.length) process.exitCode = 1;
    else console.log(`ok: no measured fixture regressed more than ${options.threshold}% vs baseline`);
    void unchecked;
  }
} finally {
  await browser?.close().catch(() => {});
  await server.close();
}
