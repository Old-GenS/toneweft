// Turning measured anchors into a model: which notes to leave out, smoothing along the keyboard,
// and thinning. Pure functions, used by the analyze and thin commands. Dev-only.

import type { MeasuredAnchor } from '../../src/audio/measured.ts';
import type { NoteReport } from './analyze.ts';
import { median } from './dsp.ts';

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
