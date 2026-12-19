import { describe, expect, it } from 'vitest';
import { OSCILLATOR_BUDGET, bankableMeasured, disposeMeasuredBanks, makeRoom, type LiveNote, type VoiceKit } from '../src/audio/voices';
import { INSTRUMENTS } from '../src/audio/instruments';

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

describe('bankable measured patches', () => {
  it('banks plain measured patches and keeps driven or mixed ones on the single-note path', () => {
    for (const id of ['grand-piano', 'clean-guitar', 'shimmer-guitar', 'marimba', 'concert-harp', 'string-bass', 'fm-bells']) {
      const patch = INSTRUMENTS[id];
      if (patch.kind !== 'synth') throw new Error(`${id} is not a synth`);
      expect(bankableMeasured(patch), id).not.toBeNull();
    }
    // Drive, extra oscillators and non-lowpass filters are not in the voice bank.
    for (const id of ['guitar', 'fuzz-lead', 'crunch-guitar', 'guitar-wall', 'pick-bass', 'saw-lead']) {
      const patch = INSTRUMENTS[id];
      if (patch.kind !== 'synth') continue;
      expect(bankableMeasured(patch), id).toBeNull();
    }
  });
});

describe('retiring a measured bank', () => {
  it('tells the bank processor to dispose, disconnects it and drops its plans', () => {
    const posted: unknown[] = [];
    let disconnected = 0;
    const node = {
      port: { postMessage: (message: unknown) => posted.push(message) },
      disconnect: () => { disconnected += 1; },
    };
    const planIds = new Map<never, number>();
    planIds.set({} as never, 1);
    const bank = {
      patch: {} as never,
      out: {} as never,
      node: node as never,
      nextId: 1,
      nextPlanId: 0,
      planIds,
      busyUntil: 0,
      timer: null,
    };
    const kit = { banks: [bank] } as unknown as VoiceKit;
    disposeMeasuredBanks(kit);
    expect(posted).toEqual([{ type: 'dispose' }]);
    expect(disconnected).toBe(1);
    expect(kit.banks).toHaveLength(0);
    expect(planIds.size).toBe(0);
  });
});
