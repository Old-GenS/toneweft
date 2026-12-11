// Small DSP helpers for the measured-instrument analysis: an in-place radix-2 FFT and a Hann window.

/** In-place complex FFT; `re` and `im` must be the same power-of-two length. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const step = (-2 * Math.PI) / size;
    const wr = Math.cos(step);
    const wi = Math.sin(step);
    for (let start = 0; start < n; start += size) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < size / 2; k += 1) {
        const a = start + k;
        const b = a + size / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
}

const windows = new Map<number, Float64Array>();

export function hann(size: number): Float64Array {
  let window = windows.get(size);
  if (!window) {
    window = new Float64Array(size);
    for (let i = 0; i < size; i += 1) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
    windows.set(size, window);
  }
  return window;
}

/**
 * Magnitude spectrum of `samples` from `start`, Hann-windowed and scaled so a sine of amplitude A reads
 * A at its peak bin. Samples outside the array count as silence.
 */
export function spectrum(samples: Float32Array, start: number, size: number): Float64Array {
  const window = hann(size);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let i = 0; i < size; i += 1) {
    const at = start + i;
    re[i] = at >= 0 && at < samples.length ? samples[at] * window[i] : 0;
  }
  fft(re, im);
  const half = size / 2;
  const mags = new Float64Array(half);
  // Divide by the window's coherent gain; a real sine splits its energy between ± frequencies.
  let gain = 0;
  for (let i = 0; i < size; i += 1) gain += window[i];
  const scale = 2 / gain;
  for (let k = 0; k < half; k += 1) mags[k] = Math.hypot(re[k], im[k]) * scale;
  return mags;
}

/**
 * The largest peak in `mags` between bins `lo` and `hi`, refined by a parabola through the peak bin
 * and its neighbours: its fractional bin and its magnitude.
 */
export function peakIn(mags: Float64Array, lo: number, hi: number): { bin: number; mag: number } {
  const from = Math.max(1, Math.floor(lo));
  const to = Math.min(mags.length - 2, Math.ceil(hi));
  let best = from;
  for (let k = from; k <= to; k += 1) if (mags[k] > mags[best]) best = k;
  const a = Math.log(mags[best - 1] + 1e-12);
  const b = Math.log(mags[best] + 1e-12);
  const c = Math.log(mags[best + 1] + 1e-12);
  const denom = a - 2 * b + c;
  const shift = denom < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom)) : 0;
  return { bin: best + shift, mag: Math.exp(b - 0.25 * (a - c) * shift) };
}

export function nextPow2(n: number): number {
  let size = 1;
  while (size < n) size <<= 1;
  return size;
}

/** Ordinary least squares: the line y = a + b·x through the points, and its mean squared error. */
export function fitLine(xs: ArrayLike<number>, ys: ArrayLike<number>, from = 0, to = xs.length): { a: number; b: number; mse: number } {
  const n = to - from;
  if (n < 2) return { a: n === 1 ? ys[from] : 0, b: 0, mse: 0 };
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = from; i < to; i += 1) {
    sx += xs[i];
    sy += ys[i];
    sxx += xs[i] * xs[i];
    sxy += xs[i] * ys[i];
  }
  const denom = n * sxx - sx * sx;
  const b = denom === 0 ? 0 : (n * sxy - sx * sy) / denom;
  const a = (sy - b * sx) / n;
  let err = 0;
  for (let i = from; i < to; i += 1) err += (ys[i] - (a + b * xs[i])) ** 2;
  return { a, b, mse: err / n };
}

export function median(values: number[]): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((x, y) => x - y);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
