// SFX API check: parses the demo bank and exercises the Sfx player in a real browser. Each
// sub-check gets a fresh OfflineAudioContext (or a real AudioContext for dispose); the result is
// one JSON line per check and a final {"ok":true|false}.
//   npm run check:sfx
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openEdge } from './cdp.mjs';
import { startServer } from './server.mjs';

const REPO = resolve(import.meta.dirname, '../..');
const demo = readFileSync(resolve(REPO, 'examples/demo.sfx'), 'utf8');

const server = await startServer();
let b;
try {
  b = await openEdge();
  await b.goto(server.url, 1500);
  const base = new URL(server.url).pathname;
  const setup = await b.ev(`(async () => {
    try {
      const { parseSfx } = await import(${JSON.stringify(base + 'src/sfx/parse.ts')});
      const { Sfx } = await import(${JSON.stringify(base + 'src/audio/sfx.ts')});
      const demoText = ${JSON.stringify(demo)};

      function bank(text) {
        const parsed = parseSfx(text);
        if (!parsed.ok) throw new Error(parsed.errors.join('; '));
        return parsed.bank;
      }

      function peak(buffer) {
        const data = buffer.getChannelData(0);
        let max = 0;
        for (let i = 0; i < data.length; i += 1) max = Math.max(max, Math.abs(data[i]));
        return max;
      }

      async function names() {
        const ctx = new OfflineAudioContext(1, 4410, 44100);
        const sfx = new Sfx(ctx, { destination: ctx.destination });
        sfx.load(bank(demoText));
        const names = sfx.names;
        let missingThrew = false;
        let missing;
        try {
          missing = sfx.play('nope');
        } catch {
          missingThrew = true;
        }
        const pass =
          names.length === 6 &&
          names.join(',') === 'hit,crit,heal,click,boss,levelup' &&
          sfx.has('hit') === true &&
          sfx.has('nope') === false &&
          missing === false &&
          missingThrew === false;
        return { check: 'names', pass, names, missing, missingThrew };
      }

      async function output() {
        const ctx = new OfflineAudioContext(1, 44100, 44100);
        const sfx = new Sfx(ctx, { destination: ctx.destination });
        sfx.load(bank(demoText));
        const played = sfx.play('hit', { when: 0 });
        const rendered = peak(await ctx.startRendering());
        return { check: 'output', pass: played === true && rendered > 0.01, played, peak: rendered };
      }

      async function reverb() {
        const wet = new OfflineAudioContext(1, 44100, 44100);
        const dry = wet.createGain();
        dry.gain.value = 0;
        dry.connect(wet.destination);
        const send = wet.createGain();
        send.connect(wet.destination);
        const wetSfx = new Sfx(wet, { destination: dry, reverb: send });
        wetSfx.load(bank(demoText));
        wetSfx.play('hit', { when: 0 });
        const wetPeak = peak(await wet.startRendering());

        const quiet = new OfflineAudioContext(1, 44100, 44100);
        const quietDry = quiet.createGain();
        quietDry.gain.value = 0;
        quietDry.connect(quiet.destination);
        const quietSend = quiet.createGain();
        quietSend.connect(quiet.destination);
        const quietSfx = new Sfx(quiet, { destination: quietDry, reverb: quietSend });
        quietSfx.load(bank('sfx dry\\n  noise lowpass 300 dur=0.1 vol=0.2\\n'));
        quietSfx.play('dry', { when: 0 });
        const quietPeak = peak(await quiet.startRendering());
        return {
          check: 'reverb',
          pass: wetPeak > 0.001 && quietPeak < 1e-6,
          wetPeak,
          quietPeak,
        };
      }

      async function limits() {
        const ctx = new OfflineAudioContext(1, 4410, 44100);
        const sfx = new Sfx(ctx, { destination: ctx.destination });
        sfx.load(bank('sfx a\\n  tone sine 440 dur=0.2 vol=0.1\\n  limit voices=2 gap=0\\n'));
        const three = [sfx.play('a', { when: 0 }), sfx.play('a', { when: 0 }), sfx.play('a', { when: 0 })];
        const later = sfx.play('a', { when: 0.3 });

        const gapCtx = new OfflineAudioContext(1, 4410, 44100);
        const gapSfx = new Sfx(gapCtx, { destination: gapCtx.destination });
        gapSfx.load(bank('sfx b\\n  tone sine 440 dur=0.2 vol=0.1\\n  limit voices=8 gap=0.05\\n'));
        const gap = [
          gapSfx.play('b', { when: 0 }),
          gapSfx.play('b', { when: 0.01 }),
          gapSfx.play('b', { when: 0.06 }),
        ];
        const pass = three.join(',') === 'true,true,false' && later === true && gap.join(',') === 'true,false,true';
        return { check: 'limits', pass, three, later, gap };
      }

      async function vary() {
        const lowCtx = new OfflineAudioContext(1, 44100, 44100);
        const low = new Sfx(lowCtx, { destination: lowCtx.destination, random: () => 0 });
        low.load(bank(demoText));
        low.play('hit', { when: 0 });
        const lowPeak = peak(await lowCtx.startRendering());

        const highCtx = new OfflineAudioContext(1, 44100, 44100);
        const high = new Sfx(highCtx, { destination: highCtx.destination, random: () => 1 });
        high.load(bank(demoText));
        high.play('hit', { when: 0 });
        const highPeak = peak(await highCtx.startRendering());
        const spread = Math.abs(highPeak - lowPeak) / Math.max(lowPeak, highPeak);
        return { check: 'vary', pass: spread > 0.05, lowPeak, highPeak, spread };
      }

      async function dispose() {
        const ctx = new AudioContext();
        if (ctx.state === 'suspended') await ctx.resume();
        const sfx = new Sfx(ctx, { destination: ctx.destination });
        sfx.load(bank(demoText));
        sfx.play('hit');
        sfx.dispose();
        const after = sfx.play('hit');
        const result = {
          check: 'dispose',
          pass: sfx.disposed === true && after === false && ctx.state !== 'closed',
          disposed: sfx.disposed,
          after,
          state: ctx.state,
        };
        await ctx.close();
        return result;
      }

      async function load() {
        const ctx = new OfflineAudioContext(1, 4410, 44100);
        const sfx = new Sfx(ctx, { destination: ctx.destination });
        sfx.load(bank(demoText));
        const before = sfx.names.join(',');
        sfx.load(bank('sfx other\\n  tone sine 330 dur=0.1 vol=0.1\\n'));
        const after = sfx.names;
        return {
          check: 'load',
          pass: before === 'hit,crit,heal,click,boss,levelup' && after.length === 1 && after[0] === 'other',
          before,
          after,
        };
      }

      window.__checks = { names, output, reverb, limits, vary, dispose, load };
      return { ok: true };
    } catch (e) {
      return { error: String(e && e.stack || e) };
    }
  })()`);
  if (setup?.error) throw new Error(setup.error);

  let ok = true;
  for (const name of ['names', 'output', 'reverb', 'limits', 'vary', 'dispose', 'load']) {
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
  console.error('sfx-api failed:', error);
  process.exitCode = 1;
} finally {
  await b?.close().catch(() => {});
  await server.close();
}
