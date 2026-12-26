// A gain that fades between levels and can be interrupted at any moment without a jump. It works out
// its own level at a time, because browsers disagree on what a gain's `value` reads during a fade
// (Firefox gives the last value set) and not all have `cancelAndHoldAtTime`.

/** A level reached at a context time; the gain moves in a straight line from one point to the next. */
export interface FadePoint {
  time: number;
  level: number;
}

/** The level at `time` on a line through `points`, which are in time order. */
export function levelAt(points: readonly FadePoint[], time: number): number {
  if (time <= points[0].time) return points[0].level;
  for (let i = 1; i < points.length; i += 1) {
    const next = points[i];
    if (time >= next.time) continue;
    const last = points[i - 1];
    return last.level + ((next.level - last.level) * (time - last.time)) / (next.time - last.time);
  }
  return points[points.length - 1].level;
}

/**
 * An equal-power fade as short straight lines, so two songs crossing over keep a steady loudness (a
 * straight crossfade dips by 3 dB halfway).
 */
export function equalPowerFade(from: number, to: number, start: number, seconds: number, steps = 16): FadePoint[] {
  const points: FadePoint[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const angle = ((i / steps) * Math.PI) / 2;
    const moved = to > from ? Math.sin(angle) : 1 - Math.cos(angle);
    points.push({ time: start + (seconds * i) / steps, level: from + (to - from) * moved });
  }
  return points;
}

export class Fader {
  private readonly param: AudioParam;
  private points: FadePoint[];

  constructor(param: AudioParam, level = 1) {
    this.param = param;
    this.points = [{ time: 0, level }];
    param.value = level;
  }

  levelAt(time: number): number {
    return levelAt(this.points, time);
  }

  /**
   * Replaces what is booked: from the level at `now`, in straight lines through `points`. A point that is
   * not after `now` is a jump to its level.
   */
  fade(now: number, points: readonly FadePoint[]): void {
    const jump = points.filter((point) => point.time <= now).at(-1);
    this.points = [{ time: now, level: jump?.level ?? this.levelAt(now) }, ...points.filter((point) => point.time > now)];
    this.param.cancelScheduledValues(now);
    this.param.setValueAtTime(this.points[0].level, now);
    for (const point of this.points.slice(1)) this.param.linearRampToValueAtTime(point.level, point.time);
  }
}
