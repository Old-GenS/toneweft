import type { MeasuredModel } from './measured';

/** A patch's measured instrument: the model, its level and its octave shift. */
export interface MeasuredPart {
  level: number;          // like Osc.level
  model?: MeasuredModel;  // default DEFAULT_PIANO, the hand-set piano model
  octave?: number;        // octaves above the written note it sounds; default 0
}

/** The patch's measured instrument, from `measured` or the deprecated `piano` field. */
export function measuredPart(patch: { measured?: MeasuredPart; piano?: MeasuredPart }): MeasuredPart | undefined {
  return patch.measured ?? patch.piano;
}

/**
 * How many octaves from the written note a patch sounds: its plucked string's or measured
 * instrument's octave, or its loudest oscillator's (the first on a tie). Drum kits are 0.
 */
export function patchOctave(patch: Patch): number {
  if (patch.kind !== 'synth') return 0;
  if (patch.string) return patch.string.octave;
  const measured = measuredPart(patch);
  if (measured) return measured.octave ?? 0;
  let loudest: Osc | undefined;
  for (const osc of patch.oscs) if (!loudest || osc.level > loudest.level) loudest = osc;
  return loudest?.octave ?? 0;
}

export type Wave = 'sine' | 'square' | 'sawtooth' | 'triangle' | 'pulse12' | 'pulse25';

export interface Osc {
  /** The waveform: a pure sine, a rich sawtooth or square, a triangle, or a pulse at 12.5% or 25% duty. */
  wave: Wave;
  /** Octaves above (or below) the written note; 0 is unison, -1 an octave down. */
  octave: number;
  /** Fine tuning in cents (±50 is the next semitone); opposite signs thicken a pair. */
  detune: number;
  /** Mix level, 0 to 1; several oscillators sum, so levels near 0.5 each keep headroom. */
  level: number;
}

/** One formant: a band-pass peak at a fixed frequency, whatever note is played. */
export interface Formant {
  hz: number;   // centre frequency in Hz
  q: number;    // sharpness: centre frequency ÷ bandwidth
  gain: number; // level of this band, 0 to 1
}

/** Formants of sung vowels (an alto-like voice), loudest band first: use as `formants: VOWELS.ah`. */
export const VOWELS: Record<'ah' | 'oh' | 'oo' | 'ee', Formant[]> = {
  ah: [{ hz: 800, q: 10, gain: 1 }, { hz: 1150, q: 12.8, gain: 0.5 }, { hz: 2900, q: 24.2, gain: 0.25 }],
  oh: [{ hz: 450, q: 6.4, gain: 1 }, { hz: 800, q: 10, gain: 0.3 }, { hz: 2830, q: 28.3, gain: 0.15 }],
  oo: [{ hz: 325, q: 6.5, gain: 1 }, { hz: 700, q: 11.7, gain: 0.15 }, { hz: 2530, q: 14.9, gain: 0.08 }],
  ee: [{ hz: 270, q: 4.5, gain: 1 }, { hz: 2140, q: 23.8, gain: 0.3 }, { hz: 2950, q: 29.5, gain: 0.2 }],
};

/** How a patch's notes are generated: measured additive models, synth voices, or drum hits. */
export type PatchSource = 'measured' | 'synth' | 'drums';

export interface SynthPatch {
  /** Discriminates a synth patch from a drum kit. */
  kind: 'synth';
  /** How the voice is generated: 'measured' (additive partials, the heavy path) or 'synth'. */
  source: Exclude<PatchSource, 'drums'>;
  /** The display name, shown in the readout. */
  name: string;
  /** The oscillators layered into the voice; an empty list leaves only the plucked string. */
  oscs: Osc[];
  /** The amplitude envelope. */
  env: {
    /** Seconds to rise from silence to the peak. */
    attack: number;
    /** Seconds to fall from the peak toward the sustain level. */
    decay: number;
    /** The held level, 0–1 of the peak. */
    sustain: number;
    /** Seconds to fade to silence after the note ends. */
    release: number;
  };
  filter?: {
    /** Which edge the filter shapes: lowpass, highpass, or bandpass. */
    type: 'lowpass' | 'highpass' | 'bandpass';
    /** The corner frequency in Hz the filter settles back to. */
    hz: number;
    /** Resonance in dB-ish units, 0 to about 20; higher is sharper and whistles. */
    q: number;
    /** How far the filter envelope opens above `hz`, as a multiple; 1 leaves it still. */
    envAmount: number;
    /** Seconds for the filter envelope to fall back to `hz`. */
    envDecay: number;
  };
  /** A high-pass before the main filter, for clearing low-mid build-up from chord stabs. */
  highpass?: {
    /** Corner frequency in Hz. */
    hz: number;
    /** Resonance in dB-ish units; 0.7 is gentle, higher is sharper. */
    q: number;
  };
  /** 0–1: how much velocity controls the filter envelope. At 0 the envelope is fixed; at 1 a soft
   *  note gets no filter sweep and a hard note gets the full envAmount. */
  velFilter?: number;
  vibrato?: {
    /** LFO rate in Hz; around 5 is a singer's wobble, under 1 a slow drift. */
    rate: number;
    /** Peak pitch wobble in cents; 10–20 is a normal vibrato. */
    cents: number;
    /** Seconds the vibrato waits before fading in. */
    delay: number;
  };
  /** A stereo chorus/ensemble: two short modulated delay lines, one per side, around a dry centre. */
  chorus?: {
    /** LFO rate in Hz; 0.2–1 is a slow ensemble, 2–5 a wobble. */
    rate: number;
    /** Peak delay modulation in milliseconds; 2–5 ms is a classic chorus, 8+ a wide wobble. */
    depth: number;
    /** Wet level, 0–1; 0.15–0.3 is subtle, 0.4–0.6 is lush. */
    mix: number;
  };
  /** Two-operator FM: a sine modulator at note frequency × ratio wobbles the oscillators' pitch. */
  fm?: {
    ratio: number;     // modulator frequency ÷ note frequency; whole numbers are harmonic, others bell-like
    index: number;     // peak modulation depth (× note frequency); higher is brighter
    decay: number;     // seconds for the index to fall from its peak toward its floor
    attack?: number;   // seconds for the index to rise from its floor to its peak (a brass swell); default 0
    sustain?: number;  // the index floor as a fraction of the peak; default 0.05
    velocity?: number; // 0 to 1: how much a soft note lowers the peak (0 = velocity has no effect); default 0
    targets?: number[]; // indexes into `oscs` that the modulator drives; default every oscillator
  };
  /** A plucked string (Karplus-Strong) voiced with the oscillators. */
  string?: {
    octave: number;      // like Osc.octave: -1 sounds an octave below the written note
    level: number;       // like Osc.level
    decay: number;       // seconds for the string to fall 60 dB
    brightness: number;  // 0 (mellow, plain averaging) to 1 (bright, metallic)
    pick: number;        // pick position, 0.05 (near the bridge, thin) to 0.5 (middle, round)
  };
  /** A measured instrument (piano, mallets, plucked strings, bells): each note is rendered from a
   *  MeasuredModel (partials, decays, unison strings or measured ratios, hammer knock) and voiced
   *  with the oscillators, through the same filter and envelope. Velocity changes its tone as well
   *  as its level. Leave `env.sustain` at 1 so the note's own decay shapes it and the release acts
   *  as the damper. */
  measured?: MeasuredPart;
  /** @deprecated Use `measured`; still honoured when `measured` is not set. */
  piano?: MeasuredPart;
  /** Formant bands: the oscillators and string pass through these band-pass filters in parallel,
   *  summed, before drive, filter, and envelope. Fixed frequencies make a vowel or a reed body. */
  formants?: Formant[];
  /** Breath: band-passed noise mixed in with the oscillators and string, through the same
   *  formants, drive, filter, and envelope. A flute's air, a breathy pad. */
  breath?: {
    level: number; // mix level, 0 to 1, like Osc.level
    hz: number;    // centre of the noise band in Hz, fixed whatever note is played
    q: number;     // band sharpness: centre ÷ bandwidth; low is airy and wide
  };
  /** Distortion amount, 0 to 1. A wave shaper with this much tanh drive. */
  drive?: number;
  /** Output level, 0 to 1, before the track channel and mix. */
  gain: number;
  /** Reverb and delay send levels, 0 to 1. */
  sends: { reverb: number; delay: number };
}

export interface DrumKit {
  kind: 'drums';
  /** How the voice is generated: always 'drums'. */
  source: 'drums';
  name: string;
  kick: {
    wave: 'sine' | 'square' | 'triangle';
    hz: number;
    sweep: number;
    sweepTime: number;
    decay: number;
    click: number;
    /** A second fixed-pitch sine for the drum shell's thud, mixed under the swept body. */
    body?: { hz: number; decay: number; level: number };
  };
  snare: {
    noise: 'white' | 'chip';
    filter: 'bandpass' | 'highpass';
    hz: number;
    toneHz: number;
    decay: number;
    /** Tuned tones in Hz, one triangle each; when set it replaces `toneHz`. */
    tones?: number[];
    /** Seconds for the tones to fade; default `decay * 0.5`. */
    toneDecay?: number;
    /** Per-tone decay seconds, in `tones` order: the TR-909 snare's two partials decay separately. */
    toneDecays?: number[];
    /** Per-tone level multipliers, in `tones` order; default 1 each. */
    toneLevels?: number[];
    /** Seconds for the noise crack to fade; default `decay`. */
    noiseDecay?: number;
    /** Adds an 80s gated-reverb tail under the crack: darker noise that holds this many seconds, then cuts in 40 ms. */
    gate?: number;
  };
  hat: { noise: 'white' | 'chip' | 'metal'; hz: number; decay: number };
  /** Low, mid, and high tom pitches (GM 41, 45, 50), with their shared sweep and decay. */
  toms?: {
    hz: [number, number, number];
    sweep: number;
    sweepTime: number;
    decay: number;
    wave?: 'sine' | 'triangle';
  };
  /** The hand-clap's noise band, sharpness, and decay. */
  clap?: { hz: number; q: number; decay: number };
  /** The cowbell's two square-wave pitches and decay; the 808's 540 and 800 Hz pair by default. */
  cowbell?: { hz: [number, number]; decay: number };
  /** Distortion amount on every hit, 0 to 1: a tanh wave shaper. */
  drive?: number;
  /** A low-pass corner on every hit of the kit, in Hz. */
  lowpassHz?: number;
  crashDecay: number;
  gain: number;
  sends: { reverb: number; delay: number };
}

/** The toms a kit gets when it names none. */
export const DEFAULT_TOMS = {
  hz: [90, 130, 180] as [number, number, number],
  sweep: 1.6,
  sweepTime: 0.06,
  decay: 0.35,
  wave: 'sine' as const,
};

/** The clap a kit gets when it names none. */
export const DEFAULT_CLAP = { hz: 1100, q: 1.2, decay: 0.18 };

/** The kit's toms, or the defaults. */
export function kitToms(kit: DrumKit): Required<NonNullable<DrumKit['toms']>> {
  return kit.toms ? { ...kit.toms, wave: kit.toms.wave ?? 'sine' } : { ...DEFAULT_TOMS };
}

/** The kit's clap, or the defaults. */
export function kitClap(kit: DrumKit): NonNullable<DrumKit['clap']> {
  return kit.clap ?? DEFAULT_CLAP;
}

/** The cowbell a kit gets when it names none: the TR-808's 540 and 800 Hz square pair. */
export const DEFAULT_COWBELL = { hz: [540, 800] as [number, number], decay: 0.22 };

/** The kit's cowbell, or the 808 defaults. */
export function kitCowbell(kit: DrumKit): { hz: [number, number]; decay: number } {
  return kit.cowbell ?? { hz: [...DEFAULT_COWBELL.hz] as [number, number], decay: DEFAULT_COWBELL.decay };
}

export type Patch = SynthPatch | DrumKit;

/** Whether a patch is a measured instrument: the heavier additive path, up to 24–36 partials a note. */
export function isMeasured(patch: Pick<Patch, 'source'>): boolean {
  return patch.source === 'measured';
}

const DEFAULT_SENDS = { reverb: 1, delay: 1 };

export function osc(wave: Wave, octave: number, detune: number, level: number): Osc {
  return { wave, octave, detune, level };
}

export function env(attack: number, decay: number, sustain: number, release: number) {
  return { attack, decay, sustain, release };
}

type SynthInput = Omit<SynthPatch, 'kind' | 'source' | 'sends'> & {
  sends?: { reverb: number; delay: number };
};

export function synth(input: SynthInput): SynthPatch {
  const source = measuredPart(input) ? 'measured' : 'synth';
  return { kind: 'synth', source, ...input, sends: input.sends ?? DEFAULT_SENDS };
}

type DrumInput = Omit<DrumKit, 'kind' | 'source' | 'sends'> & {
  sends?: { reverb: number; delay: number };
};

export function drums(input: DrumInput): DrumKit {
  return { kind: 'drums', source: 'drums', ...input, sends: input.sends ?? DEFAULT_SENDS };
}
