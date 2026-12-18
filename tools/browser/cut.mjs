// Cut check: plays a chord on each patch below, cuts it short mid-note the way pause, seek, a style
// change or the oscillator budget does (Voice.stop), and fails if the cut clicks (a sample-to-sample
// jump during the cut larger than any while the chord plays) or if booking the cut changes the
// sound before it (more than 0.5 dB against the same chord left to play on). The stop is booked
// before the render, as the engine books ahead, which is where a fade without a pinned start shows.
//   npm run check:cut
import { openEdge } from './cdp.mjs';
import { startServer } from './server.mjs';

const PATCHES = ['grand-piano', 'clean-guitar', 'pick-bass', 'marimba', 'saw-lead', 'warm-pad', 'synth-bass', 'choir-aah'];
const server = await startServer();
const b = await openEdge();
try {
  await b.goto(server.url, 2500);
  const base = new URL(server.url).pathname;
  const rows = await b.ev(`(async () => { try {
    const { createVoiceKit, playSynth, bankableMeasured, bankableVoice, createOfflineMeasuredBank } = await import(${JSON.stringify(base + 'src/audio/voices.ts')});
    const { INSTRUMENTS } = await import(${JSON.stringify(base + 'src/audio/instruments.ts')});
    const rate = 48000, start = 0.1, cut = 0.8, hold = 1.5;
    const render = async (patch, stop) => {
      const ctx = new OfflineAudioContext(1, rate * 2, rate);
      const kit = createVoiceKit(ctx);
      if (!(await kit.measuredWorkletLoad)) throw new Error('the measured-note worklet did not load');
      if (bankableMeasured(patch)) {
        const voices = [60, 64, 67].map((m) => {
          const bv = bankableVoice(kit, patch, m, start, hold, 0.3, 90, []);
          if (stop) bv.record.stopAt = cut;
          return { plan: bv.plan, record: bv.record };
        });
        createOfflineMeasuredBank(ctx, patch, ctx.destination, voices);
      } else {
        const voices = [60, 64, 67].map((m) => playSynth(kit, patch, m, start, hold, 0.3, ctx.destination, [], 90));
        if (stop) voices.forEach((v) => v.stop(cut));
      }
      return (await ctx.startRendering()).getChannelData(0);
    };
    const out = [];
    for (const id of ${JSON.stringify(PATCHES)}) {
      const patch = { ...INSTRUMENTS[id], sends: { reverb: 0, delay: 0 } };
      const whole = await render(patch, false);
      const x = await render(patch, true);
      let peak = 0; for (const s of whole) peak = Math.max(peak, Math.abs(s));
      const jump = (a, z) => { let m = 0; for (let j = Math.round(a * rate); j < Math.round(z * rate); j++) m = Math.max(m, Math.abs(x[j] - 2 * x[j - 1] + x[j - 2])); return m / peak; };
      const db = (y, a, z) => { let s = 0; for (let j = Math.round(a * rate); j < Math.round(z * rate); j++) s += y[j] * y[j]; return 10 * Math.log10(s / ((z - a) * rate) + 1e-20); };
      const playing = jump(start + 0.1, cut - 0.01);
      const atCut = jump(cut - 0.005, cut + 0.06);
      const before = db(x, cut - 0.2, cut) - db(whole, cut - 0.2, cut);
      out.push({ id, playing: Number(playing.toFixed(4)), atCut: Number(atCut.toFixed(4)), before: Number(before.toFixed(2)), ok: atCut <= playing * 1.1 + 1e-4 && Math.abs(before) <= 0.5 });
    }
    return out;
  } catch (error) { return [{ error: String(error) }]; } })()`);
  if (rows[0]?.error) throw new Error(rows[0].error);
  for (const r of rows) {
    console.log(`${r.id.padEnd(14)} jump at the cut ${r.atCut} (playing: ${r.playing}), level before the cut ${r.before >= 0 ? '+' : ''}${r.before} dB  ${r.ok ? 'ok' : 'FAIL'}`);
  }
  const failed = rows.filter((r) => !r.ok).length;
  console.log(JSON.stringify({ patches: rows.length, failed, ok: failed === 0 }));
  process.exitCode = failed === 0 ? 0 : 1;
} finally {
  await b.close();
  await server.close();
}
