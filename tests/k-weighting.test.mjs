import { describe, expect, it } from 'vitest';
import { kWeighting } from '../tools/browser/k-weighting.mjs';

const RATE = 48000;

function fakeContext() {
  const param = () => ({ value: 0 });
  return {
    createBiquadFilter: () => ({ type: '', frequency: param(), gain: param(), Q: param(), to: null, connect(node) { this.to = node; } }),
  };
}

/** A biquad's gain in dB at `hz`. */
function gainDb([b0, b1, b2, a0, a1, a2], hz) {
  const w = (2 * Math.PI * hz) / RATE;
  const power = (c0, c1, c2) => (c0 + c1 * Math.cos(w) + c2 * Math.cos(2 * w)) ** 2 + (c1 * Math.sin(w) + c2 * Math.sin(2 * w)) ** 2;
  return 10 * Math.log10(power(b0, b1, b2) / power(a0, a1, a2));
}

/** The coefficients the Web Audio spec gives a high-pass with these settings; its Q is in dB. */
function webAudioHighpass(node) {
  const w = (2 * Math.PI * node.frequency.value) / RATE;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * 10 ** (node.Q.value / 20));
  return [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha];
}

// The high-pass as BS.1770-4 prints it, at 48 kHz.
const STANDARD = [1, -2, 1, 1, -1.99004745483398, 0.99007225036621];

describe('kWeighting', () => {
  it('has the BS.1770 high-pass, with its Q converted to dB', () => {
    const { input, output } = kWeighting(fakeContext());
    expect(input.type).toBe('highshelf');
    expect(input.to).toBe(output);
    expect(output.type).toBe('highpass');
    for (const hz of [20, 30, 40, 60, 100, 200, 500, 1000, 5000]) {
      expect(Math.abs(gainDb(webAudioHighpass(output), hz) - gainDb(STANDARD, hz)), `${hz} Hz`).toBeLessThan(0.1);
    }
  });
});
