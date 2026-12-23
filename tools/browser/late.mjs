// Late-note check: seeks and changes styles while playing, and records how far ahead every sound is
// booked. A note booked for now or the past starts without its attack and clicks, so "late" should
// be 0 and "min" (seconds) above 0.
// It starts its own Vite server on a free port, plays examples/demo.song in headless Chromium, and
// stops both when done.
//   npm run check:late
import { openEdge, sleep } from './cdp.mjs';
import { startServer } from './server.mjs';

const server = await startServer();
let b;
try {
  b = await openEdge();
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    window.__late = { n: 0, late: 0, min: 1 };
    // AudioBufferSourceNode has its own start(), so hook it too, or buffer playback (strings,
    // noise) goes unchecked. A bare start() (looped beds that fade in from silence) is not a note.
    for (const proto of [AudioScheduledSourceNode.prototype, AudioBufferSourceNode.prototype]) {
      const start = proto.start;
      proto.start = function (when, ...rest) {
        if (when !== undefined) {
          const lead = when - this.context.currentTime;
          const s = window.__late; s.n++; if (lead < 0) s.late++; if (lead < s.min) s.min = lead;
        }
        return start.call(this, when, ...rest);
      };
    }
  })()` });
  await b.goto(server.url, 2500);
  const base = new URL(server.url).pathname;
  const setup = await b.ev(`(async () => {
    try {
      const { parseSong } = await import(${JSON.stringify(base + 'src/music/song.ts')});
      const { Engine } = await import(${JSON.stringify(base + 'src/audio/engine.ts')});
      const { STYLES } = await import(${JSON.stringify(base + 'src/music/roles.ts')});
      const demoModule = await import(${JSON.stringify(base + 'examples/demo.song?raw')});
      const featuresModule = await import(${JSON.stringify(base + 'tests/fixtures/features.song?raw')});
      const demo = parseSong(demoModule.default);
      const features = parseSong(featuresModule.default);
      if (!demo.ok) return { error: demo.errors.slice(0, 5).join('\\n') };
      if (!features.ok) return { error: features.errors.slice(0, 5).join('\\n') };
      const ctx = new AudioContext();
      if (ctx.state === 'suspended') await ctx.resume();
      const engine = new Engine(ctx);
      engine.load(demo.song);
      engine.play();
      window.__tw = {
        ctx, engine, demo: demo.song, features: features.song,
        styles: STYLES.filter((id) => id !== engine.style).slice(0, 4),
      };
      return { state: ctx.state, style: engine.style };
    } catch (e) { return { error: String(e && e.stack || e) }; }
  })()`);
  if (setup?.error) throw new Error(setup.error);
  await sleep(1500);
  await b.ev('window.__late = { n: 0, late: 0, min: 1 }');
  for (const fraction of [0.3, 0.6, 0.47, 0.8, 0.2]) {
    await b.ev(`window.__tw.engine.seek(window.__tw.engine.duration * ${fraction})`);
    await sleep(600);
  }
  for (let i = 0; i < 4; i += 1) {
    await b.ev(`window.__tw.engine.setStyle(window.__tw.styles[${i}])`);
    await sleep(800);
  }
  await b.ev('window.__tw.engine.load(window.__tw.features); window.__tw.engine.play()');
  await sleep(800);
  await b.ev('window.__tw.engine.load(window.__tw.demo); window.__tw.engine.play()');
  await sleep(800);
  const late = await b.ev('window.__late');
  console.log(JSON.stringify(late));
  process.exitCode = late.late === 0 && late.n > 0 ? 0 : 1;
} catch (error) {
  console.error('late failed:', error);
  process.exitCode = 1;
} finally {
  await b?.close().catch(() => {});
  await server.close();
}
