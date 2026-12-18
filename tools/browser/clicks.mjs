// Click check: plays measured patches alone with no reverb or delay, drive switched off (distortion's
// clipped edges are its sound, not clicks), through the measured-note AudioWorklet, and reports
// clicks: a sample-to-sample jump far above its 10 ms neighbourhood. Fails when any patch clicks.
// Prints each patch's result as soon as it is done.
//   npm run check:clicks                  every 3rd semitone (36-96), soft and loud: a quick pass
//   npm run check:clicks -- --all         every note (MIDI 28-100) at all 6 velocity steps: the full
//                                         pass a new or re-measured instrument must clear (about a
//                                         minute or two per patch)
//   npm run check:clicks -- --all clean-guitar marimba   only the named patches
import { openEdge } from './cdp.mjs';
import { startServer } from './server.mjs';

const args = process.argv.slice(2);
const all = args.includes('--all');
const only = args.filter((arg) => !arg.startsWith('--'));
const server = await startServer();
const b = await openEdge();
try {
  await b.goto(server.url, 2500);
  const base = new URL(server.url).pathname;
  const ids = await b.ev(`(async () => {
    const { INSTRUMENTS } = await import(${JSON.stringify(base + 'src/audio/instruments.ts')});
    return Object.entries(INSTRUMENTS).filter(([, p]) => p.kind === 'synth' && (p.measured || p.piano)).map(([id]) => id);
  })()`);
  const chosen = only.length ? ids.filter((id) => only.includes(id)) : ids;
  const unknown = only.filter((id) => !ids.includes(id));
  if (unknown.length) throw new Error(`not a measured patch: ${unknown.join(', ')}`);
  let clicked = 0;
  for (const id of chosen) {
    const result = await b.ev(`(async () => { try {
      const { createVoiceKit, playSynth, bankableMeasured, bankableVoice, createOfflineMeasuredBank } = await import(${JSON.stringify(base + 'src/audio/voices.ts')});
      const { INSTRUMENTS } = await import(${JSON.stringify(base + 'src/audio/instruments.ts')});
      const p = INSTRUMENTS[${JSON.stringify(id)}];
      const patch = { ...p, drive: 0, sends: { reverb: 0, delay: 0 } };
      const notes = [];
      if (${all}) { for (let m = 28; m <= 100; m += 1) for (const v of [11, 32, 53, 75, 96, 117]) notes.push([m, v]); }
      else { for (let m = 36; m <= 96; m += 3) for (const v of [50, 110]) notes.push([m, v]); }
      const rate = 48000, step = 0.5, hold = 0.4, lead = 0.05;
      const ctx = new OfflineAudioContext(1, Math.ceil(rate * (notes.length * step + 1)), rate);
      const kit = createVoiceKit(ctx);
      // Wait for the measured-note worklet, so the check plays the path the engine uses.
      if (!(await kit.measuredWorkletLoad)) return { error: 'the measured-note worklet did not load' };
      if (bankableMeasured(patch)) {
        const voices = [];
        notes.forEach(([m, v], k) => {
          const bv = bankableVoice(kit, patch, m, lead + k * step, hold, (v / 127) * patch.gain, v, []);
          voices.push({ plan: bv.plan, record: bv.record });
        });
        createOfflineMeasuredBank(ctx, patch, ctx.destination, voices);
      } else {
        notes.forEach(([m, v], k) => playSynth(kit, patch, m, lead + k * step, hold, (v / 127) * patch.gain, ctx.destination, [], v));
      }
      const x = (await ctx.startRendering()).getChannelData(0);
      let peak = 0; for (const s of x) peak = Math.max(peak, Math.abs(s));
      const win = 480, hits = [];
      for (let s = 0; s + win <= x.length; s += win) {
        let max = 0, at = s; const seg = new Float32Array(win);
        for (let i = 0; i < win; i++) {
          const j = s + i; const d = j >= 2 ? Math.abs(x[j] - 2 * x[j - 1] + x[j - 2]) : 0;
          seg[i] = d; if (d > max) { max = d; at = j; }
        }
        seg.sort(); const med = seg[win / 2] + 1e-7;
        // Relative to the patch's own peak, so loud and quiet patches are judged alike.
        if (max > 25 * med && max > 0.05 * peak) {
          const t = at / rate - lead; const k = Math.floor(t / step);
          const note = notes[k];
          hits.push({ note: note ? 'midi ' + note[0] + ' v' + note[1] : '?', into: Number((t - k * step).toFixed(3)), size: Number((max / peak).toFixed(3)) });
        }
      }
      hits.sort((a, c) => c.size - a.size);
      return { notes: notes.length, hits };
    } catch (error) { return { error: String(error) }; } })()`);
    if (result.error) throw new Error(`${id}: ${result.error}`);
    const { hits } = result;
    if (hits.length) clicked += 1;
    const worst = hits.slice(0, 4).map((h) => `${h.note} at ${h.into} s (${h.size} of peak)`).join(', ');
    console.log(`${id.padEnd(16)} ${String(hits.length).padStart(3)} clicks in ${result.notes} notes${hits.length ? '  worst: ' + worst : ''}`);
  }
  console.log(JSON.stringify({ patches: chosen.length, clicked, all, ok: clicked === 0 }));
  process.exitCode = clicked === 0 ? 0 : 1;
} finally {
  await b.close();
  await server.close();
}
