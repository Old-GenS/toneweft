import { describe, expect, it } from 'vitest';
import { OSCILLATOR_BUDGET, makeRoom, type LiveNote } from '../src/audio/voices';

/** A booked note that fades from `level` with a 1 s time constant. */
function note(start: number, end: number, count: number, level: number): LiveNote {
  return { start, end, count, level: (t) => level * Math.exp(-(t - start)), stop() {} };
}

describe('oscillator budget', () => {
  it('stops nothing while the new note fits', () => {
    const live = [note(0, 5, 24, 1), note(1, 5, 24, 1)];
    expect(makeRoom(live, 2, 24, 100)).toEqual([]);
  });

  it('drops notes that have ended and does not count them', () => {
    const live = [note(0, 1, 90, 1), note(1, 5, 24, 1)];
    expect(makeRoom(live, 2, 24, 100)).toEqual([]);
    expect(live).toHaveLength(1);
  });

  it('fades the quietest sounding notes first, only as many as needed', () => {
    const loudBass = note(0, 9, 24, 10);
    const quietTail = note(1, 9, 24, 0.1);
    const middle = note(1.5, 9, 24, 1);
    const stopped = makeRoom([loudBass, quietTail, middle], 2, 24, 80);
    expect(stopped).toEqual([quietTail]);
  });

  it('never cuts a note that starts with the new one, so a chord stays whole', () => {
    const chord = [note(2, 9, 24, 0.01), note(2, 9, 24, 0.01)];
    expect(makeRoom(chord, 2, 24, 30)).toEqual([]);
  });

  it('does not count notes booked for later', () => {
    const live = [note(5, 9, 90, 1)];
    expect(makeRoom(live, 2, 24, 100)).toEqual([]);
  });

  it('keeps a phone-sized default', () => {
    expect(OSCILLATOR_BUDGET).toBeLessThanOrEqual(250);
  });
});
