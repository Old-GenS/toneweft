export const STYLES = ['synthwave', 'chiptune', 'orchestral', 'techno', 'lofi', 'cinematic', 'altrock', 'ambient', 'studio'] as const;
export type StyleId = (typeof STYLES)[number];

export const ROLES = ['lead', 'lead2', 'counter', 'pad', 'chords', 'bass', 'arp', 'drums'] as const;
export type Role = (typeof ROLES)[number];
export type PitchedRole = Exclude<Role, 'drums'>;

/** Inclusive MIDI note range allowed for each pitched role. */
export const ROLE_RANGES: Record<PitchedRole, readonly [number, number]> = {
  lead: [48, 96], lead2: [48, 96], counter: [41, 91], pad: [36, 84],
  chords: [36, 84], bass: [24, 60], arp: [36, 96],
};

/** Drum names used in `drums` tracks, mapped to General MIDI percussion numbers. */
export const DRUMS: Record<string, number> = {
  k: 36, rim: 37, s: 38, cl: 39, tl: 41, h: 42, tm: 45, oh: 46, cr: 49, th: 50, rd: 51, cb: 56,
};

// General MIDI percussion numbers by the drum that plays them. Hand percussion goes to the nearest
// kit piece: bongos and timbales to the high tom, congas and surdo lower, shakers and the guiro to
// the closed hi-hat, blocks and sticks to the rim. Whistles, the cuica and the vibraslap have none.
const GM_DRUMS: Record<string, readonly number[]> = {
  k: [35, 36],
  rim: [31, 33, 34, 37, 67, 68, 75, 76, 77],
  s: [38, 40, 91],
  cl: [39, 54, 85],
  tl: [41, 43, 64, 86, 87],
  tm: [45, 47, 62, 63, 66],
  th: [48, 50, 60, 61, 65],
  h: [42, 44, 69, 70, 73, 74, 80, 81, 82],
  oh: [46, 92],
  cr: [49, 52, 55, 57],
  rd: [51, 53, 59],
  cb: [56],
};
const DRUM_BY_MIDI = new Map(
  Object.entries(GM_DRUMS).flatMap(([name, numbers]) => numbers.map((midi) => [midi, name] as const)),
);

/** The drum name that plays a General MIDI percussion number, or null when none comes close. */
export function drumForMidi(midi: number): string | null {
  return DRUM_BY_MIDI.get(midi) ?? null;
}

export function isStyle(s: string): s is StyleId {
  return (STYLES as readonly string[]).includes(s);
}

export function isRole(s: string): s is Role {
  return (ROLES as readonly string[]).includes(s);
}
