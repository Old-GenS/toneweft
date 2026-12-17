// Playback benchmark (real time): plays a fixture in a live AudioContext through the real Engine
// and reports live signals: CPU used by the browser process tree (Linux /proc), main-thread rAF
// jank, audio clock vs wall clock, and Chrome's WebAudio callback-interval variance (CDP
// WebAudio.getRealtimeData). CDP's renderCapacity value is recorded for reference but is not used
// as a gate: in headless Chromium it did not scale with added worklet load.
//   npm run bench:realtime -- [--fixture carol-5] [--seconds 12] [--interval 250] [--json file]
// This measures live playback on this machine; it cannot reproduce Windows DPC latency — run
// bench:target (and/or DevTools > Web Audio) on the target machine for that. See docs/benchmarking.md.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openEdge, sleep } from './cdp.mjs';
import { startServer } from './server.mjs';

const root = resolve(import.meta.dirname, '../..');
const options = { fixture: 'carol-5', seconds: 12, interval: 250, json: null };

function fail(message) {
  console.error(`toneweft bench:realtime: ${message}`);
  process.exit(2);
}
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
    if (arg === '--fixture') options.fixture = value();
    else if (arg === '--seconds') options.seconds = Number(value());
    else if (arg === '--interval') options.interval = Number(value());
    else if (arg === '--json') options.json = value();
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: npm run bench:realtime -- [--fixture carol-5] [--seconds 12] [--interval 250] [--json file]');
      process.exit(0);
    } else fail(`unknown option ${arg}`);
  }
}
if (!(options.seconds > 0 && options.seconds <= 300)) fail('--seconds must be between 0 and 300');
if (!(options.interval >= 50)) fail('--interval must be at least 50 ms');
const fixturePath = join(root, 'tools/bench/fixtures', `${options.fixture}.song`);
let songText;
try {
  songText = readFileSync(fixturePath, 'utf8');
} catch {
  fail(`fixture not found: ${fixturePath}`);
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const median = (xs) => {
  if (!xs.length) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
};
const round = (v, digits = 3) => (Number.isFinite(v) ? Number(v.toFixed(digits)) : null);

/** CPU clock ticks per second on Linux; used to turn /proc stat ticks into seconds. */
const CPU_TICKS_PER_SECOND = 100;

/** Reads utime+stime (+ reaped children) and ppid for one pid from /proc/<pid>/stat. */
function readProcStat(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const afterName = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    // afterName[0] is field 3 (state); ppid is field 4, utime/stime 14/15, cutime/cstime 16/17.
    return {
      ppid: Number(afterName[1]),
      ticks: Number(afterName[11]) + Number(afterName[12]) + Number(afterName[13]) + Number(afterName[14]),
    };
  } catch {
    return null;
  }
}

/** Sums CPU ticks for the browser process and every descendant (Linux only; null elsewhere). */
function browserCpuTicks(rootPid) {
  if (process.platform !== 'linux' || !rootPid) return null;
  const entries = new Map();
  let names;
  try {
    names = readdirSync('/proc');
  } catch {
    return null;
  }
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    const stat = readProcStat(Number(name));
    if (stat) entries.set(Number(name), stat);
  }
  const children = new Map();
  for (const [pid, stat] of entries) {
    if (!children.has(stat.ppid)) children.set(stat.ppid, []);
    children.get(stat.ppid).push(pid);
  }
  let total = 0;
  const stack = [rootPid];
  const seen = new Set();
  while (stack.length) {
    const pid = stack.pop();
    if (seen.has(pid)) continue;
    seen.add(pid);
    total += entries.get(pid)?.ticks ?? readProcStat(pid)?.ticks ?? 0;
    for (const child of children.get(pid) ?? []) stack.push(child);
  }
  return total;
}

const server = await startServer();
let browser;
try {
  browser = await openEdge();
  await browser.goto(server.url, 1500);
  const base = new URL(server.url).pathname;

  let contextId = null;
  browser.onEvent((msg) => {
    if (msg.method === 'WebAudio.contextCreated' && !contextId) {
      contextId = msg.params?.context?.contextId ?? msg.params?.contextId ?? null;
    }
  });
  const enabled = await browser.send('WebAudio.enable');
  if (enabled.error) throw new Error(`WebAudio.enable failed: ${enabled.error.message}`);

  const setup = await browser.ev(`(async () => {
    try {
      const { parseSong } = await import(${JSON.stringify(base + 'src/music/song.ts')});
      const { Engine } = await import(${JSON.stringify(base + 'src/audio/engine.ts')});
      const parsed = parseSong(${JSON.stringify(songText)});
      if (!parsed.ok) throw new Error(parsed.errors.join('; '));
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      await ctx.resume();
      const engine = new Engine(ctx);
      engine.load(parsed.song);
      engine.setStyle(parsed.song.meta.style);
      await engine.ready();
      window.__bench = { ctx, engine, raf: { last: 0, maxGap: 0, frames: 0 } };
      const step = (now) => {
        if (window.__bench.raf.last) {
          const gap = now - window.__bench.raf.last;
          if (gap > window.__bench.raf.maxGap) window.__bench.raf.maxGap = gap;
        }
        window.__bench.raf.last = now;
        window.__bench.raf.frames += 1;
        window.__bench.rafId = requestAnimationFrame(step);
      };
      window.__bench.rafId = requestAnimationFrame(step);
      return {
        state: ctx.state,
        sampleRate: ctx.sampleRate,
        baseLatency: ctx.baseLatency ?? null,
        outputLatency: ctx.outputLatency ?? null,
        duration: engine.duration,
        loop: parsed.song.meta.loop ?? null,
      };
    } catch (error) {
      return { error: String((error && error.stack) || error) };
    }
  })()`);
  if (!setup || setup.error) throw new Error(`setup failed: ${setup ? setup.error : 'no result'}`);
  for (let i = 0; i < 20 && !contextId; i += 1) await sleep(50);
  if (!contextId) throw new Error('no WebAudio context id from CDP');

  await browser.ev(`(() => {
    const { engine } = window.__bench;
    engine.play();
    return true;
  })()`);
  await sleep(700); // let START_LEAD pass and the song get going

  const cpuStartTicks = browserCpuTicks(browser.pid);
  const cpuStartWall = performance.now();
  const samples = [];
  const startedAt = performance.now();
  while (performance.now() - startedAt < options.seconds * 1000) {
    const response = await browser.send('WebAudio.getRealtimeData', { contextId });
    const data = response?.result?.realtimeData;
    const wallMs = performance.now() - startedAt;
    if (data) {
      samples.push({
        wallMs,
        currentTime: data.currentTime,
        renderCapacity: data.renderCapacity,
        callbackIntervalMean: data.callbackIntervalMean,
        callbackIntervalVariance: data.callbackIntervalVariance,
      });
    }
    await sleep(options.interval);
  }

  const cpuEndTicks = browserCpuTicks(browser.pid);
  const cpuEndWall = performance.now();
  const tail = await browser.ev(`(() => {
    const { ctx, engine } = window.__bench;
    const out = {
      currentTime: ctx.currentTime,
      state: ctx.state,
      rafMaxGapMs: window.__bench.raf.maxGap,
      rafFrames: window.__bench.raf.frames,
    };
    try { out.outputTimestamp = ctx.getOutputTimestamp ? ctx.getOutputTimestamp() : null; } catch {}
    try { engine.dispose(); } catch {}
    ctx.close().catch(() => {});
    return out;
  })()`);

  const rc = samples.map((s) => s.renderCapacity).filter(Number.isFinite);
  const varValues = samples.map((s) => s.callbackIntervalVariance).filter(Number.isFinite);
  const intervalValues = samples.map((s) => s.callbackIntervalMean).filter(Number.isFinite);
  const wallSeconds = (performance.now() - startedAt) / 1000;
  const audioSeconds = samples.length > 1 ? samples[samples.length - 1].currentTime - samples[0].currentTime : 0;
  const cpuSeconds = cpuStartTicks !== null && cpuEndTicks !== null
    ? (cpuEndTicks - cpuStartTicks) / CPU_TICKS_PER_SECOND
    : null;
  const cpuWall = (cpuEndWall - cpuStartWall) / 1000;
  const summary = {
    fixture: options.fixture,
    seconds: options.seconds,
    intervalMs: options.interval,
    sampleCount: samples.length,
    context: setup,
    browserCpu: {
      cpuSeconds: round(cpuSeconds),
      wallSeconds: round(cpuWall),
      coresUsed: cpuSeconds !== null && cpuWall > 0 ? round(cpuSeconds / cpuWall, 3) : null,
      percentOfOneCore: cpuSeconds !== null && cpuWall > 0 ? round((cpuSeconds / cpuWall) * 100, 1) : null,
      note: process.platform === 'linux' ? 'whole browser process tree (main + audio + renderer)' : 'not available on this OS',
    },
    mainThread: {
      rafMaxGapMs: round(tail?.rafMaxGapMs, 1),
      rafFrames: tail?.rafFrames ?? null,
    },
    audioClock: {
      audioSeconds: round(audioSeconds),
      wallSeconds: round(wallSeconds),
      clockRatio: wallSeconds > 0 ? round(audioSeconds / wallSeconds, 4) : null,
      finalCurrentTime: round(tail?.currentTime),
    },
    cdp: {
      renderCapacityMean: round(mean(rc)),
      renderCapacityMedian: round(median(rc)),
      renderCapacityMax: round(rc.length ? Math.max(...rc) : null),
      renderCapacityLast: round(rc.length ? rc[rc.length - 1] : null),
      callbackIntervalMeanSeconds: round(mean(intervalValues), 5),
      callbackIntervalVarianceMean: round(mean(varValues), 8),
      callbackIntervalVarianceMax: round(varValues.length ? Math.max(...varValues) : null, 8),
      note: 'renderCapacity did not scale with added load in headless Chromium; use for reference only',
    },
    samples,
  };

  if (!rc.length) throw new Error('no realtime data came back; is WebAudio.getRealtimeData supported?');
  console.log(`live render benchmark: ${options.fixture} for ${options.seconds}s (${samples.length} samples)`);
  console.log(`Context: ${setup.state} · ${setup.sampleRate} Hz · baseLatency ${round(setup.baseLatency * 1000, 1)} ms · outputLatency ${round(setup.outputLatency * 1000, 1)} ms`);
  if (summary.browserCpu.coresUsed !== null) {
    console.log(`Browser CPU: ${summary.browserCpu.cpuSeconds}s CPU / ${summary.browserCpu.wallSeconds}s wall = ${summary.browserCpu.coresUsed} cores (${summary.browserCpu.percentOfOneCore}% of one core, whole process tree)`);
  } else {
    console.log(`Browser CPU: not available on ${process.platform}`);
  }
  console.log(`Main thread: worst rAF gap ${summary.mainThread.rafMaxGapMs} ms over ${summary.mainThread.rafFrames} frames`);
  console.log(`Audio clock: ${summary.audioClock.audioSeconds}s audio / ${summary.audioClock.wallSeconds}s wall (ratio ${summary.audioClock.clockRatio})`);
  console.log(`Callback interval: mean ${summary.cdp.callbackIntervalMeanSeconds}s · variance mean ${summary.cdp.callbackIntervalVarianceMean} · max ${summary.cdp.callbackIntervalVarianceMax}`);
  console.log(`CDP renderCapacity (reference only, unreliable in headless): mean ${summary.cdp.renderCapacityMean} · max ${summary.cdp.renderCapacityMax}`);

  if (options.json) {
    const jsonPath = resolve(options.json);
    writeFileSync(jsonPath, `${JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), ...summary }, null, 2)}\n`);
    console.log(`wrote ${jsonPath}`);
  }
} finally {
  await browser?.close().catch(() => {});
  await server.close();
}
