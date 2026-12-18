// Measured-note CPU check: renders a dense measured-piano song twice through the offline render
// path (once with the measured-note AudioWorklet, once with the oscillator fallback) and compares
// the render times, then renders single notes both ways and compares level and difference signal.
// Fails unless the worklet is at least 3x faster, within 0.5 dB and 30 dB under the note after the
// first 0.1 s (the knock's noise differs between the paths).
//   npm run check:measured-cpu
import { openEdge } from './cdp.mjs';
import { startServer } from './server.mjs';

const server = await startServer();
let browser;
try {
  browser = await openEdge();
  await browser.goto(server.url, 2500);
  const base = new URL(server.url).pathname;
  const result = await browser.ev(`(async () => {
    try {
      const { parseSong } = await import(${JSON.stringify(base + 'src/music/song.ts')});
      const { buildTimeline } = await import(${JSON.stringify(base + 'src/music/timing.ts')});
      const { Engine } = await import(${JSON.stringify(base + 'src/audio/engine.ts')});
      const { createVoiceKit, playSynth, bankableVoice, createOfflineMeasuredBank } = await import(${JSON.stringify(base + 'src/audio/voices.ts')});
      const { INSTRUMENTS } = await import(${JSON.stringify(base + 'src/audio/instruments.ts')});

      // Six piano tracks, each playing a four-note chord every beat; /4 takes the beat and =/1
      // rings for a whole note, so many measured notes overlap.
      const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
      const note = (midi) => NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
      const roots = [36, 40, 45, 50, 55, 60];
      let text = 'title: Measured CPU\\ncomposer: original\\nyear: 2026\\nsource: original\\ncategory: originals\\n' +
        'style: cinematic\\nkey: C major\\ntempo: 60\\ntime: 4/4\\n';
      for (let track = 0; track < 6; track += 1) {
        text += '\\ntrack piano' + track + ' role=chords inst=grand-piano\\n';
        for (let bar = 0; bar < 16; bar += 1) {
          const tokens = [];
          for (let beat = 0; beat < 4; beat += 1) {
            const root = roots[track] + ((bar * 4 + beat + track) % 8);
            const pitches = [root, root + 4, root + 7, root + 12].map(note);
            const velocity = 60 + ((bar * 4 + beat + track * 5) % 31);
            tokens.push('[' + pitches.join(' ') + ']/4=/1:' + velocity);
          }
          text += '| ' + tokens.join(' ') + ' |\\n';
        }
      }
      const parsed = parseSong(text);
      if (!parsed.ok) return { error: parsed.errors.slice(0, 5).join('\\n') };
      const song = parsed.song;

      const renderDense = async (useWorklet) => {
        const duration = buildTimeline(song).duration;
        const ctx = new OfflineAudioContext(2, Math.ceil((duration + 3) * 44100), 44100);
        const engine = new Engine(ctx);
        engine.load(song);
        engine.setStyle('cinematic');
        await engine.ready();
        if (useWorklet && !engine.voiceKit.measuredWorklet) throw new Error('the measured worklet did not load');
        if (!useWorklet) engine.voiceKit.measuredWorklet = false;
        engine.bookOffline(ctx);
        const started = performance.now();
        await ctx.startRendering();
        const ms = performance.now() - started;
        engine.dispose();
        return ms;
      };

      const renderNote = async (id, midi, useWorklet) => {
        const patch = INSTRUMENTS[id];
        if (!patch || patch.kind !== 'synth') throw new Error('no synth patch ' + id);
        const rate = 44100;
        const ctx = new OfflineAudioContext(1, Math.ceil(rate * 2.2), rate);
        const kit = createVoiceKit(ctx);
        await kit.measuredWorkletLoad;
        if (useWorklet && !kit.measuredWorklet) throw new Error('the measured worklet did not load');
        if (!useWorklet) kit.measuredWorklet = false;
        playSynth(kit, patch, midi, 0.05, 1.5, (90 / 127) * patch.gain, ctx.destination, [], 90);
        const rendered = await ctx.startRendering();
        return rendered.getChannelData(0);
      };

      const renderBankNote = async (id, midi) => {
        const patch = INSTRUMENTS[id];
        if (!patch || patch.kind !== 'synth') throw new Error('no synth patch ' + id);
        const rate = 44100;
        const ctx = new OfflineAudioContext(1, Math.ceil(rate * 2.2), rate);
        const kit = createVoiceKit(ctx);
        await kit.measuredWorkletLoad;
        if (!kit.measuredWorklet) throw new Error('the measured worklet did not load');
        const bv = bankableVoice(kit, patch, midi, 0.05, 1.5, (90 / 127) * patch.gain, 90, []);
        createOfflineMeasuredBank(ctx, patch, ctx.destination, [{ plan: bv.plan, record: bv.record }]);
        const rendered = await ctx.startRendering();
        return rendered.getChannelData(0);
      };

      const workletMs = await renderDense(true);
      const oscillatorMs = await renderDense(false);
      const speedup = oscillatorMs / workletMs;

      const rate = 44100;
      const from = Math.round(0.1 * rate);
      const to = Math.round(1.5 * rate);
      const rms = (samples) => {
        let sum = 0;
        for (let i = from; i < to; i += 1) sum += samples[i] * samples[i];
        return Math.sqrt(sum / (to - from));
      };
      const db = (value) => 20 * Math.log10(value + 1e-12);
      let worstLevelDb = 0;
      let worstDiffDb = -Infinity;
      let worstBankLevelDb = 0;
      let worstBankDiffDb = -Infinity;
      for (const id of ['grand-piano', 'clean-guitar', 'marimba']) {
        for (const midi of [48, 60, 72]) {
          const worklet = await renderNote(id, midi, true);
          const oscillator = await renderNote(id, midi, false);
          const workletRms = rms(worklet);
          const oscillatorRms = rms(oscillator);
          worstLevelDb = Math.max(worstLevelDb, Math.abs(db(workletRms) - db(oscillatorRms)));
          let sum = 0;
          for (let i = from; i < to; i += 1) {
            const difference = worklet[i] - oscillator[i];
            sum += difference * difference;
          }
          const differenceRms = Math.sqrt(sum / (to - from));
          const ratioDb = db(differenceRms) - db((workletRms + oscillatorRms) / 2);
          worstDiffDb = Math.max(worstDiffDb, ratioDb);
          // The per-track voice bank (Engine's path) must match the oscillator fallback too.
          const bank = await renderBankNote(id, midi);
          const bankRms = rms(bank);
          worstBankLevelDb = Math.max(worstBankLevelDb, Math.abs(db(bankRms) - db(oscillatorRms)));
          let bankSum = 0;
          for (let i = from; i < to; i += 1) {
            const difference = bank[i] - oscillator[i];
            bankSum += difference * difference;
          }
          const bankRatioDb = db(Math.sqrt(bankSum / (to - from))) - db((bankRms + oscillatorRms) / 2);
          worstBankDiffDb = Math.max(worstBankDiffDb, bankRatioDb);
        }
      }

      const ok =
        speedup >= 3 &&
        worstLevelDb <= 0.5 &&
        worstDiffDb <= -30 &&
        worstBankLevelDb <= 0.5 &&
        worstBankDiffDb <= -30;
      return {
        oscillatorMs: Number(oscillatorMs.toFixed(1)),
        workletMs: Number(workletMs.toFixed(1)),
        speedup: Number(speedup.toFixed(2)),
        worstLevelDb: Number(worstLevelDb.toFixed(2)),
        worstDiffDb: Number(worstDiffDb.toFixed(2)),
        worstBankLevelDb: Number(worstBankLevelDb.toFixed(2)),
        worstBankDiffDb: Number(worstBankDiffDb.toFixed(2)),
        ok,
      };
    } catch (error) {
      return { error: String(error && error.stack || error) };
    }
  })()`);
  if (!result || result.error) throw new Error(result ? result.error : 'the browser returned no result');
  console.log(JSON.stringify(result));
  process.exitCode = result.ok ? 0 : 1;
} finally {
  await browser?.close().catch(() => {});
  await server.close();
}
