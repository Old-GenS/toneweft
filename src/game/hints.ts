// Messages for the mistakes people make while wiring a game. Audio must never stop a game, so these go
// to the console, once each.

/** Single-letter edits between two words. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next.push(Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length];
}

/** ` Did you mean 'explosion'?` for a near miss, else the whole list; starts with a space. */
export function suggest(name: string, known: readonly string[]): string {
  if (known.length === 0) return '';
  const [best] = known
    .map((word) => ({ word, off: distance(name.toLowerCase(), word.toLowerCase()) }))
    .sort((x, y) => x.off - y.off);
  return best.off <= Math.max(1, Math.floor(name.length / 3)) ? ` Did you mean '${best.word}'?` : ` There is: ${known.join(', ')}.`;
}

/** Prints each message once, however often the game repeats the mistake. */
export class Hints {
  private readonly said = new Set<string>();

  error(message: string): void {
    if (this.said.has(message)) return;
    this.said.add(message);
    console.error(`toneweft: ${message}`);
  }
}
