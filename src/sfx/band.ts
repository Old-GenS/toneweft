// How a `band` layer sounds: noise through two equal band-pass filters, half an octave wide together. Shared
// by the player and by the tool that measures recordings into bands, so what is fitted is what is heard.

/** Q of each of the two filters. */
export const BAND_Q = 1.85;
/** Samples of noise: as long as the longest layer, so nothing repeats. */
export const NOISE_SECONDS = 5.1;
/** The same noise every time, from -1 to 1, so a sound is the one that was measured. */
export function bandNoise(sampleRate: number): Float32Array<ArrayBuffer> {
  const noise = new Float32Array(Math.floor(NOISE_SECONDS * sampleRate));
  let seed = 1;
  for (let i = 0; i < noise.length; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    noise[i] = seed / 2 ** 31 - 1;
  }
  return noise;
}

/** What `squash` does to a sample: quiet ones pass, loud ones bend over and never go past `ceiling`. */
export const squashed = (x: number, ceiling: number): number => ceiling * Math.tanh(x / ceiling);

/** The gain that brings the filtered noise to 0 dB, measured as an average (RMS). */
export function bandGain(hertz: number, sampleRate: number): number {
  const width = (Math.PI / 4) * (hertz / BAND_Q);
  return Math.sqrt((3 * sampleRate) / (2 * width));
}
