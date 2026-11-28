// Stall check: plays a busy song, blocks the main thread for 1.5 s (like a long task or a throttled
// background timer), and counts sounds booked in the past afterwards. Only notes up to 0.3 s late
// may play late ("min" no lower than -0.3); the rest of the gap is skipped, so there is no burst.
// "n" shows booking carried on after the stall.
// It starts its own Vite server on a free port, plays examples/demo.song in headless Chromium, and
// stops both when done.
//   npm run check:stall
import { openEdge, sleep } from './cdp.mjs';
import { startServer } from './server.mjs';

const server = await startServer();
let b;
try {
  b = await openEdge();
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    window.__late = { n: 0, late: 0, min: 1 };
    const start = AudioScheduledSourceNode.prototype.start;
    AudioScheduledSourceNode.prototype.start = function (when = 0, ...rest) {
      const lead = when - this.context.currentTime;
      const s = window.__late; s.n++; if (lead < 0) s.late++; if (lead < s.min) s.min = lead;
      return start.call(this, when, ...rest);
    };
  })()` });
  await b.goto(server.url, 2500);
  const base = new URL(server.url).pathname;
  const setup = await b.ev(`(async () => {
    try {
      const { parseSong } = await import(${JSON.stringify(base + 'src/music/song.ts')});
      const { Engine } = await import(${JSON.stringify(base + 'src/audio/engine.ts')});
      const demoModule = await import(${JSON.stringify(base + 'examples/demo.song?raw')});
      const parsed = parseSong(demoModule.default);
      if (!parsed.ok) return { error: parsed.errors.slice(0, 5).join('\\n') };
      const ctx = new AudioContext();
      if (ctx.state === 'suspended') await ctx.resume();
      const engine = new Engine(ctx);
      engine.load(parsed.song);
      engine.play();
      window.__tw = { ctx, engine };
      return { state: ctx.state };
    } catch (e) { return { error: String(e && e.stack || e) }; }
  })()`);
  if (setup?.error) throw new Error(setup.error);
  await sleep(2000);
  await b.ev('window.__late = { n: 0, late: 0, min: 1 }');
  await b.ev('(() => { const t = performance.now(); while (performance.now() - t < 1500) {} })()');
  await sleep(1000);
  const late = await b.ev('window.__late');
  console.log(JSON.stringify(late));
  process.exitCode = late.min >= -0.3 && late.n > 0 ? 0 : 1;
} catch (error) {
  console.error('stall failed:', error);
  process.exitCode = 1;
} finally {
  await b?.close().catch(() => {});
  await server.close();
}
