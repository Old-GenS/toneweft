// Writing tick lengths as the score format's duration text: the reverse of what the parser reads.
// Free of the DOM and Web Audio.
import { TICKS_PER_WHOLE } from './song';

/**
 * Every length one duration can write, in ticks, with its text: 960 is `/4`, 1440 is `/4.`, 1680 is
 * `/4..` and 320 is `/8t`. Longest first.
 */
export const DURATIONS: ReadonlyMap<number, string> = new Map(
  [1, 2, 4, 8, 16, 32, 64]
    .flatMap((base) => ([['', 1], ['.', 1.5], ['..', 1.75], ['t', 2 / 3]] as const)
      .map(([suffix, factor]) => [Math.round((TICKS_PER_WHOLE / base) * factor), `/${base}${suffix}`] as const))
    .sort(([a], [b]) => b - a),
);

/** The duration that is exactly `ticks` long; throws when no single one is. */
export function durationText(ticks: number): string {
  const text = DURATIONS.get(ticks);
  if (text === undefined) throw new Error(`no duration for ${ticks} ticks`);
  return text;
}

/**
 * The fewest durations that add up to `ticks`, longest first: tie them together to write a length
 * no single duration has. `allowed` limits the lengths used, in ticks. Throws when none add up.
 */
export function splitDuration(ticks: number, allowed: Iterable<number> = DURATIONS.keys()): string[] {
  if (!Number.isInteger(ticks) || ticks < 0) throw new Error(`cannot write ${ticks} ticks`);
  const sizes = [...allowed].sort((a, b) => b - a);
  // fewest[t] is the least number of durations that make t ticks, and first[t] the longest to start with.
  const fewest = new Array<number>(ticks + 1).fill(Infinity);
  const first = new Array<number>(ticks + 1).fill(0);
  fewest[0] = 0;
  for (let t = 1; t <= ticks; t += 1) {
    for (const size of sizes) {
      if (size <= t && fewest[t - size] + 1 < fewest[t]) {
        fewest[t] = fewest[t - size] + 1;
        first[t] = size;
      }
    }
  }
  if (fewest[ticks] === Infinity) throw new Error(`cannot write ${ticks} ticks`);
  const out: string[] = [];
  for (let t = ticks; t > 0; t -= first[t]) out.push(durationText(first[t]));
  return out;
}
