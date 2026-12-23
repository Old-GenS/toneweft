// The BS.1770 K-weighting filters, shared by every tool that measures loudness (balance,
// song-levels, render): a +4 dB shelf above about 1.7 kHz, then a gentle high-pass below about
// 40 Hz. Like gatedLoudness, this function is injected into page code with its own `toString()`, so
// it must use only its arguments, `Math`, and local variables: no imports, no outer bindings.
//   kWeighting(ctx) -> { input, output }, two connected BiquadFilterNodes
export function kWeighting(ctx) {
  const input = ctx.createBiquadFilter();
  input.type = 'highshelf';
  input.frequency.value = 1681.97;
  input.gain.value = 4;
  const output = ctx.createBiquadFilter();
  output.type = 'highpass';
  output.frequency.value = 38.13;
  // Web Audio reads a high-pass Q in dB, but the standard's 0.5 is linear. A plain 0.5 here boosts
  // the bass around 40 Hz by about 6.5 dB.
  output.Q.value = 20 * Math.log10(0.5);
  input.connect(output);
  return { input, output };
}
