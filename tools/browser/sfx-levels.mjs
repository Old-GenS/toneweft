// SFX levels: parses one .sfx file, renders every sound once and a burst of eight offline, and
// prints length, when it hits, peak, RMS loudness, burst peak and how many of the eight the limits accepted.
// `late-strike` is a warning: a sound with tones and `band` noise whose noise hits after the tones.
// One command: it starts its own Vite server on a free port, renders in headless Chromium, and
// stops both when done.
// It also holds every new or changed sound against the file's last commit (sfx-fit.mjs), and fails when one no
// longer fits the game. `--against <file.sfx | commit>` compares with something else, such as `main`.
//   npm run sfx -- examples/demo.sfx
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openEdge } from './cdp.mjs';
import { kWeighting } from './k-weighting.mjs';
import { startServer } from './server.mjs';
import { misfits, soundsBefore } from './sfx-fit.mjs';

const args = process.argv.slice(2);
const flag = args.indexOf('--against');
const against = flag < 0 ? undefined : args.splice(flag, 2)[1];
const [arg] = args;
if (!arg || (flag >= 0 && !against)) {
  console.error('usage: toneweft sfx <file.sfx> [--against <file.sfx | git commit>]');
  process.exit(1);
}
const path = resolve(arg);
if (!existsSync(path)) {
  console.error(`no sfx file at ${path}`);
  process.exit(1);
}
const text = readFileSync(path, 'utf8');
let before;
try {
  before = soundsBefore(path, against);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const server = await startServer();
let browser;
try {
  browser = await openEdge();
  await browser.goto(server.url, 1500);
  const base = new URL(server.url).pathname;
  const result = await browser.ev(`(async () => {
    try {
      const { isMeasuredSound, parseSfx } = await import(${JSON.stringify(base + 'src/sfx/parse.ts')});
      const { Sfx } = await import(${JSON.stringify(base + 'src/game/sfx.ts')});
      const parsed = parseSfx(${JSON.stringify(text)});
      if (!parsed.ok) return { errors: parsed.errors };

      const RATE = 44100;
      // Only the sounds that differ are held against each other; the rest give the game's usual length.
      const kWeighting = ${kWeighting.toString()};
      // Each sound is measured by itself, so its type's rules are left out.
      const alone = (sound) => ({ types: [], sounds: [{ ...sound, type: undefined }] });
      const layersOf = (sound) => JSON.stringify([sound.layers, sound.squash, sound.vary, sound.voices, sound.gap]);
      async function heard(sound, plays, seconds) {
        const ctx = new OfflineAudioContext(1, Math.ceil(seconds * RATE), RATE);
        const { input, output } = kWeighting(ctx);
        output.connect(ctx.destination);
        const sfx = new Sfx(ctx, { destination: input, random: () => 0.5 });
        await sfx.load(alone(sound));
        plays.forEach((when) => sfx.play(sound.name, { when }));
        const data = (await ctx.startRendering()).getChannelData(0);
        // The power of each 50 ms, every 10 ms.
        const powers = [];
        for (let at = 0; at + 2205 <= data.length; at += 441) powers.push(data.subarray(at, at + 2205).reduce((sum, x) => sum + x * x, 0) / 2205);
        return powers;
      }
      async function fitOf(sound) {
        const once = await heard(sound, [0], sound.length + 0.3);
        const most = Math.max(...once, 1e-12);
        // Ten a second for two seconds: a busy fight, as far as the sound's own limit lets it through.
        const fight = await heard(sound, Array.from({ length: 20 }, (_, i) => i / 10), 2);
        return {
          name: sound.name,
          text: layersOf(sound),
          measured: isMeasuredSound(sound),
          ring: (once.findLastIndex((power) => power > most / 100) + 1) / 100,
          weight: 10 * Math.log10(once.reduce((sum, power) => sum + power, 0) / 100 + 1e-12),
          fill: fight.filter((power) => power > most / 16).length / fight.length,
        };
      }
      const past = ${JSON.stringify(before)};
      const fit = { before: [], after: [] };
      if (past !== null) {
        const { bank } = parseSfx(past);
        for (const sound of bank.sounds) fit.before.push(await fitOf(sound));
        const same = new Map(fit.before.map((row) => [row.name, row]));
        for (const sound of parsed.bank.sounds) {
          const was = same.get(sound.name);
          fit.after.push(was?.text === layersOf(sound) ? was : await fitOf(sound));
        }
      }

      function mulberry32(seed) {
        let a = seed >>> 0;
        return function () {
          a = (a + 0x6d2b79f5) >>> 0;
          let t = a;
          t = Math.imul(t ^ (t >>> 15), t | 1);
          t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
      }

      function stats(buffer) {
        const data = buffer.getChannelData(0);
        let peak = 0;
        let last = -1;
        for (let i = 0; i < data.length; i += 1) {
          const value = Math.abs(data[i]);
          if (value > peak) peak = value;
          if (value >= 0.001) last = i;
        }
        const length = last < 0 ? 0 : (last + 1) / RATE;
        const n = last < 0 ? 0 : last + 1;
        let sum = 0;
        for (let i = 0; i < n; i += 1) sum += data[i] * data[i];
        const rms = n > 0 ? Math.sqrt(sum / n) : 0;
        return {
          length,
          peak,
          peakDb: peak > 0 ? 20 * Math.log10(peak) : -120,
          loudnessDb: rms > 0 ? 20 * Math.log10(rms) : -120,
        };
      }

      /** Milliseconds from the start to the loudest 5 ms, or to the first 5 ms at least \`share\` as strong. */
      function hitOf(buffer, share = 1) {
        const data = buffer.getChannelData(0);
        const size = Math.round(RATE * 0.005);
        const step = Math.round(RATE * 0.001);
        const powers = [];
        for (let at = 0; at + size <= data.length; at += step) {
          let sum = 0;
          for (let i = at; i < at + size; i += 1) sum += data[i] * data[i];
          powers.push(sum);
        }
        const most = powers.reduce((a, b) => Math.max(a, b), 0);
        return (powers.findIndex((power) => power >= most * share) * step * 1000) / RATE;
      }

      async function renderOnce(sound) {
        const ctx = new OfflineAudioContext(1, Math.ceil((sound.length + 0.5) * RATE), RATE);
        const sfx = new Sfx(ctx, { destination: ctx.destination, random: () => 0.5 });
        await sfx.load(alone(sound));
        sfx.play(sound.name, { when: 0 });
        return ctx.startRendering();
      }

      const rows = [];
      for (const sound of parsed.bank.sounds) {
        const once = await renderOnce(sound);
        const single = stats(once);
        // Apart, because loud tones hide noise that comes late. Within 3 dB (half the power) of the loudest,
        // because noise that holds its level is loudest at a random moment.
        const tones = sound.layers.filter((layer) => layer.kind === 'tone');
        const bands = sound.layers.filter((layer) => layer.points);
        const late = tones.length > 0 && bands.length > 0
          ? hitOf(await renderOnce({ ...sound, layers: bands }), 0.5) - hitOf(await renderOnce({ ...sound, layers: tones }), 0.5) : 0;

        const spam = new OfflineAudioContext(1, Math.ceil((sound.length + 0.6) * RATE), RATE);
        const spamSfx = new Sfx(spam, { destination: spam.destination, random: mulberry32(1) });
        await spamSfx.load(alone(sound));
        let played = 0;
        for (let i = 0; i < 8; i += 1) {
          if (spamSfx.play(sound.name, { when: i * 0.012 })) played += 1;
        }
        const burst = stats(await spam.startRendering());
        rows.push({
          name: sound.name,
          source: isMeasuredSound(sound) ? 'measured' : 'written',
          length: single.length,
          hit: hitOf(once),
          late,
          peakDb: single.peakDb,
          loudnessDb: single.loudnessDb,
          spamPeakDb: burst.peakDb,
          played,
        });
      }
      return { rows, fit };
    } catch (e) {
      return { error: String(e && e.stack || e) };
    }
  })()`);

  if (result?.errors) {
    for (const error of result.errors) console.error(error);
    process.exitCode = 1;
  } else if (!result || result.error) {
    console.error('sfx failed:', result ? result.error : 'no result');
    process.exitCode = 1;
  } else {
    const rows = result.rows.map((row) => ({
      ...row,
      flags: [
        row.peakDb > -1 ? 'clip' : '',
        row.spamPeakDb > -1 ? 'spam-clip' : '',
        row.length > 3 ? 'long' : '',
        row.late > 20 ? 'late-strike' : '',
      ].filter(Boolean).join(','),
    }));
    const db = (value) => (value <= -120 ? '-120.0' : value.toFixed(1));
    console.log('name                 source   length   hit    peak  loudness  spam-peak  played  flags');
    for (const row of rows) {
      console.log(
        `${row.name.padEnd(20)} ${row.source.padEnd(8)} ${row.length.toFixed(2).padStart(6)} ${row.hit.toFixed(0).padStart(5)} ${db(row.peakDb).padStart(7)} ${db(row.loudnessDb).padStart(9)} ${db(row.spamPeakDb).padStart(10)} ${String(row.played).padStart(7)}  ${row.flags}`,
      );
    }
    if (rows.length > 0) {
      const loudest = rows.reduce((a, b) => (b.loudnessDb > a.loudnessDb ? b : a));
      const quietest = rows.reduce((a, b) => (b.loudnessDb < a.loudnessDb ? b : a));
      const spread = loudest.loudnessDb - quietest.loudnessDb;
      console.log('');
      console.log(`loudest: ${loudest.name} (${db(loudest.loudnessDb)} dBFS)`);
      console.log(`quietest: ${quietest.name} (${db(quietest.loudnessDb)} dBFS)`);
      console.log(`spread: ${spread.toFixed(1)} dB`);
    }
    const changed = misfits(result.fit.before, result.fit.after);
    const wrong = changed.filter(({ why }) => why.length > 0);
    if (changed.length > 0) {
      console.log(`\nchanged since ${against ?? 'the last commit'}: ${changed.map(({ name, isNew }) => (isNew ? `${name} (new)` : name)).join(', ')}`);
      for (const { name, why } of wrong) console.log(`DOES NOT FIT  ${name}: ${why.join(', ')}`);
      for (const { name, note } of changed) if (note.length > 0) console.log(`NOTE  ${name}: ${note.join(', ')}. Hear it in the game.`);
      if (wrong.length > 0) console.log('Put the old sound back, or rework the new one to its length and weight. Cutting a long recording short does not make it fit.');
      if (changed.length > 1) console.log(`${changed.length} sounds changed at once: change one, play it in the game, and let the owner hear it there before the next.`);
    }
    process.exitCode = wrong.length > 0 || rows.some((row) => row.flags.includes('clip')) ? 1 : 0;
  }
} catch (error) {
  console.error('sfx failed:', error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  await server.close();
}
