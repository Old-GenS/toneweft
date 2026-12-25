// Game API check: routes music through an injected node, plays a bar loop (set by setLoop() and by a
// song's loop: header), fades a boss layer off and on, and disposes the engine. Each sub-check gets a fresh AudioContext and Engine; the result
// is one JSON line per check and a final {"ok":true|false}.
// It starts its own Vite server on a free port, uses headless Chromium, and stops both when done.
//   npm run check:game-api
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
      const { Engine, renderSong } = await import(${JSON.stringify(base + 'src/audio/engine.ts')});
      const { bakeCue } = await import(${JSON.stringify(base + 'src/audio/bake.ts')});
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

      function songText(options) {
        const restBase = options && options.baseRest;
        const bars = [];
        for (let i = 0; i < 4; i += 1) bars.push(restBase ? '| r/1 |' : '| [C4 E4 G4]/1 |');
        const bossBars = [];
        for (let i = 0; i < 4; i += 1) bossBars.push('| C5/4 E5/4 G5/4 E5/4 |');
        return [
          'title: Game API check',
          'composer: original',
          'year: 2026',
          'source: original',
          'category: originals',
          'style: synthwave',
          'key: C major',
          'tempo: 240',
          'time: 4/4',
          ...(options && options.loopHeader ? ['loop: 2-3'] : []),
          '',
          'track base role=pad',
          ...bars,
          '',
          'track boss role=lead layer=boss',
          ...bossBars,
        ].join('\\n');
      }

      async function fresh(text, options) {
        const ctx = new AudioContext();
        if (ctx.state === 'suspended') await ctx.resume();
        const destination = ctx.createGain();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        destination.connect(analyser);
        analyser.connect(ctx.destination);
        const parsed = parseSong(text);
        if (!parsed.ok) throw new Error(parsed.errors.join('; '));
        const engine = new Engine(ctx, Object.assign({ destination: destination }, options || {}));
        engine.load(parsed.song);
        return { ctx, engine, analyser };
      }

      async function rmsWindow(analyser, ms) {
        const data = new Float32Array(analyser.fftSize);
        const end = performance.now() + ms;
        let max = 0;
        do {
          analyser.getFloatTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) sum += data[i] * data[i];
          max = Math.max(max, Math.sqrt(sum / data.length));
          await sleep(50);
        } while (performance.now() < end);
        return max;
      }

      async function routing() {
        const results = {};
        for (const masterChain of [true, false]) {
          const f = await fresh(songText(), { masterChain });
          window.__late = { n: 0, late: 0, min: 1 };
          f.engine.play();
          await sleep(1000);
          results[masterChain ? 'masterRms' : 'directRms'] = await rmsWindow(f.analyser, 500);
          f.engine.dispose();
          await f.ctx.close();
        }
        const pass = results.masterRms > 0.001 && results.directRms > 0.001;
        return { check: 'routing', pass, masterRms: results.masterRms, directRms: results.directRms };
      }

      async function loop() {
        const f = await fresh(songText());
        window.__late = { n: 0, late: 0, min: 1 };
        let ended = false;
        f.engine.onEnded = () => { ended = true; };
        f.engine.setLoop({ fromBar: 2, toBar: 3 });
        f.engine.play();
        await sleep(5500);
        const result = {
          check: 'loop',
          playing: f.engine.playing,
          ended,
          position: f.engine.position,
          late: window.__late.late,
        };
        result.pass = result.playing && !result.ended && result.position >= 1 && result.position < 3 && result.late === 0;
        f.engine.dispose();
        await f.ctx.close();
        return result;
      }

      // The same loop as above, set by the song's loop: header instead of setLoop().
      async function loopHeader() {
        const f = await fresh(songText({ loopHeader: true }));
        window.__late = { n: 0, late: 0, min: 1 };
        let ended = false;
        f.engine.onEnded = () => { ended = true; };
        const region = f.engine.loop;
        f.engine.play();
        await sleep(5500);
        const result = {
          check: 'loop-header',
          fromBar: region && region.fromBar,
          toBar: region && region.toBar,
          playing: f.engine.playing,
          ended,
          position: f.engine.position,
          late: window.__late.late,
        };
        result.pass = result.fromBar === 2 && result.toBar === 3 && result.playing && !result.ended &&
          result.position >= 1 && result.position < 3 && result.late === 0;
        f.engine.dispose();
        await f.ctx.close();
        return result;
      }

      async function loopVolumes() {
        const f = await fresh(songText().replace('track base role=pad', 'track base role=pad vol@2-3=0.3..1'));
        window.__late = { n: 0, late: 0, min: 1 };
        window.__cancel = { n: 0 };
        const cancel = AudioParam.prototype.cancelScheduledValues;
        AudioParam.prototype.cancelScheduledValues = function (...args) {
          window.__cancel.n += 1;
          return cancel.apply(this, args);
        };
        let result;
        try {
          f.engine.setLoop({ fromBar: 2, toBar: 3 });
          f.engine.play();
          await sleep(1000);
          window.__cancel.n = 0;
          await sleep(4000);
          const tracks = f.engine.song.tracks.length;
          const count = window.__cancel.n;
          result = {
            check: 'loop-volumes',
            pass: count <= 3 * tracks * 3 && window.__late.late === 0,
            count,
            limit: 3 * tracks * 3,
            tracks,
            late: window.__late.late,
          };
        } finally {
          AudioParam.prototype.cancelScheduledValues = cancel;
          f.engine.dispose();
          await f.ctx.close();
        }
        return result;
      }

      async function layers() {
        const f = await fresh(songText({ baseRest: true }));
        f.engine.setLayerVolume('boss', 0);
        f.engine.play();
        await sleep(1000);
        const quietRms = await rmsWindow(f.analyser, 500);
        f.engine.setLayerVolume('boss', 1, 0.3);
        await sleep(600);
        const loudRms = await rmsWindow(f.analyser, 500);
        const pass = quietRms < 0.0005 && loudRms > 0.001;
        f.engine.dispose();
        await f.ctx.close();
        return { check: 'layers', pass, quietRms, loudRms };
      }

      async function dispose() {
        const f = await fresh(songText());
        window.__late = { n: 0, late: 0, min: 1 };
        f.engine.play();
        await sleep(1000);
        f.engine.dispose();
        await sleep(300);
        const nBefore = window.__late.n;
        const quietRms = await rmsWindow(f.analyser, 500);
        const nAfter = window.__late.n;
        let replayThrew = false;
        try {
          f.engine.play();
        } catch {
          replayThrew = true;
        }
        const nBeforeReplay = window.__late.n;
        await sleep(300);
        const nAfterReplay = window.__late.n;
        const pass =
          quietRms < 0.0005 &&
          nAfter === nBefore &&
          !replayThrew &&
          f.engine.disposed === true &&
          nAfterReplay === nBeforeReplay;
        const result = {
          check: 'dispose',
          pass,
          quietRms,
          nBefore,
          nAfter,
          replayThrew,
          disposed: f.engine.disposed,
          replayStart: nAfterReplay - nBeforeReplay,
        };
        await f.ctx.close();
        return result;
      }

      // play() on a suspended context waits for it to resume; dispose() must cancel that start.
      async function disposePending() {
        const f = await fresh(songText());
        await f.engine.ready();
        await f.ctx.suspend();
        window.__late = { n: 0, late: 0, min: 1 };
        f.engine.play();
        f.engine.dispose();
        await f.ctx.resume();
        await sleep(300);
        const result = {
          check: 'dispose-pending',
          playing: f.engine.playing,
          clockRunning: f.engine.clockRunning(),
          started: window.__late.n,
        };
        result.pass = !result.playing && !result.clockRunning && result.started === 0;
        await f.ctx.close();
        return result;
      }

      // renderSong() and bakeCue() must dispose their engines, after a good render and a failed one.
      async function renderDisposes() {
        const parsed = parseSong(songText());
        const original = Engine.prototype.dispose;
        const start = OfflineAudioContext.prototype.startRendering;
        let disposed = 0;
        Engine.prototype.dispose = function () { disposed += 1; return original.call(this); };
        try {
          const buffer = await renderSong(parsed.song, 'synthwave');
          const peak = buffer.getChannelData(0).reduce((max, x) => Math.max(max, Math.abs(x)), 0);
          const afterRender = disposed;
          OfflineAudioContext.prototype.startRendering = () => Promise.reject(new Error('render failed'));
          let threw = false;
          try { await renderSong(parsed.song, 'synthwave'); } catch (e) { threw = e.message === 'render failed'; }
          const afterFailure = disposed;
          const cue = parseSong(songText({ loopHeader: true })).song;
          let bakeThrew = false;
          try { await bakeCue(cue); } catch (e) { bakeThrew = e.message === 'render failed'; }
          const afterBakeFailure = disposed;
          return {
            check: 'render-disposes',
            pass: peak > 0.01 && afterRender === 1 && threw && afterFailure === 2 && bakeThrew && afterBakeFailure === 3,
            peak, afterRender, threw, afterFailure, bakeThrew, afterBakeFailure,
          };
        } finally {
          Engine.prototype.dispose = original;
          OfflineAudioContext.prototype.startRendering = start;
        }
      }

      // The spec forbids suspend(0), which Chromium allows; and a booking that fails part-way must
      // reject the render instead of hanging it or dropping notes silently.
      async function renderWindows() {
        const text = songText().split('\\n').map((line) => (line.startsWith('|') ? line + ' ' + line.slice(1).repeat(9) : line)).join('\\n');
        const parsed = parseSong(text);
        if (!parsed.ok) throw new Error(parsed.errors.join('; '));
        const suspend = OfflineAudioContext.prototype.suspend;
        const schedule = Engine.prototype.scheduleNote;
        const times = [];
        OfflineAudioContext.prototype.suspend = function (time) {
          times.push(time);
          return time <= 0 ? Promise.reject(new DOMException('strict', 'InvalidStateError')) : suspend.call(this, time);
        };
        try {
          const buffer = await renderSong(parsed.song, 'synthwave');
          const data = buffer.getChannelData(0);
          const windows = [];
          for (let from = 0; from + 2 <= parsed.song.bars.length; from += 2) {
            let max = 0;
            for (let i = (from + 1) * 44100; i < (from + 2) * 44100; i += 1) max = Math.max(max, Math.abs(data[i]));
            windows.push(+max.toFixed(3));
          }
          Engine.prototype.scheduleNote = function (note, ...rest) {
            if (note.start >= 8) throw new Error('booking failed');
            return schedule.call(this, note, ...rest);
          };
          const failure = await Promise.race([
            renderSong(parsed.song, 'synthwave').then(() => 'rendered', (e) => e.message),
            sleep(8000).then(() => 'hung'),
          ]);
          return {
            check: 'render-windows',
            pass: times.length > 0 && times.every((time) => time > 0) && windows.every((peak) => peak > 0.01) && failure === 'booking failed',
            times, windows, failure,
          };
        } finally {
          OfflineAudioContext.prototype.suspend = suspend;
          Engine.prototype.scheduleNote = schedule;
        }
      }

      window.__checks = { routing, loop, loopHeader, loopVolumes, layers, dispose, disposePending, renderDisposes, renderWindows };
      return { ok: true };
    } catch (e) {
      return { error: String(e && e.stack || e) };
    }
  })()`);
  if (setup?.error) throw new Error(setup.error);

  let ok = true;
  for (const name of ['routing', 'loop', 'loopHeader', 'loopVolumes', 'layers', 'dispose', 'disposePending', 'renderDisposes', 'renderWindows']) {
    const expression = `window.__checks.${name}().catch((e) => ({ check: ${JSON.stringify(name)}, pass: false, error: String(e && e.stack || e) }))`;
    let result;
    try {
      result = await b.ev(expression);
    } catch (error) {
      result = { check: name, pass: false, error: String(error) };
    }
    if (!result || result.pass !== true) ok = false;
    console.log(JSON.stringify(result ?? { check: name, pass: false, error: 'no result' }));
  }
  console.log(JSON.stringify({ ok }));
  process.exitCode = ok ? 0 : 1;
} catch (error) {
  console.error('game-api failed:', error);
  process.exitCode = 1;
} finally {
  await b?.close().catch(() => {});
  await server.close();
}
