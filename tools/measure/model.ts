// Turning measured anchors into a model: which notes to leave out, smoothing along the keyboard,
// and thinning. Pure functions, used by the analyze and thin commands. Dev-only.

import type { MeasuredAnchor, MeasuredModel } from '../../src/audio/measured.ts';
import type { NoteReport } from './analyze.ts';
import { median } from './dsp.ts';
import { NOISE_MAX_DECAY, NOISE_MIN_ATTACK, NOISE_MIN_DECAY } from '../../src/audio/noise-layer.ts';

/** Anchors that rebuild worse than this many dB are left out of the model. */
export const LEAVE_OUT_DB = 10;
/** With --in-tune, a note this many cents off the take's tuning is intonation, not a wrong note. */
export const IN_TUNE_CENTS = 150;

/**
 * Whether a measured note should be left out, its neighbours interpolated instead: it rebuilds
 * more than LEAVE_OUT_DB off, or it sounds like another pitch. With `inTune`, a note within
 * IN_TUNE_CENTS of the take's tuning (`offset`) is the player's intonation and is kept.
 */
export function leaveOut(note: Pick<NoteReport, 'cents' | 'warnings'> & { match: number }, inTune: boolean, offset: number): boolean {
  const wrongNote = note.warnings.some((w) => w.startsWith('sounds like')) && !(inTune && Math.abs(note.cents - offset) <= IN_TUNE_CENTS);
  return note.match > LEAVE_OUT_DB || wrongNote;
}

/** Median of each note's value across the layers it was measured in. */
export function perNote(anchors: MeasuredAnchor[], pick: (a: MeasuredAnchor) => number): Map<number, number> {
  const byNote = new Map<number, number[]>();
  for (const a of anchors) {
    const value = pick(a);
    if (!Number.isFinite(value)) continue;
    byNote.set(a.midi, [...(byNote.get(a.midi) ?? []), value]);
  }
  return new Map([...byNote].map(([midi, values]) => [midi, median(values)]));
}

/** Fills notes missing from `values` from their neighbours, and smooths with a 3-note median. */
export function smoothAcross(notes: number[], values: Map<number, number>, fallback: number): Map<number, number> {
  const known = notes.filter((n) => values.has(n));
  const filled = notes.map((n) => {
    if (values.has(n)) return values.get(n)!;
    const nearest = known.reduce((best, k) => (Math.abs(k - n) < Math.abs(best - n) ? k : best), known[0]);
    return nearest === undefined ? fallback : values.get(nearest)!;
  });
  return new Map(notes.map((n, i) => [n, median(filled.slice(Math.max(0, i - 1), i + 2))]));
}

/**
 * Each partial's decay times (and late-stage share) become the median over the anchors of the same
 * take within `semitones`. Recorded notes can ring very unevenly (a guitar's high frets damp fast,
 * a note played on another string rings on), and once the model is thinned the notes that happen to
 * be kept would set the ring for their whole neighbourhood. Partial levels stay as measured.
 */
export function smoothDecays(anchors: MeasuredAnchor[], semitones: number): MeasuredAnchor[] {
  return anchors.map((anchor) => {
    const near = anchors.filter((other) => other.velocity === anchor.velocity && Math.abs(other.midi - anchor.midi) <= semitones);
    return {
      ...anchor,
      partials: anchor.partials.map((partial, i) => {
        const measured = near.map((other) => other.partials[i]).filter((q) => q !== undefined && q.amp > 0);
        if (measured.length === 0) return partial;
        return {
          ...partial,
          decay1: median(measured.map((q) => q.decay1)),
          decay2: median(measured.map((q) => q.decay2)),
          mix: median(measured.map((q) => q.mix)),
        };
      }),
    };
  });
}

/**
 * Each anchor's measured noise layer is replaced by the median over the anchors of the same take
 * within `semitones`: per-band levels in dB, and attack and decay in seconds. Anchors without a
 * measured noise layer are left unchanged.
 */
export function smoothNoise(anchors: MeasuredAnchor[], semitones: number): MeasuredAnchor[] {
  return anchors.map((anchor) => {
    if (!anchor.noise) return anchor;
    const near = anchors.filter(
      (other) => other.velocity === anchor.velocity && Math.abs(other.midi - anchor.midi) <= semitones && other.noise,
    );
    const noises = near.map((other) => other.noise!);
    const bands = anchor.noise.bands.map((band, j) => {
      const specs = noises.map((n) => n.bands[j]).filter((b): b is NonNullable<typeof b> => !!b);
      const heard = specs.filter((b) => b.level > 0);
      if (heard.length === 0) return band;
      const db = heard.map((b) => 20 * Math.log10(Math.max(b.level, 1e-12)));
      return {
        level: 10 ** (median(db) / 20),
        attack: Math.min(0.2, Math.max(NOISE_MIN_ATTACK, median(heard.map((b) => b.attack)))),
        decay: Math.min(NOISE_MAX_DECAY, Math.max(NOISE_MIN_DECAY, median(heard.map((b) => b.decay)))),
      };
    });
    return { ...anchor, noise: { bands } };
  });
}

/** Keeps every step-th note plus the lowest and highest anchor of each velocity. */
export function thinAnchors<T extends { midi: number; velocity: number }>(anchors: T[], step: number): T[] {
  const keep = new Set<T>(anchors.filter((a) => a.midi % step === 0));
  const byVelocity = new Map<number, T[]>();
  for (const anchor of anchors) byVelocity.set(anchor.velocity, [...(byVelocity.get(anchor.velocity) ?? []), anchor]);
  for (const group of byVelocity.values()) {
    const low = group.reduce((best, a) => (a.midi < best.midi ? a : best));
    const high = group.reduce((best, a) => (a.midi > best.midi ? a : best));
    keep.add(low);
    keep.add(high);
  }
  return anchors.filter((a) => keep.has(a));
}

/** How `deriveModel` moves a measured model toward a related instrument. Every field is optional. */
export interface DeriveOptions {
  /** Brightness: dB added per octave of partial number (partial 2 gets this, partial 4 twice it). */
  tilt?: number;
  /** Multiplies every partial's two decay times: above 1 rings longer. */
  decay?: number;
  /** dB per octave of partial number by which higher partials decay faster (positive) or slower. */
  decayTilt?: number;
  /** Multiplies string stiffness (inharmonicity): above 1 stretches the partials sharper. */
  stiffness?: number;
  /** Multiplies the hammer or pluck knock's level (and every noise-layer level). */
  hammer?: number;
  /** Keeps at most this many partials per anchor. */
  partials?: number;
  /** Replaces the mode ratios of a modal (bar, tube, bell) model, partial 1 first. */
  ratios?: number[];
}

/**
 * A new model made from a measured one by a few physical adjustments, for an instrument that works
 * the same way but was not measured: a steel-string guitar from a nylon one (brighter, longer, a
 * little stiffer), an electric bass from a double bass, a celesta from a glockenspiel (softer,
 * upper modes down). The measured shape of each note (level and decay of every partial, across the
 * range and velocities) is kept; only the adjustments change it.
 */
export function deriveModel(model: MeasuredModel, name: string, source: string, o: DeriveOptions): MeasuredModel {
  const octaves = (n: number): number => Math.log2(n);
  return {
    ...model,
    name,
    source,
    anchors: model.anchors.map((a) => {
      const kept = o.partials === undefined ? a.partials : a.partials.slice(0, o.partials);
      return {
        ...a,
        inharmonicity: a.inharmonicity * (o.stiffness ?? 1),
        hammer: { ...a.hammer, level: a.hammer.level * (o.hammer ?? 1) },
        ...(a.noise
          ? { noise: { bands: a.noise.bands.map((b) => ({ ...b, level: b.level * (o.hammer ?? 1) })) } }
          : {}),
        ...(o.ratios && a.ratios ? { ratios: a.ratios.map((r, i) => o.ratios![i] ?? r).slice(0, kept.length) } : a.ratios ? { ratios: a.ratios.slice(0, kept.length) } : {}),
        partials: kept.map((p, i) => {
          const n = i + 1;
          // A decay time is how long the partial takes to fall 60 dB; decayTilt shortens the
          // upper partials' times by that many dB per octave of partial number, relative to 60 dB.
          const ring = (o.decay ?? 1) * 10 ** (-((o.decayTilt ?? 0) * octaves(n)) / 60);
          return { ...p, amp: p.amp * 10 ** (((o.tilt ?? 0) * octaves(n)) / 20), decay1: p.decay1 * ring, decay2: p.decay2 * ring };
        }),
      };
    }),
  };
}
