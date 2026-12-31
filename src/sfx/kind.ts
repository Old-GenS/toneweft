// A game says once, at the top of its `.sfx` file, whether its sounds are light or heavy, as a song names its style.
// The choice is the owner's; this only holds the file to it. For the tools: a game plays whatever it is given.
import type { SfxBank, SfxSound } from './parse';

/**
 * How many layers a light sound may have sounding at once. Of 100 sounds in the library and EmberSwarm, those written
 * by hand have at most 9 and those rebuilt from recordings at least 11.
 */
export const LIGHT_LAYERS = 10;

/** How heavy a sound is: the most layers sounding at once, as a song is judged by its oscillators at once. */
export function layersAtOnce({ layers }: Pick<SfxSound, 'layers'>): number {
  return Math.max(...layers.map(({ at }) => layers.filter((other) => other.at <= at && at < other.at + other.dur).length));
}

export function isHeavySound(sound: Pick<SfxSound, 'layers'>): boolean {
  return layersAtOnce(sound) > LIGHT_LAYERS;
}

/** What a file says its sounds are, with a `sounds:` line; light when it doesn't say. Null for a line that says neither. */
export function soundsKind(text: string): 'light' | 'heavy' | null {
  const lines = [...text.matchAll(/^[ \t]*sounds:(.*)$/gm)].map((match) => match[1].trim());
  if (lines.length === 0) return 'light';
  return lines.length === 1 && (lines[0] === 'light' || lines[0] === 'heavy') ? lines[0] : null;
}

/** An error for each heavy sound in a file of light ones. */
export function kindErrors(text: string, bank: SfxBank): string[] {
  const kind = soundsKind(text);
  if (kind === null) return ["say 'sounds: light' or 'sounds: heavy' once, at the top"];
  if (kind === 'heavy') return [];
  return bank.sounds.filter(isHeavySound).map((sound) =>
    `line ${sound.line}: '${sound.name}' is heavy, with ${layersAtOnce(sound)} layers at once, and this game's sounds are light (up to ${LIGHT_LAYERS}). Write a light one, or, if the owner wants heavy sounds, put 'sounds: heavy' at the top`);
}
