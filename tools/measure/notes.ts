// Note names and the default note list (a piano's: every third semitone from A0 to C8, played low
// to high in each take, used when takes.json does not list a take's notes).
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

const PITCH_CLASS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** A note name with a flat or sharp, like "Eb4" or "F#2", as a MIDI note (middle C is C4). */
export function parseNote(name: string): number {
  const match = /^([A-G])(b|#)?(-?\d)$/.exec(name.trim());
  if (!match) throw new Error(`not a note name: ${name}`);
  const accidental = match[2] === 'b' ? -1 : match[2] === '#' ? 1 : 0;
  return PITCH_CLASS[match[1]] + accidental + (Number(match[3]) + 1) * 12;
}

/** A range as sample libraries name it, like "C4B4" or "Eb5", as the note names it covers. */
export function noteRange(range: string): string[] {
  const match = /^([A-G](?:b|#)?-?\d)([A-G](?:b|#)?-?\d)?$/.exec(range);
  if (!match) throw new Error(`bad range: ${range}`);
  const first = parseNote(match[1]);
  const last = match[2] ? parseNote(match[2]) : first;
  if (last < first) throw new Error(`bad range: ${range} (its second note is below its first)`);
  return Array.from({ length: last - first + 1 }, (_, i) => noteName(first + i));
}

/** Equal-tempered frequency at A4 = 440 Hz. */
export function noteHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}
