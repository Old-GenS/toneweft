// Click check: plays every measured patch across its range (every 3rd semitone, soft and loud, held
// 0.4 s, a new note every 0.5 s) alone with no reverb or delay, drive switched off (distortion's
// clipped edges are its sound, not clicks), and reports clicks: a sample-to-sample jump far above
// its 10 ms neighbourhood. Fails when any patch clicks.
//   npm run check:clicks
import { openEdge } from './cdp.mjs';
import { startServer } from './server.mjs';
const server = await startServer(); const b = await openEdge();
try {
  await b.goto(server.url, 2500);
  const base = new URL(server.url).pathname;
  const rows = await b.ev(`(async () => {
    const { createVoiceKit, playSynth } = await import(${JSON.stringify(base + 'src/audio/voices.ts')});
    const { INSTRUMENTS } = await import(${JSON.stringify(base + 'src/audio/instruments.ts')});
    const out = [];
    for (const [id, p] of Object.entries(INSTRUMENTS)) {
      if (p.kind !== 'synth' || !(p.measured || p.piano)) continue;
      const patch = { ...p, drive: 0, sends: { reverb: 0, delay: 0 } };
      const notes = [];
      for (let m = 36; m <= 96; m += 3) for (const v of [50, 110]) notes.push([m, v]);
      const rate = 48000, step = 0.5;
      const ctx = new OfflineAudioContext(1, Math.ceil(rate * (notes.length * step + 1)), rate);
      const kit = createVoiceKit(ctx);
      // Wait for the measured-note worklet, so the check plays the path the engine uses.
      if (!(await kit.measuredWorkletLoad)) throw new Error('the measured-note worklet did not load');
      notes.forEach(([m, v], k) => playSynth(kit, patch, m, 0.05 + k * step, 0.4, (v / 127) * patch.gain, ctx.destination, [], v));
      const x = (await ctx.startRendering()).getChannelData(0);
      let peak = 0; for (const s of x) peak = Math.max(peak, Math.abs(s));
      const win = 480, hits = [];
      for (let s = 0; s + win <= x.length; s += win) {
        let max = 0; const seg = new Float32Array(win);
        for (let i = 0; i < win; i++) { const j = s + i; const d = j >= 2 ? Math.abs(x[j] - 2 * x[j - 1] + x[j - 2]) : 0; seg[i] = d; if (d > max) max = d; }
        seg.sort(); const med = seg[win / 2] + 1e-7;
        // Relative to the patch's own peak, so loud and quiet patches are judged alike.
        if (max > 25 * med && max > 0.05 * peak) { const k = Math.floor((s / rate - 0.05) / step); hits.push([notes[k] ? notes[k].join('@v') : '?', Number((max / peak).toFixed(3))]); }
      }
      hits.sort((a, c) => c[1] - a[1]);
      out.push([id, hits.length, hits.slice(0, 3).map((h) => h[0] + ' ' + h[1]).join(', ')]);
    }
    return out;
  })()`);
  for (const [id, n, worst] of rows) console.log(`${id.padEnd(16)} ${String(n).padStart(3)} clicks${n ? '  worst: ' + worst : ''}`);
  const clicked = rows.filter(([, n]) => n > 0).length;
  console.log(JSON.stringify({ patches: rows.length, clicked, ok: clicked === 0 }));
  process.exitCode = clicked === 0 ? 0 : 1;
} finally { await b.close(); await server.close(); }
