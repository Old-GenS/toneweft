// Patch levels: renders the same four-note phrase (root, third, fifth, octave, at velocity 90) on
// each bank patch offline and prints its RMS and peak, so a new patch can be level-matched to the one
// it replaces before a style swaps it in. Match RMS within about 1 dB; for a plucked or struck patch
// that rings out, RMS reads low, so split the difference with the peak instead of matching RMS.
// A patch level-matched by RMS can still be buried if more of its energy sits under 300 Hz than the
// patch it replaces, so compare the energy split too.
// It starts its own Vite server on a free port, because it imports the audio modules straight from
// src/, and stops it when done.
//   npm run levels -- <bank-id:midi,bank-id:midi,...>
//   npm run levels -- lead-saw:67,oboe:67,round-bass:40,string-bass:40
import { openEdge } from './cdp.mjs';
import { startServer } from './server.mjs';

const [list] = process.argv.slice(2);
if (!list) {
  console.log('usage: npm run levels -- <bank-id:midi,...>');
  process.exit(1);
}
const server = await startServer();
const b = await openEdge();
try {
  await b.goto(server.url, 3000);
  const base = new URL(server.url).pathname;
  const out = await b.ev(`(async () => {
    const V = await import(${JSON.stringify(base + 'src/audio/voices.ts')});
    const I = await import(${JSON.stringify(base + 'src/audio/instruments.ts')});
    const C = await import(${JSON.stringify(base + 'src/audio/curves.ts')});
    const res = {};
    for (const item of ${JSON.stringify(list.split(','))}) {
      const [id, m = '60'] = item.split(':');
      const patch = I.INSTRUMENTS[id];
      if (!patch || patch.kind !== 'synth') { res[item] = null; continue; }
      const midi = Number(m);
      const rate = 48000;
      const ctx = new OfflineAudioContext(1, rate * 3, rate);
      const kit = V.createVoiceKit(ctx);
      const velocity = 90;
      [0, 4, 7, 12].forEach((step, i) =>
        V.playSynth(kit, patch, midi + step, 0.02 + i * 0.5, 0.45, C.noteGain(patch.gain, velocity, 1), ctx.destination, [], velocity));
      const rendered = await ctx.startRendering();
      const buf = rendered.getChannelData(0);
      let sq = 0, peak = 0;
      const n = rate * 2;
      for (let i = 0; i < n; i += 1) { sq += buf[i] * buf[i]; peak = Math.max(peak, Math.abs(buf[i])); }
      const bandSq = async (type, hz) => {
        const bandCtx = new OfflineAudioContext(1, rendered.length, rate);
        const source = bandCtx.createBufferSource();
        source.buffer = rendered;
        const filter = bandCtx.createBiquadFilter();
        filter.type = type;
        filter.frequency.value = hz;
        filter.Q.value = 0.7;
        source.connect(filter);
        filter.connect(bandCtx.destination);
        source.start(0);
        const band = (await bandCtx.startRendering()).getChannelData(0);
        let sum = 0;
        for (let i = 0; i < n; i += 1) sum += band[i] * band[i];
        return sum;
      };
      const low = await bandSq('lowpass', 300);
      const high = await bandSq('highpass', 3000);
      const pct = (value) => Math.round((value / (sq + 1e-12)) * 100);
      const lowPct = pct(low);
      const highPct = pct(high);
      res[item] = { rms: (10 * Math.log10(sq / n + 1e-12)).toFixed(1), peak: (20 * Math.log10(peak + 1e-6)).toFixed(1),
        low: lowPct, mid: Math.max(0, 100 - lowPct - highPct), high: highPct };
    }
    return res;
  })()`);
  for (const [k, v] of Object.entries(out)) {
    if (!v) console.log(k.padEnd(22), 'not a synth patch in the bank');
    else console.log(k.padEnd(22), 'rms', v.rms.padStart(6), 'dB   peak', v.peak.padStart(6),
      'dB   energy low/mid/high', `${v.low}/${v.mid}/${v.high}%`);
  }
} finally {
  await b.close();
  await server.close();
}
