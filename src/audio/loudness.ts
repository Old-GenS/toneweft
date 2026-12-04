import { PATCH_LOUDNESS } from './patch-levels';

/**
 * The track `vol` that brings instrument `id` to `targetLu` playing loudness: two patches that differ
 * by d LU need volumes in the ratio 10^(d/20), and the measured playing loudness at `vol=1` is
 * `PATCH_LOUDNESS[id]`.
 *
 * The table is measured before the style's effects, so the number holds in every style, and `vol` is
 * a linear gain on the track. The result is not clamped, because callers decide what to do when it
 * passes 1: a `vol` above 1 needs `vol.<style>=` (up to 4) per the song format. Returns null for an
 * unknown id.
 */
export function volumeForLoudness(id: string, targetLu: number): number | null {
  const measured = PATCH_LOUDNESS[id];
  if (typeof measured !== 'number') return null;
  return 10 ** ((targetLu - measured) / 20);
}
