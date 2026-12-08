// Splits one take (a long recording of the note list, low to high) into one segment per note.
// A strike is a sudden rise in loudness, even over the previous note's ring, so notes need no
// silence between them. The strongest `count` rises win, so a creak or a bump in the room is
// dropped as long as it is quieter than the real strikes.

export interface Segment {
  /** Index in the note list. */
  index: number;
  /** First sample of the note (a few ms before the strike). */
  start: number;
  /** One past the last sample (just before the next strike, or the end of the take). */
  end: number;
  /** How far loudness jumped at the strike, in dB. */
  rise: number;
}

const FRAME_SECONDS = 0.005;
const WINDOW_SECONDS = 0.01;
/** Strikes closer together than this are one strike. */
const MIN_GAP_SECONDS = 0.6;

/** Loudness of the take in dB, one value per 5 ms frame. */
export function loudnessFrames(samples: Float32Array, sampleRate: number): { db: Float64Array; hop: number } {
  const hop = Math.round(FRAME_SECONDS * sampleRate);
  const width = Math.round(WINDOW_SECONDS * sampleRate);
  const frames = Math.max(0, Math.floor((samples.length - width) / hop) + 1);
  const db = new Float64Array(frames);
  for (let f = 0; f < frames; f += 1) {
    let sum = 0;
    const start = f * hop;
    for (let i = start; i < start + width; i += 1) sum += samples[i] * samples[i];
    db[f] = 10 * Math.log10(sum / width + 1e-12);
  }
  return { db, hop };
}

/**
 * Finds `count` strikes in the take and returns them as segments, in time order. Throws when it
 * finds fewer clear strikes than notes, naming how many it did find.
 */
export function splitTake(samples: Float32Array, sampleRate: number, count: number): Segment[] {
  const { db, hop } = loudnessFrames(samples, sampleRate);
  const sorted = [...db].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.05)] ?? -120;
  // A strike reaches within 35 dB of the take's loud level (its 99th percentile): soft treble notes
  // are quiet, but a take is played at one strength, so nothing real is far below the loudest.
  const loud = sorted[Math.floor(sorted.length * 0.99)] ?? 0;
  const lookback = Math.round(0.08 / FRAME_SECONDS);
  const candidates: { frame: number; rise: number }[] = [];
  // Before the take starts counts as the noise floor, so a strike at the very start is found too.
  const at = (f: number): number => (f < 0 ? floor : db[f]);
  for (let f = 0; f < db.length; f += 1) {
    let low = Infinity;
    for (let g = f - lookback; g < f; g += 1) low = Math.min(low, at(g));
    // Measure the rise over the next 20 ms, so a strike that builds over a few frames counts once.
    let high = db[f];
    for (let g = f; g < Math.min(db.length, f + 4); g += 1) high = Math.max(high, db[g]);
    const rise = high - low;
    if (rise >= 6 && high > loud - 35 && db[f] - at(f - 1) > 1.5) candidates.push({ frame: f, rise });
  }
  // Keep the steepest rise in each cluster, then the strongest `count` clusters.
  const gap = Math.round(MIN_GAP_SECONDS / FRAME_SECONDS);
  candidates.sort((a, b) => b.rise - a.rise);
  const chosen: { frame: number; rise: number }[] = [];
  for (const candidate of candidates) {
    if (chosen.every((c) => Math.abs(c.frame - candidate.frame) >= gap)) chosen.push(candidate);
  }
  if (chosen.length < count) {
    throw new Error(`found ${chosen.length} strikes, expected ${count}: is a note missing from the take?`);
  }
  const strikes = chosen.slice(0, count).sort((a, b) => a.frame - b.frame);
  const pre = Math.round(0.005 * sampleRate);
  return strikes.map((strike, index) => {
    const start = Math.max(0, strike.frame * hop - pre);
    const next = strikes[index + 1];
    const end = next ? Math.max(start + 1, next.frame * hop - pre) : samples.length;
    return { index, start, end, rise: Number(strike.rise.toFixed(1)) };
  });
}
