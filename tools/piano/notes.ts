// The piano note list: every third semitone from A0 to C8, played low to high in each take.
// Recording, splitting, analysis and the comparison page all use this one list.

export const FIRST_NOTE = 21; // A0
export const LAST_NOTE = 108; // C8
export const STEP = 3;

/** The MIDI notes of one take, low to high. */
export const NOTES: number[] = Array.from({ length: (LAST_NOTE - FIRST_NOTE) / STEP + 1 }, (_, i) => FIRST_NOTE + i * STEP);

/** The three takes, softest first, with the MIDI velocity each one stands for. */
export const LAYERS = [
  { name: 'soft', velocity: 40 },
  { name: 'medium', velocity: 80 },
  { name: 'hard', velocity: 115 },
] as const;

export type LayerName = (typeof LAYERS)[number]['name'];

const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

/** A MIDI note as a name with flats, like "Eb4" (middle C is C4). */
export function noteName(midi: number): string {
  return `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

/** Equal-tempered frequency at A4 = 440 Hz. */
export function noteHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}
