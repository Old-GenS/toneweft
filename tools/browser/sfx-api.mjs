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
      const { Sfx } = await import(${JSON.stringify(base + 'src/game/sfx.ts')});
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
        const names = ['hit', 'crit', 'heal', 'click', 'boss', 'levelup'].filter((name) => sfx.play(name));
        let missingThrew = false;
        let missing;
        try {
          missing = sfx.play('nope');
        } catch {
          missingThrew = true;
        }
        const pass =
          names.length === 6 &&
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

      // A type's sounds share its cap, and one that ducks turns the others down and lets them back, live and baked.
      async function types() {
        const text = 'type danger duck=12\\ntype attack voices=2\\n' + [['a', 'type=attack'], ['b', 'type=attack'], ['c', 'type=attack'], ['free', '']]
          .map(([name, type]) => 'sfx ' + name + ' ' + type + '\\n  tone sine 440 dur=3 vol=0.4 hold=2.9\\n').join('') + 'sfx hurt type=danger\\n  tone sine 20 dur=0.5 vol=0.0001\\n';
        const results = [];
        for (const rendered of [false, true]) for (const name of ['a', 'free', 'hurt']) {
          const ctx = new OfflineAudioContext(1, 3 * 44100, 44100);
          const sfx = new Sfx(ctx, { destination: ctx.destination });
          const loaded = sfx.load(bank(text));
          if (rendered) await loaded;
          const played = name === 'a' ? ['a', 'b', 'c', 'free'].map((n) => sfx.play(n, { when: 0, volume: n === 'a' ? 1 : 0 })).join() : sfx.play(name, { when: 0 });
          if (name !== 'hurt') sfx.play('hurt', { when: 1 });
          const data = (await ctx.startRendering()).getChannelData(0);
          const at = (from) => peak({ getChannelData: () => data.slice(from * 44100, (from + 0.1) * 44100) });
          results.push({ rendered, name, played, duckDb: 20 * Math.log10(at(1.3) / at(0.7)), backDb: 20 * Math.log10(at(2.3) / at(0.7)) });
        }
        // Loading the bank again, as the audition page does on every click, makes no more gains.
        const again = new OfflineAudioContext(1, 4410, 44100);
        const reloaded = new Sfx(again, { destination: again.destination });
        reloaded.load(bank(text));
        let gains = 0;
        const make = again.createGain.bind(again);
        again.createGain = () => { gains += 1; return make(); };
        reloaded.load(bank(text));
        const pass = gains === 0 && results.every((r) => r.name === 'hurt' ? r.played === true
          : String(r.played) === (r.name === 'a' ? 'true,true,false,true' : 'true') && Math.abs(r.duckDb + 12) < 0.3 && Math.abs(r.backDb) < 0.1);
        return { check: 'types', pass, results };
      }

      // Each control does what it says, measured on a rendered sound.
      async function controls() {
        const wave = async (layer) => {
          const ctx = new OfflineAudioContext(1, 44100, 44100);
          const rendered = new Map();
          await new Sfx(ctx, { destination: ctx.destination }).load(bank('sfx a\\n  ' + layer + '\\n'), rendered);
          return rendered.get('a').getChannelData(0);
        };
        const level = (data, from, to) => Math.sqrt(data.slice(from * 44100, to * 44100).reduce((sum, x) => sum + x * x, 0) / ((to - from) * 44100));
        // How much of a stretch is at one frequency.
        const at = (data, hz, from) => {
          let re = 0, im = 0;
          for (let i = 0; i < 8820; i += 1) { const x = data[Math.round(from * 44100) + i], a = 2 * Math.PI * hz * i / 44100; re += x * Math.cos(a); im += x * Math.sin(a); }
          return Math.hypot(re, im) / 4410;
        };
        const base = 'dur=0.9 vol=0.4 hold=0.8';
        const sine = await wave('tone sine 200 ' + base), driven = await wave('tone sine 200 drive=0.5 ' + base);
        const metal = await wave('tone sine 200 fm=3.5:2>0 ' + base);
        const slow = await wave('tone sawtooth 200 lowpass=8000>200 ' + base), fast = await wave('tone sawtooth 200 lowpass=8000>200 sweep=0.05 ' + base);
        const fall = await wave('tone sine 200 dur=0.9 vol=0.4 decay=0.1 sustain=0.25 hold=0.5');
        const noise = await wave('noise bandpass 800 ' + base), gritty = await wave('noise bandpass 800 drive=0.5 ' + base);
        const result = {
          driveAddsOvertone: at(driven, 600, 0.2) / at(sine, 200, 0.2),
          fmAddsSideTone: at(metal, 900, 0.02), fmLeaves: at(metal, 900, 0.65),
          sweepCloses: at(fast, 2000, 0.1) / at(slow, 2000, 0.1),
          sustain: level(fall, 0.3, 0.5) / level(sine, 0.3, 0.5),
          noiseLevel: level(gritty, 0.1, 0.7) / level(noise, 0.1, 0.7),
        };
        const pass = result.driveAddsOvertone > 0.1 && result.fmAddsSideTone > 0.05 && result.fmLeaves < result.fmAddsSideTone / 5 &&
          result.sweepCloses < 0.2 && Math.abs(result.sustain - 0.25) < 0.01 && result.noiseLevel > 0.3 && result.noiseLevel <= 1;
        return { check: 'controls', pass, ...result };
      }

      // A tone shorter than its attack must peak and fade inside its length, not hold at full level.
      async function shortAttack() {
        const results = [];
        for (const layer of ['tone square 2000 dur=0.005 vol=0.4', 'tone square 2000 dur=0.01 vol=0.4', 'noise lowpass 20000 dur=0.02 attack=0.5 vol=0.4']) {
          const ctx = new OfflineAudioContext(1, 9600, 48000);
          const sfx = new Sfx(ctx, { destination: ctx.destination });
          sfx.load(bank('sfx tick\\n  ' + layer + '\\n'));
          sfx.play('tick', { when: 0 });
          const data = (await ctx.startRendering()).getChannelData(0);
          const length = Number(/dur=([0-9.]+)/.exec(layer)[1]) * 48000;
          const loudest = (from, to) => data.slice(from, to).reduce((max, x) => Math.max(max, Math.abs(x)), 0);
          results.push({ layer, during: loudest(0, length), after: loudest(length + 1, data.length) });
        }
        return { check: 'shortAttack', pass: results.every((r) => r.during > 0.1 && r.after < 0.002), results };
      }

      // A volume or pitch of 0 or less, or not a finite number, is silence, live and baked, and still counts as a play.
      async function silent() {
        const results = [];
        for (const baked of [false, true]) {
          for (const [option, value] of [0, -1, NaN, Infinity].flatMap((v) => [['volume', v], ['pitch', v]])) {
            const ctx = new OfflineAudioContext(1, 9600, 48000);
            const sfx = new Sfx(ctx, { destination: ctx.destination });
            const loaded = sfx.load(bank(demoText));
            if (baked) await loaded;
            const played = sfx.play('hit', { when: 0, [option]: value });
            results.push({ baked, [option]: String(value), voices: sfx.voices.size, played, peak: peak(await ctx.startRendering()) });
          }
        }
        return { check: 'silent', pass: results.every((r) => r.played === true && r.peak === 0 && r.voices === 0), results };
      }

      // A bad time drops the play without an error, and must not block the sound afterwards.
      async function badTimes() {
        const results = [];
        for (const when of [NaN, Infinity, -1]) {
          const ctx = new OfflineAudioContext(1, 9600, 48000);
          const sfx = new Sfx(ctx, { destination: ctx.destination });
          sfx.load(bank(demoText));
          let played;
          try { played = sfx.play('hit', { when }); } catch (e) { played = e.name; }
          results.push({ when: String(when), played, next: sfx.play('hit', { when: 0 }) });
        }
        return { check: 'badTimes', pass: results.every((r) => r.played === false && r.next === true), results };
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
          pass: after === false && ctx.state !== 'closed',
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
        const before = sfx.play('hit');
        sfx.load(bank('sfx other\\n  tone sine 330 dur=0.1 vol=0.1\\n'));
        const after = sfx.play('hit');
        const other = sfx.play('other');
        return {
          check: 'load',
          pass: before === true && after === false && other === true,
          before,
          after,
          other,
        };
      }

      window.__checks = { names, output, limits, types, controls, shortAttack, silent, badTimes, vary, dispose, load };
      return { ok: true };
    } catch (e) {
      return { error: String(e && e.stack || e) };
    }
  })()`);
  if (setup?.error) throw new Error(setup.error);

  let ok = true;
  for (const name of ['names', 'output', 'limits', 'types', 'controls', 'shortAttack', 'silent', 'badTimes', 'vary', 'dispose', 'load']) {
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
