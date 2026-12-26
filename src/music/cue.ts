// Game cues: a song with a `loop:` header is an intro, a loop and an ending. These helpers measure
// the parts, warn when a cue is too long for game use, and estimate its baked memory.
import type { Song } from './song';
import { barAt, tickToSeconds } from './timing';

/** The seconds of each part of a cue; `intro` and `ending` are 0 when the song has none. */
export interface CueParts {
  intro: number;
  loop: number;
  ending: number;
  total: number;
}

/** Length limits for a game cue, in seconds. `cueWarnings` reports any part over its limit. */
export interface CueLimits {
  loopSeconds: number;
  introSeconds: number;
  endingSeconds: number;
  songSeconds: number;
}

export const DEFAULT_CUE_LIMITS: CueLimits = {
  loopSeconds: 60,
  introSeconds: 15,
  endingSeconds: 15,
  songSeconds: 90,
};

/** How a cue is baked, for the memory estimate. */
export interface CueQuality {
  sampleRate: number;
  channels: number;
  /** Seconds of release and reverb rendered after each part. */
  tailSeconds: number;
}

/** What `toneweft bake` renders: 44.1 kHz stereo with 3 s for the reverb to ring out. */
export const GAME_CUE_QUALITY: CueQuality = { sampleRate: 44100, channels: 2, tailSeconds: 3 };

function barEdge(song: Song, bar: number, edge: 'start' | 'end'): number {
  const info = song.bars.find((candidate) => candidate.number === bar);
  if (!info) throw new RangeError(`bar ${bar} is not in the song`);
  return edge === 'start' ? info.startTick : info.startTick + info.ticks;
}

function songTicks(song: Song): number {
  const last = song.bars[song.bars.length - 1];
  return last ? last.startTick + last.ticks : 0;
}

/** The seconds of a cue's intro, loop and ending, or `null` for a song with no `loop:` header. */
export function cueParts(song: Song): CueParts | null {
  const loop = song.meta.loop;
  if (!loop) return null;
  const loopStart = tickToSeconds(song, barEdge(song, loop.fromBar, 'start'));
  const loopEnd = tickToSeconds(song, barEdge(song, loop.toBar, 'end'));
  const total = tickToSeconds(song, songTicks(song));
  return { intro: loopStart, loop: loopEnd - loopStart, ending: total - loopEnd, total };
}

/** The layers a cue bakes, one stem each: every track `layer=`, in first-seen order. */
export function cueLayers(song: Song): string[] {
  return [...new Set(song.tracks.map((track) => track.layer))];
}

/**
 * Notes that start inside the loop and still sound after it ends, as `<track> bar <n>`. They ring
 * over the start of the next pass. Drums are left out: their written lengths don't set how long
 * they sound.
 */
export function notesPastLoopEnd(song: Song): string[] {
  const loop = song.meta.loop;
  if (!loop) return [];
  const start = barEdge(song, loop.fromBar, 'start');
  const end = barEdge(song, loop.toBar, 'end');
  const found: string[] = [];
  for (const track of song.tracks) {
    if (track.role === 'drums') continue;
    for (const note of track.notes) {
      if (note.tick < start || note.tick >= end) continue;
      if (note.tick + Math.max(note.ticks, note.ring ?? 0) <= end) continue;
      found.push(`${track.id} bar ${barAt(song, note.tick).number}`);
    }
  }
  return found;
}

function seconds(value: number): string {
  return `${Math.round(value)} s`;
}

/** Warnings for a cue that breaks the length limits or holds notes past its loop end. */
export function cueWarnings(song: Song, limits: CueLimits = DEFAULT_CUE_LIMITS): string[] {
  const parts = cueParts(song);
  if (!parts) return [];
  const warnings: string[] = [];
  if (parts.loop > limits.loopSeconds) {
    warnings.push(`loop is ${seconds(parts.loop)}, over ${seconds(limits.loopSeconds)}`);
  }
  if (parts.intro > limits.introSeconds) {
    warnings.push(`intro is ${seconds(parts.intro)}, over ${seconds(limits.introSeconds)}`);
  }
  if (parts.ending > limits.endingSeconds) {
    warnings.push(`ending is ${seconds(parts.ending)}, over ${seconds(limits.endingSeconds)}`);
  }
  if (parts.total > limits.songSeconds) {
    warnings.push(`song is ${seconds(parts.total)}, over ${seconds(limits.songSeconds)}`);
  }
  const held = notesPastLoopEnd(song);
  if (held.length > 0) {
    const shown = held.slice(0, 4).join(', ');
    const more = held.length > 4 ? `, +${held.length - 4} more` : '';
    warnings.push(
      `${held.length} ${held.length === 1 ? 'note sounds' : 'notes sound'} past the loop end (${shown}${more})`,
    );
  }
  return warnings;
}

/**
 * The bytes a cue takes in a game's memory once baked: its intro and loop with their tails, once per
 * layer, as 32-bit float samples. `null` for a song with no `loop:` header.
 */
export function cueBytes(song: Song, quality: CueQuality = GAME_CUE_QUALITY): number | null {
  const parts = cueParts(song);
  if (!parts) return null;
  const rendered = [parts.intro, parts.loop]
    .filter((length) => length > 0)
    .reduce((sum, length) => sum + length + quality.tailSeconds, 0);
  return Math.round(rendered * quality.sampleRate) * quality.channels * 4 * cueLayers(song).length;
}

/** The bars a game repeats: the song's `loop:` header, else every numbered bar (a pickup plays once). */
export function gameLoop(song: Song): { fromBar: number; toBar: number } | null {
  if (song.meta.loop) return song.meta.loop;
  const bars = song.bars.filter((bar) => bar.number >= 1);
  return bars.length > 0 ? { fromBar: bars[0].number, toBar: bars[bars.length - 1].number } : null;
}

/** One part of a cue to bake: its bars, where it starts in the song, and its length. */
export interface CuePart {
  fromBar: number;
  toBar: number;
  /** Song seconds where the part's first bar starts. */
  start: number;
  /** Seconds from the part's first bar to the end of its last bar. */
  seconds: number;
}

/** What `toneweft bake` renders. Bars after the loop never play in a game, so they are left out. */
export interface CuePlan {
  intro: CuePart | null;
  loop: CuePart;
  /** Seconds before each part's first bar, so notes a micro-timing offset pulls early still fit. */
  preroll: number;
}

/** Plans the bake of a song, or returns `null` for one without a bar to loop. */
export function cuePlan(song: Song): CuePlan | null {
  const loop = gameLoop(song);
  if (!loop) return null;
  const part = (fromBar: number, toBar: number): CuePart => {
    const start = tickToSeconds(song, barEdge(song, fromBar, 'start'));
    return { fromBar, toBar, start, seconds: tickToSeconds(song, barEdge(song, toBar, 'end')) - start };
  };
  const first = song.bars[0].number;

  let early = 0;
  for (const track of song.tracks) {
    for (const note of track.notes) {
      if ((note.offset ?? 0) >= 0) continue;
      const written = tickToSeconds(song, note.tick);
      early = Math.max(early, written - tickToSeconds(song, Math.max(0, note.tick + (note.offset ?? 0))));
    }
  }
  return {
    intro: loop.fromBar > first ? part(first, loop.fromBar - 1) : null,
    loop: part(loop.fromBar, loop.toBar),
    preroll: 0.05 + early,
  };
}
