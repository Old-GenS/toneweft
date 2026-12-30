// One thing to fix in a song, as `toneweft check <song>` lists it.
export interface Problem {
  /** What is wrong and where: `bars 1-8: choir is 35 LU under cello`. */
  what: string;
  /** The edit to try, as an instruction. */
  fix: string;
}

/** Bar numbers as short text: [1, 2, 3, 21] is `bars 1-3, 21`. */
export function barsText(bars: readonly number[]): string {
  const sorted = [...new Set(bars)].sort((a, b) => a - b);
  const runs: [number, number][] = [];
  for (const bar of sorted) {
    const last = runs[runs.length - 1];
    if (last && bar === last[1] + 1) last[1] = bar;
    else runs.push([bar, bar]);
  }
  const text = runs.map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(', ');
  return `${sorted.length === 1 ? 'bar' : 'bars'} ${text}`;
}
