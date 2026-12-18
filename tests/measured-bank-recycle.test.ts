// A voice that comes back from the bank's pool must sound exactly like a fresh one: dropping a
// gated partial used to copy a reference over it, so recycled voices shared partial objects.
import { test, expect } from 'vitest';
import { MEASURED_BANK_SOURCE } from '../src/audio/measured-worklet';

function makeBank(opts: any) {
  const g: any = { sampleRate: 48000, currentTime: 0, registered: null as any };
  class AWP { port: any = { onmessage: null, postMessage() {} }; constructor(_o?: any) {} }
  const fn = new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', 'G',
    `with (G) { ${MEASURED_BANK_SOURCE} }`);
  fn(AWP, (_n: string, cls: any) => { g.registered = cls; }, 48000, new Proxy(g, { has: (_t, k) => k === 'currentTime' }));
  const proc = new g.registered({ processorOptions: opts });
  return { proc, g };
}
function render(b: any, seconds: number, startAt = 0) {
  const out: number[] = [];
  const blocks = Math.ceil((seconds * 48000) / 128);
  for (let k = 0; k < blocks; k += 1) {
    b.g.currentTime = startAt + (k * 128) / 48000;
    const buf = new Float32Array(128);
    b.proc.process([], [[buf]], {});
    out.push(...buf);
  }
  return out;
}
const plan = { partials: Array.from({ length: 8 }, (_, i) => ({ hz: 220 * (i + 1), early: 0.3 / (i + 1), late: 0.1 / (i + 1), earlyDecay: 0.2 * (i + 1), lateDecay: 1.5 })), knock: null };
const config = { decayTau: 0.1, sustain: 1, releaseTau: 0.05, releaseEnd: 0.45, level: 1, vibrato: null, filter: null };
const rec = (start: number, id: number) => ({ id, plan: 0, seed: 60, start, gain: 1, attack: 0.003, relAt: 0.5, filterStart: null, bends: null, stopAt: null });

test('recycled voice matches a fresh voice', () => {
  const a = makeBank({ sampleRate: 48000, config, plans: [plan], schedule: [rec(0, 1), rec(3, 2)] });
  const both = render(a, 4).slice(3 * 48000, 3 * 48000 + 4800);
  const f = makeBank({ sampleRate: 48000, config, plans: [plan], schedule: [rec(3, 2)] });
  const fresh = render(f, 4).slice(3 * 48000, 3 * 48000 + 4800);
  let maxDiff = 0; let peak = 0;
  for (let i = 0; i < fresh.length; i += 1) { maxDiff = Math.max(maxDiff, Math.abs(both[i] - fresh[i])); peak = Math.max(peak, Math.abs(fresh[i])); }



  expect(maxDiff).toBeLessThan(1e-4);
});
