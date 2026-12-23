const LETTER_SEMITONES: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const PITCH_PATTERN = /^[A-G](#|b)?[0-8]$/;

/** Parses a note name like `C4`, `F#5`, or `Bb3` into a MIDI number. */
export function parsePitch(name: string): number | null {
  if (!PITCH_PATTERN.test(name)) return null;
  const letter = name[0];
  const accidental = name[1] === '#' ? 1 : name[1] === 'b' ? -1 : 0;
  const octave = Number(name[name.length - 1]);
  return (octave + 1) * 12 + LETTER_SEMITONES[letter] + accidental;
}

export function midiToFreq(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

/** The ways to spell the twelve pitch classes: all sharps, all flats, or the usual mix of both. */
export const NOTE_NAMES = {
  sharps: ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'],
  flats: ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'],
  mixed: ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'],
} as const satisfies Record<string, readonly string[]>;

/** A MIDI number as a note name with its octave (60 is `C4`), spelled from `names`. */
export function midiName(midi: number, names: readonly string[] = NOTE_NAMES.sharps): string {
  const semitone = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${names[semitone]}${octave}`;
}
