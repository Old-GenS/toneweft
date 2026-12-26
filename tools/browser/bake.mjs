// Game mode check: bakes cues in headless Chromium, plays each through BakedPlayer offline (intro,
// three loop passes, then the ending), and checks the result: every stem starts and ends silent,
// no seam has a gap, the passes after the first match, the ending plays and onEnded fires. Then it
// bakes the demo sound effects and checks each sounds as loud as when played live, freezes the page
// across a loop point, and runs `toneweft bake`, loads its files and compares them with the live bake.
// Those files are MP3 when ffmpeg is installed, else WAV. Prints bake times
// and sizes, one JSON line per check, then {"ok":true|false}.
//   npm run check:bake
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { openEdge } from './cdp.mjs';
import { startServer } from './server.mjs';

const root = resolve(import.meta.dirname, '../..');
const demo = readFileSync(resolve(root, 'examples/demo.song'), 'utf8');
const demoSfx = readFileSync(resolve(root, 'examples/demo.sfx'), 'utf8');

// A cue with an intro, an ending, a boss layer, a pad held to the loop end and a long-reverb style,
// so the seams have tails to overlap.
const seamTest = `title: Seam test
composer: original
year: 2026
source: original
category: originals
style: cinematic
key: D minor
tempo: 100
time: 4/4
loop: 3-6

track pad role=pad
| [D3 F3 A3]/1 | % | [D3 F3 A3]/1 | [Bb2 D3 F3]/1 | [C3 E3 G3]/1 | [A2 C#3 E3]/1 | [D3 F3 A3]/1 | % |

track lead role=lead
| r/1 | r/2 A4/4 C5/4 | D5/4 E5/4 F5/2 | D5/2 Bb4/2 | C5/4 E5/4 G5/2 | E5/1 | D5/1 | r/1 |

track drums role=drums
| R | R | [k cr]/4 s/4 k/4 s/4 | k/4 s/4 k/4 s/4 | k/4 s/4 k/4 s/4 | k/4 s/4 [k s]/8 s/8 s/8 s/8 | [k cr]/1 | R |

track brass role=counter layer=boss
| R | R | D3/2 F3/2 | Bb2/1 | C3/2 E3/2 | A2/1 | R | R |
`;

const cues = [
  { name: 'demo', text: demo },
  { name: 'seam-test', text: seamTest },
];

const server = await startServer();
let b;
try {
  b = await openEdge();
  await b.goto(server.url, 2000);
  const base = new URL(server.url).pathname;
  let ok = true;
  for (const cue of cues) {
    const result = await b.ev(`(async () => {
      try {
        const T = await import(${JSON.stringify(base + 'src/index.ts')});
        const parsed = T.parseSong(${JSON.stringify(cue.text)});
        if (!parsed.ok) return { error: parsed.errors.join('; ') };
        const t0 = performance.now();
        const baked = await T.bakeCue(parsed.song);
        const bakeMs = Math.round(performance.now() - t0);

        // Every stem must start and end silent, or a pass would click where it starts or stops.
        let edge = 0;
        for (const part of [baked.intro, baked.loop, baked.ending]) {
          if (!part) continue;
          for (const buffer of Object.values(part.stems)) {
            const data = buffer.getChannelData(0);
            edge = Math.max(edge, Math.abs(data[0]), Math.abs(data[data.length - 1]));
          }
        }

        const rate = baked.quality.sampleRate;
        const loop = baked.loop.seconds;
        const intro = baked.intro ? baked.intro.seconds : 0;
        const origin = baked.preroll + 0.05;
        const loopStart = origin + intro;
        const endingStart = loopStart + 3 * loop;
        const length = endingStart + (baked.ending ? baked.ending.seconds : 0) + baked.quality.tailSeconds + 1;
        const ctx = new OfflineAudioContext(1, Math.ceil(length * rate), rate);
        const player = new T.BakedPlayer(ctx, { lookahead: length + 10 });
        let ended = false;
        player.onEnded = () => { ended = true; };
        player.play(baked);
        void ctx.suspend(Math.floor((loopStart + 2.5 * loop) * 100) / 100).then(() => {
          player.stop({ ending: true });
          return ctx.resume();
        });
        const out = (await ctx.startRendering()).getChannelData(0);
        player.dispose();

        const win = Math.round(0.05 * rate);
        const rms = (from) => {
          const start = Math.max(0, Math.round(from * rate));
          let sum = 0;
          for (let i = start; i < start + win && i < out.length; i += 1) sum += out[i] * out[i];
          return Math.sqrt(sum / win);
        };
        const windows = [];
        for (let t = loopStart; t < endingStart; t += 0.05) windows.push(rms(t));
        const sorted = [...windows].sort((x, y) => x - y);
        const median = sorted[Math.floor(sorted.length / 2)];

        // A gap is a 50 ms window near a seam far quieter than the loop's median level.
        const seams = [];
        if (intro > 0) seams.push(loopStart);
        for (let k = 1; k <= 3; k += 1) seams.push(loopStart + k * loop);
        let quietest = Infinity;
        for (const seam of seams) {
          for (let t = seam - 0.3; t < seam + 0.3; t += 0.05) quietest = Math.min(quietest, rms(t));
        }
        const gap = quietest < median / 100;

        // Passes 2 and 3 start from the same overlapping tails, so their levels must match.
        let worst = 0;
        for (let t = 0; t + 0.05 <= loop; t += 0.05) {
          const a = rms(loopStart + loop + t);
          const c = rms(loopStart + 2 * loop + t);
          if (Math.max(a, c) < median / 30) continue;
          worst = Math.max(worst, Math.abs(20 * Math.log10((a + 1e-9) / (c + 1e-9))));
        }

        const endingLevel = baked.ending ? rms(endingStart + 0.1) : null;
        const silentEnd = rms(length - 0.2) < 1e-4;
        const pass = edge < 1e-3 && !gap && worst < 1 && ended && silentEnd &&
          (endingLevel === null || endingLevel > median / 30);
        return {
          check: ${JSON.stringify(cue.name)},
          pass,
          bakeMs,
          mb: +(baked.bytes / 1e6).toFixed(2),
          layers: baked.layers,
          parts: { intro: +intro.toFixed(2), loop: +loop.toFixed(2), ending: baked.ending ? +baked.ending.seconds.toFixed(2) : 0 },
          stemEdge: +edge.toExponential(1),
          seamGap: gap,
          passMatchDb: +worst.toFixed(2),
          ending: endingLevel === null ? 'none' : +endingLevel.toFixed(4),
          onEnded: ended,
          silentEnd,
        };
      } catch (e) {
        return { error: String(e && e.stack || e) };
      }
    })()`);
    if (!result || result.pass !== true) ok = false;
    console.log(JSON.stringify(result ?? { check: cue.name, pass: false, error: 'no result' }));
  }

  // A game that freezes its page across a loop point (a level load) must keep its music, and passes
  // that are over must not pile up.
  const freeze = await b.ev(`(async () => {
    try {
      const T = await import(${JSON.stringify(base + 'src/index.ts')});
      const wait = (ms) => new Promise((done) => setTimeout(done, ms));
      const ctx = new AudioContext();
      await ctx.resume();
      const seconds = 3, preroll = 0.05;
      const tone = ctx.createBuffer(1, Math.ceil((seconds + preroll) * ctx.sampleRate), ctx.sampleRate);
      const data = tone.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = 0.2 * Math.sin((2 * Math.PI * 220 * i) / ctx.sampleRate);
      const cue = { title: 'freeze', preroll, layers: ['base'], intro: null, ending: null, loop: { name: 'loop', seconds, stems: { base: tone } } };
      const starts = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (when = 0, offset = 0) { starts.push(offset); return start.call(this, when, offset); };
      const player = new T.BakedPlayer(ctx, { masterChain: false });
      try {
        player.play(cue);
        await wait(1500);
        for (const until = performance.now() + 2500; performance.now() < until;);
        await wait(300);
        const late = Math.max(...starts);
        const kept = player.session.passes.size;
        return { check: 'freeze', pass: starts.length >= 2 && late === 0 && kept <= 4, passes: starts.length, lateSeconds: +late.toFixed(2), kept };
      } finally {
        AudioBufferSourceNode.prototype.start = start;
        player.dispose();
        await ctx.close();
      }
    } catch (e) {
      return { error: String(e && e.stack || e) };
    }
  })()`);
  if (!freeze || freeze.pass !== true) ok = false;
  console.log(JSON.stringify(freeze ?? { check: 'freeze', pass: false, error: 'no result' }));

  // A baked cue with a non-zero trim must not fade in: compare stems baked at trim 0 and trim -6.
  const trim = await b.ev(`(async () => {
    try {
      const T = await import(${JSON.stringify(base + 'src/index.ts')});
      const parsed = T.parseSong(${JSON.stringify(demo)});
      if (!parsed.ok) return { error: parsed.errors.join('; ') };
      // Both bakes draw the same noise (reverb, drums), so the trim is the only difference.
      const seeded = async (options) => {
        const random = Math.random;
        let state = 1;
        Math.random = () => (state = (state * 1664525 + 1013904223) % 4294967296) / 4294967296;
        try { return await T.bakeCue(parsed.song, options); } finally { Math.random = random; }
      };
      const plain = await seeded({ quality: 'game' });
      const trimmed = await seeded({ quality: 'game', trim: -6 });
      const layer = Object.keys(plain.loop.stems)[0];
      const a = plain.loop.stems[layer].getChannelData(0);
      const b = trimmed.loop.stems[layer].getChannelData(0);
      const rate = plain.quality.sampleRate;
      const rms = (data, from, to) => {
        let sum = 0;
        const s = Math.round(from * rate);
        const e = Math.min(data.length, Math.round(to * rate));
        for (let i = s; i < e; i += 1) sum += data[i] * data[i];
        return Math.sqrt(sum / Math.max(1, e - s));
      };
      const db = (x, y) => 20 * Math.log10((x + 1e-12) / (y + 1e-12));
      const p = plain.preroll;
      const early = db(rms(b, p, p + 0.1), rms(a, p, p + 0.1));
      const later = db(rms(b, p + 0.6, p + 0.7), rms(a, p + 0.6, p + 0.7));
      // Both about -6 dB; an old fade-in would make the early window several dB quieter than the later one.
      const pass = Math.abs(early + 6) < 0.05 && Math.abs(later + 6) < 0.05;
      return { check: 'baked-trim', pass, early: +early.toFixed(2), later: +later.toFixed(2) };
    } catch (e) {
      return { error: String(e && e.stack || e) };
    }
  })()`);
  if (!trim || trim.pass !== true) ok = false;
  console.log(JSON.stringify(trim ?? { check: 'baked-trim', pass: false, error: 'no result' }));

  // The files `toneweft bake` writes must load and play as the same music, in time, in every part.
  mkdirSync(resolve(root, 'tmp'), { recursive: true });
  const folder = mkdtempSync(resolve(root, 'tmp/bake-check-'));
  try {
    writeFileSync(join(folder, 'seam test.song'), seamTest);
    const format = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0 ? 'mp3' : 'wav';
    const bake = (...extra) => spawnSync(process.execPath,
      [resolve(root, 'bin/toneweft.mjs'), 'bake', folder, '--out', folder, '--format', format, ...extra], { encoding: 'utf8' });
    const first = bake();
    const again = bake();
    const checked = bake('--check').status;
    writeFileSync(join(folder, 'seam test.song'), `${seamTest}# edited\n`);
    const edited = bake('--check').status;
    const url = `${base}tmp/${basename(folder)}/seam%20test.json`;
    const loaded = await b.ev(`(async () => {
      try {
        const T = await import(${JSON.stringify(base + 'src/index.ts')});
        const cue = await T.bakeCue(T.parseSong(${JSON.stringify(seamTest)}).song, { quality: 'full' });
        const ctx = new OfflineAudioContext(2, 1, 44100);
        const files = await T.loadBakedCue(ctx, ${JSON.stringify(url)});
        // Each bake draws its own reverb noise, so one quiet part can differ by a dB or two; the total can't.
        let partDb = 0, liveSum = 0, fileSum = 0;
        let shift = 0;
        for (const part of ['intro', 'loop', 'ending']) for (const layer of cue.layers) {
          const a = cue[part].stems[layer].getChannelData(0);
          const b = files[part].stems[layer].getChannelData(0);
          let ea = 0, eb = 0;
          for (let i = 0; i < a.length; i += 1) { ea += a[i] * a[i]; eb += (b[i] ?? 0) ** 2; }
          if (ea / a.length < 1e-8) continue;
          partDb = Math.max(partDb, Math.abs(10 * Math.log10(eb / ea)));
          liveSum += ea;
          fileSum += eb;
          // The lag at which the two match best is the shift: the reverb's noise differs, the notes don't.
          let best = -Infinity, at = 0;
          for (let lag = -600; lag <= 600; lag += 2) {
            let sum = 0;
            for (let i = 6000; i < 50000; i += 3) sum += a[i] * (b[i + lag] ?? 0);
            if (sum > best) { best = sum; at = lag; }
          }
          shift = Math.max(shift, Math.abs(at));
        }
        return { levelDb: +(10 * Math.log10(fileSum / liveSum)).toFixed(2), partDb: +partDb.toFixed(2), shiftMs: +(shift / 44.1).toFixed(1), layers: files.layers, mb: +(files.bytes / 1e6).toFixed(1) };
      } catch (e) {
        return { error: String(e && e.stack || e) };
      }
    })()`);
    const result = {
      check: 'files', format, ...(loaded ?? { error: 'no result' }), bakeExit: first.status, files: readdirSync(folder).length,
      skipsUnchanged: again.stdout.includes('unchanged'), checkExit: checked, checkExitAfterEdit: edited,
    };
    result.pass = first.status === 0 && Math.abs(result.levelDb) < 1 && result.partDb < 3 && result.shiftMs < 1 && result.files === 8 &&
      result.skipsUnchanged && checked === 0 && edited === 1;
    if (!result.pass) { ok = false; result.output = first.stderr; }
    console.log(JSON.stringify(result));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }

  // Baked sound effects must sound like the live ones: same loudness and peak per sound.
  const sfx = await b.ev(`(async () => {
    try {
      const T = await import(${JSON.stringify(base + 'src/index.ts')});
      const parsed = T.parseSfx(${JSON.stringify(demoSfx)});
      if (!parsed.ok) return { error: parsed.errors.join('; ') };
      const rate = 22050;
      const measure = async (name, baked) => {
        const sound = parsed.bank.sounds.find((s) => s.name === name);
        const ctx = new OfflineAudioContext(1, Math.ceil((sound.length + 0.2) * rate), rate);
        const player = new T.Sfx(ctx, { destination: ctx.destination, random: () => 0.5 });
        player.load(parsed.bank);
        if (baked) await player.bake({ variations: 1 });
        player.play(name, { when: 0 });
        const out = (await ctx.startRendering()).getChannelData(0);
        let sum = 0;
        let peak = 0;
        for (const x of out) { sum += x * x; peak = Math.max(peak, Math.abs(x)); }
        return { rms: Math.sqrt(sum / out.length), peak };
      };
      const rows = [];
      let worst = 0;
      for (const sound of parsed.bank.sounds) {
        const live = await measure(sound.name, false);
        const baked = await measure(sound.name, true);
        const db = Math.abs(20 * Math.log10((baked.rms + 1e-9) / (live.rms + 1e-9)));
        worst = Math.max(worst, db);
        rows.push(sound.name + ' ' + db.toFixed(2) + ' dB');
      }
      const ctx = new OfflineAudioContext(1, rate, rate);
      const player = new T.Sfx(ctx, { destination: ctx.destination });
      player.load(parsed.bank);
      const t0 = performance.now();
      await player.bake();
      return {
        check: 'sfx',
        pass: worst < 0.5 && player.isBaked,
        sounds: rows,
        bakeMs: Math.round(performance.now() - t0),
        kb: Math.round(player.bakedBytes / 1000),
      };
    } catch (e) {
      return { error: String(e && e.stack || e) };
    }
  })()`);
  if (!sfx || sfx.pass !== true) ok = false;
  console.log(JSON.stringify(sfx ?? { check: 'sfx', pass: false, error: 'no result' }));

  console.log(JSON.stringify({ ok }));
  process.exitCode = ok ? 0 : 1;
} catch (error) {
  console.error('bake check failed:', error);
  process.exitCode = 1;
} finally {
  await b?.close().catch(() => {});
  await server.close();
}
