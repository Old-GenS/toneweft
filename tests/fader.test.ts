import { describe, expect, it } from 'vitest';
import { equalPowerFade, Fader, levelAt } from '../src/game/fader';

class FakeParam {
  value = 0;
  events: [string, number, number?][] = [];
  cancelScheduledValues(time: number): void { this.events = this.events.filter((event) => event[1] < time); }
  setValueAtTime(value: number, time: number): void { this.events.push(['set', time, value]); }
  linearRampToValueAtTime(value: number, time: number): void { this.events.push(['ramp', time, value]); }
}

function fader(level?: number): { fader: Fader; param: FakeParam } {
  const param = new FakeParam();
  return { fader: new Fader(param as unknown as AudioParam, level), param };
}

describe('Fader', () => {
  it('reads its own level before, during and after a fade', () => {
    const { fader: f } = fader();
    f.fade(10, [{ time: 12, level: 0 }]);
    expect(f.levelAt(9)).toBe(1);
    expect(f.levelAt(11)).toBeCloseTo(0.5);
    expect(f.levelAt(20)).toBe(0);
  });

  it('starts an interrupting fade from the level it has reached', () => {
    const { fader: f, param } = fader();
    f.fade(0, [{ time: 2, level: 0 }]);
    f.fade(1, [{ time: 3, level: 1 }]);
    expect(param.events).toEqual([['set', 0, 1], ['set', 1, 0.5], ['ramp', 3, 1]]);
    expect(f.levelAt(2)).toBeCloseTo(0.75);
  });

  it('jumps to a point that is due already, so a fade of 0 seconds works', () => {
    const { fader: f, param } = fader(0.3);
    f.fade(5, [{ time: 4, level: 1 }, { time: 5, level: 0.8 }, { time: 6, level: 0 }]);
    expect(param.events).toEqual([['set', 5, 0.8], ['ramp', 6, 0]]);
    f.fade(7, [{ time: 7, level: 1 }]);
    expect(f.levelAt(7)).toBe(1);
  });
});

describe('equalPowerFade', () => {
  it('keeps the summed power of a crossfade steady', () => {
    const up = equalPowerFade(0, 1, 5, 2);
    const down = equalPowerFade(1, 0, 5, 2);
    expect(up[0]).toEqual({ time: 5, level: 0 });
    expect(up[up.length - 1].level).toBeCloseTo(1);
    expect(down[down.length - 1].level).toBeCloseTo(0);
    for (let time = 5; time <= 7; time += 0.05) {
      expect(levelAt(up, time) ** 2 + levelAt(down, time) ** 2).toBeCloseTo(1, 1);
    }
  });

  it('fades from a part-way level', () => {
    const points = equalPowerFade(0.4, 1, 0, 1);
    expect(points[0].level).toBeCloseTo(0.4);
    expect(points[points.length - 1].level).toBeCloseTo(1);
  });
});
