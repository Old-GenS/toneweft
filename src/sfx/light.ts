// Sound effects are light: a few layers each. For the tools; a game plays whatever it is given.
import type { SfxBank, SfxSound } from './parse';

/** How many layers a sound may have sounding at once. The library's and EmberSwarm's have at most 9, most 2 to 4. */
export const MOST_LAYERS = 10;

/** The most layers a sound has sounding at once, as a song is judged by its oscillators at once. */
export function layersAtOnce({ layers }: Pick<SfxSound, 'layers'>): number {
  return Math.max(...layers.map(({ at }) => layers.filter((other) => other.at <= at && at < other.at + other.dur - 1e-6).length));
}

/** An error for each sound with too many. */
export function tooHeavy(bank: SfxBank): string[] {
  return bank.sounds.filter((sound) => layersAtOnce(sound) > MOST_LAYERS).map((sound) =>
    `line ${sound.line}: '${sound.name}' has ${layersAtOnce(sound)} layers at once, and a sound effect has at most ${MOST_LAYERS}. Write it with 2 to 4, or let the game play a real recording`);
}
