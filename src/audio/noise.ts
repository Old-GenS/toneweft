/**
 * A fixed-seed linear congruential generator returning numbers in [0, 1), so generated buffers
 * (string excitations, hammer knocks, noise) are the same every time and never consume
 * Math.random.
 */
export function seededNoise(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}
