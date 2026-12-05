import { TICKS_PER_QUARTER } from './song';
import type { BarInfo, Song, VolumeChange } from './song';

export interface ScheduledNote {
  track: number;
  /** The written start in ticks, before any micro-timing offset; says which bar owns the note. */
  tick: number;
  pitches: number[];
  velocity: number;
  start: number;
  duration: number;
  bends?: {
    /** Start of the bend point in seconds from the note start. */
    time: number;
    /** Target MIDI pitch of the lowest voice; fractional when the target has cents. */
    pitch: number;
    /** Chord bends only: one target per note pitch, lowest first, sorted without deduplication. */
    pitches?: number[];
    /** Slow (`^^`) bends only: glide length in seconds. */
    glide?: number;
  }[];
}

export interface Timeline {
  song: Song;
  duration: number;
  notes: ScheduledNote[];
}

/** Shortest sounding length in seconds; a large offset can otherwise collapse a note. */
const MIN_DURATION = 0.01;

function secondsPerTick(bar: BarInfo): number {
  return 60 / (bar.tempo * TICKS_PER_QUARTER);
}

export function tickToSeconds(song: Song, tick: number): number {
  const bars = song.bars;
  if (bars.length === 0 || tick <= 0) return 0;

  let seconds = 0;
  for (const bar of bars) {
    const barEnd = bar.startTick + bar.ticks;
    if (tick < barEnd) return seconds + (tick - bar.startTick) * secondsPerTick(bar);
    seconds += bar.ticks * secondsPerTick(bar);
  }

  const last = bars[bars.length - 1];
  return seconds + (tick - (last.startTick + last.ticks)) * secondsPerTick(last);
}

export function secondsToTick(song: Song, seconds: number): number {
  const bars = song.bars;
  if (bars.length === 0 || seconds <= 0) return 0;

  let elapsed = 0;
  for (const bar of bars) {
    const barSeconds = bar.ticks * secondsPerTick(bar);
    if (seconds < elapsed + barSeconds) {
      const tick = bar.startTick + (seconds - elapsed) / secondsPerTick(bar);
      return Math.min(Math.max(tick, 0), song.totalTicks);
    }
    elapsed += barSeconds;
  }

  return song.totalTicks;
}

export function barAt(song: Song, tick: number): BarInfo {
  const bars = song.bars;
  if (bars.length === 0) {
    return {
      number: 1,
      startTick: 0,
      ticks: 0,
      time: song.meta.time,
      tempo: song.meta.tempo,
    };
  }

  let low = 0;
  let high = bars.length - 1;
  let found = 0;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (bars[middle].startTick <= tick) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return bars[found];
}

export function buildTimeline(song: Song): Timeline {
  const notes: ScheduledNote[] = [];

  for (let trackIndex = 0; trackIndex < song.tracks.length; trackIndex++) {
    for (const note of song.tracks[trackIndex].notes) {
      const offset = note.offset ?? 0;
      const start = tickToSeconds(song, Math.max(0, note.tick + offset));
      // A ring sets the sounding end from the note's own start; otherwise it is the written end.
      const endTick = note.ring === undefined ? note.tick + note.ticks : note.tick + note.ring;
      const end = tickToSeconds(song, endTick);
      let duration = end - start;
      if (note.staccato) duration /= 2;
      duration = Math.max(duration, MIN_DURATION);
      const scheduled: ScheduledNote = {
        track: trackIndex,
        tick: note.tick,
        pitches: note.pitches,
        velocity: note.velocity,
        start,
        duration,
      };
      if (note.bends && note.bends.length > 0) {
        scheduled.bends = note.bends.map((bend) => {
          const at = note.tick + bend.at;
          const mapped: NonNullable<ScheduledNote['bends']>[number] = {
            time: Math.max(0, tickToSeconds(song, at) - start),
            pitch: bend.pitch,
          };
          if (bend.pitches) mapped.pitches = bend.pitches;
          if (bend.glide !== undefined) {
            mapped.glide =
              tickToSeconds(song, at + bend.glide) - tickToSeconds(song, at);
          }
          return mapped;
        });
      }
      notes.push(scheduled);
    }
  }

  notes.sort((a, b) => a.start - b.start || a.track - b.track);

  return {
    song,
    duration: tickToSeconds(song, song.totalTicks),
    notes,
  };
}

/** A bar-based loop in both bar numbers and song seconds; bars are inclusive. */
export interface LoopRegion {
  fromBar: number;
  toBar: number;
  start: number;
  end: number;
}

/** Validates a bar range and turns it into the song-second region the engine loops. */
export function loopRegion(song: Song, fromBar: number, toBar: number): LoopRegion {
  if (!Number.isInteger(fromBar) || !Number.isInteger(toBar)) {
    throw new RangeError('loop bars must be integers');
  }
  const from = song.bars.find((bar) => bar.number === fromBar);
  const to = song.bars.find((bar) => bar.number === toBar);
  if (!from || !to) throw new RangeError(`loop bars must be in the song (${fromBar}-${toBar})`);
  if (fromBar > toBar) throw new RangeError(`loop starts after it ends (${fromBar}-${toBar})`);
  return {
    fromBar,
    toBar,
    start: tickToSeconds(song, from.startTick),
    end: tickToSeconds(song, to.startTick + to.ticks),
  };
}

/**
 * One pass of playback in a virtual-time window. `songFrom`/`songTo` are song seconds; the pass
 * sounds at virtual time `song time + offset`.
 */
export interface PlaySegment {
  songFrom: number;
  songTo: number;
  offset: number;
}

/**
 * Maps a virtual-time window `[from, to)` onto the song. Until the loop end, virtual time is song
 * time. From `region.end` on it wraps around the region; `offset` carries the accumulated distance
 * so callers can convert a note's song start back to virtual time.
 */
export function playSegments(
  from: number,
  to: number,
  startPos: number,
  region: LoopRegion | null,
  duration: number,
): PlaySegment[] {
  if (from >= to) return [];
  if (!region || startPos >= region.end) {
    if (from >= duration) return [];
    return [{ songFrom: from, songTo: Math.min(to, duration), offset: 0 }];
  }

  const segments: PlaySegment[] = [];
  const add = (songFrom: number, songTo: number, offset: number): void => {
    if (songTo > songFrom) segments.push({ songFrom, songTo, offset });
  };

  // The first pass runs straight from wherever playback starts to the loop end.
  const firstEnd = Math.min(to, region.end);
  if (from < firstEnd) add(from, firstEnd, 0);

  const length = region.end - region.start;
  if (length <= 0) return segments;

  // Each later pass has the same length: virtual region.end + k*L + x is song region.start + x.
  let pos = Math.max(from, region.end);
  while (pos < to) {
    const wrapped = pos - region.end;
    const pass = Math.floor(wrapped / length);
    const x = wrapped - pass * length;
    const passEnd = region.end + (pass + 1) * length;
    const next = Math.min(to, passEnd);
    add(region.start + x, region.start + x + (next - pos), (pass + 1) * length);
    if (next <= pos) break;
    pos = next;
  }
  return segments;
}

/** The song position that virtual time `v` maps to, following the same loop rules as playback. */
export function loopedPosition(v: number, startPos: number, region: LoopRegion | null): number {
  if (!region || startPos >= region.end || v < region.end) return v;
  const length = region.end - region.start;
  if (length <= 0) return region.start;
  const wrapped = v - region.end;
  return region.start + (wrapped - Math.floor(wrapped / length) * length);
}

export function notesBetween(timeline: Timeline, from: number, to: number): ScheduledNote[] {
  const notes = timeline.notes;
  let low = 0;
  let high = notes.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (notes[middle].start < from) low = middle + 1;
    else high = middle;
  }

  const found: ScheduledNote[] = [];
  for (let index = low; index < notes.length && notes[index].start < to; index++) {
    found.push(notes[index]);
  }
  return found;
}

/** Seconds a `vol@` step takes to move, so a held note does not click. */
export const VOLUME_GLIDE = 0.02;

/** A point on a track's volume curve: the factor reached at `time` seconds into the song. */
export interface VolumePoint {
  time: number;
  factor: number;
}

/**
 * A track's `vol@` changes as a curve in song seconds. The factor is 1 before the first point,
 * moves in a straight line from each point to the next, and holds after the last.
 */
export function volumeCurve(song: Song, changes: readonly VolumeChange[] = []): VolumePoint[] {
  const points: VolumePoint[] = [];
  let factor = 1;
  const barStart = (number: number): number | null => {
    const bar = song.bars.find((candidate) => candidate.number === number);
    return bar ? tickToSeconds(song, bar.startTick) : null;
  };
  // Holds the current factor up to `time`, then glides to `level`. At the very start of the song
  // there is nothing sounding yet, so it starts at `level` with no glide.
  const jump = (time: number, level: number): void => {
    if (points.length === 0 && time <= 0) {
      points.push({ time: 0, factor: level });
    } else if (level !== factor) {
      points.push({ time, factor }, { time: time + VOLUME_GLIDE, factor: level });
    }
  };

  for (const change of changes) {
    const start = barStart(change.bar);
    if (start === null) continue;
    if (change.endBar === undefined) {
      jump(start, change.to);
    } else {
      const endBar = song.bars.find((candidate) => candidate.number === change.endBar);
      if (!endBar) continue;
      const from = change.from ?? factor;
      jump(start, from);
      // The ramp starts from `from` at its first bar, not from an earlier point.
      const last = points[points.length - 1];
      if (!last || last.time < start) points.push({ time: start, factor: from });
      points.push({ time: tickToSeconds(song, endBar.startTick + endBar.ticks), factor: change.to });
    }
    factor = change.to;
  }
  return points;
}

/** The factor of a volume curve at `seconds` into the song. */
export function volumeAt(points: readonly VolumePoint[], seconds: number): number {
  if (points.length === 0) return 1;
  if (seconds < points[0].time) return 1;
  for (let i = 1; i < points.length; i++) {
    const next = points[i];
    if (seconds < next.time) {
      const prev = points[i - 1];
      return prev.factor + ((next.factor - prev.factor) * (seconds - prev.time)) / (next.time - prev.time);
    }
  }
  return points[points.length - 1].factor;
}
