import { describe, expect, it } from 'vitest';
import { INSTRUMENTS, PATCH_LOUDNESS, volumeForLoudness } from '../src/index';

describe('patch loudness', () => {
  it('measures every bank instrument and nothing else', () => {
    expect(Object.keys(PATCH_LOUDNESS).sort()).toEqual(Object.keys(INSTRUMENTS).sort());
    for (const [id, lu] of Object.entries(PATCH_LOUDNESS)) {
      expect(Number.isFinite(lu), id).toBe(true);
    }
  });

  it('returns null for an unknown instrument', () => {
    expect(volumeForLoudness('x-unknown', -20)).toBeNull();
  });

  it('turns the measured loudness into a track volume', () => {
    const id = 'saw-lead';
    expect(volumeForLoudness(id, PATCH_LOUDNESS[id])).toBeCloseTo(1, 12);
    expect(volumeForLoudness(id, PATCH_LOUDNESS[id] + 6)).toBeCloseTo(1.995, 3);
  });
});
