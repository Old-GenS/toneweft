// What `toneweft check <song>` reads from a song's notes: each part's density, register, dynamics and
// load, and the slips in a part that no meter shows.
import { midiName, NOTE_NAMES } from '../../src/music/pitch';
import type { Song, Track } from '../../src/music/song';
import { buildTimeline } from '../../src/music/timing';
import { isMeasured } from '../../src/audio/patches';
import { patchLoad } from '../../src/audio/load';
import { STYLE_DEFS, resolvePatch } from '../../src/audio/styles';
import type { Problem } from './problem';

const noteName = (midi: number): string => midiName(midi, NOTE_NAMES.mixed);

function barIndexAt(song: Song, tick: number): number {
  let lo = 0;
  let hi = song.bars.length - 1;
  let found = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (song.bars[mid].startTick <= tick) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}
function sd(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
}

function trackStats(song: Song, track: Track) {
  const perBar: number[][] = song.bars.map(() => []);
  for (const note of track.notes) perBar[barIndexAt(song, note.tick)].push(note.pitches[0]);
  const active = perBar.filter((b) => b.length > 0).length;
  const pitches = track.notes.flatMap((n) => n.pitches);
  const velocities = track.notes.map((n) => n.velocity);
  // A bar's identity: its notes, ignoring absolute position. Low unique counts mean a looping part.
  const signatures = perBar.map((b, i) =>
    track.notes
      .filter((n) => barIndexAt(song, n.tick) === i)
      .map((n) => `${n.tick - song.bars[i].startTick}:${n.pitches.join('.')}/${n.ticks}/${n.velocity}`)
      .join(' '),
  );
  const sounding = signatures.filter((s) => s !== '');
  return {
    events: track.notes.length,
    pitches: pitches.length,
    perBar: track.notes.length / song.bars.length,
    active,
    lowest: pitches.length ? Math.min(...pitches) : 0,
    highest: pitches.length ? Math.max(...pitches) : 0,
    velMean: mean(velocities),
    velSd: sd(velocities),
    velMin: velocities.length ? Math.min(...velocities) : 0,
    velMax: velocities.length ? Math.max(...velocities) : 0,
    unique: new Set(sounding).size,
    soundingBars: sounding.length,
  };
}

// The lead's phrases: runs of notes split wherever the line rests a whole bar or more. Each
// phrase's rhythm is its note lengths in order, so microtiming offsets don't hide a repeat.
function phrases(song: Song, track: Track) {
  const bar = song.bars[0]?.ticks ?? 3840;
  const notes = [...track.notes].sort((a, b) => a.tick - b.tick);
  const out: { rhythm: string; shape: string }[] = [];
  let run: typeof notes = [];
  const close = () => {
    if (run.length < 2) { run = []; return; }
    const top = run.map((n) => Math.max(...n.pitches));
    out.push({
      rhythm: run.map((n) => n.ticks).join(' '),
      shape: top.slice(1).map((p, i) => p - top[i]).join(' '),
    });
    run = [];
  };
  let end = -Infinity;
  for (const n of notes) {
    if (n.tick - end >= bar) close();
    run.push(n);
    end = Math.max(end, n.tick + n.ticks);
  }
  close();
  return out;
}
function mostCommon(xs: string[]): number {
  const counts = new Map<string, number>();
  for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
  return Math.max(0, ...counts.values());
}

/** Per-track and total load over a song's timeline: booked oscillators/partials, averaged by time. */
export interface TrackLoad {
  id: string;
  measured: boolean;
  mean: number;
  peak: number;
}

export interface SongLoad {
  mean: number;
  peak: number;
  measuredTracks: number;
  tracks: TrackLoad[];
}

interface LoadInterval {
  start: number;
  end: number;
  load: number;
}

/**
 * The concurrent oscillator/partial load a song books over its written note durations: each note
 * event contributes `patchLoad` per pitch for as long as it sounds. Mean is the time average over
 * the whole timeline; peak is the highest concurrent count at any instant. Tracks whose resolved
 * patch is measured are counted; chords count every pitch.
 */
export function songLoad(song: Song): SongLoad {
  const timeline = buildTimeline(song);
  const style = STYLE_DEFS[song.meta.style];
  const intervals: LoadInterval[] = [];
  const trackIntervals: LoadInterval[][] = song.tracks.map(() => []);
  const measured = song.tracks.map((track) => {
    if (!style) return false;
    return isMeasured(resolvePatch(style, track));
  });
  for (const note of timeline.notes) {
    const track = song.tracks[note.track];
    if (!style || !track) continue;
    const patch = resolvePatch(style, track);
    let load = 0;
    for (const pitch of note.pitches) load += patchLoad(patch, pitch, note.velocity);
    if (load <= 0) continue;
    const interval = { start: note.start, end: note.start + note.duration, load };
    intervals.push(interval);
    trackIntervals[note.track].push(interval);
  }
  const sweep = (list: LoadInterval[]): { mean: number; peak: number } => {
    const duration = timeline.duration;
    if (duration <= 0) return { mean: 0, peak: 0 };
    const changes: { t: number; d: number }[] = [];
    let area = 0;
    for (const { start, end, load } of list) {
      area += load * Math.max(0, end - start);
      changes.push({ t: start, d: load }, { t: end, d: -load });
    }
    changes.sort((a, b) => a.t - b.t);
    let current = 0;
    let peak = 0;
    for (let i = 0; i < changes.length; ) {
      const t = changes[i].t;
      while (i < changes.length && changes[i].t === t) {
        current += changes[i].d;
        i += 1;
      }
      peak = Math.max(peak, current);
    }
    return { mean: area / duration, peak };
  };
  const total = sweep(intervals);
  const tracks: TrackLoad[] = song.tracks.map((track, i) => ({
    id: track.id,
    measured: measured[i],
    ...sweep(trackIntervals[i]),
  }));
  return {
    ...total,
    measuredTracks: measured.filter(Boolean).length,
    tracks,
  };
}

/** Notes a bar in the bars from `from` to `to`, counting the tracks on `layers`. */
export function notesPerBar(song: Song, from: number, to: number, layers: readonly string[]): number {
  const bars = song.bars.filter((bar) => bar.number >= from && bar.number <= to);
  if (bars.length === 0) return 0;
  const start = bars[0].startTick;
  const end = bars[bars.length - 1].startTick + bars[bars.length - 1].ticks;
  const notes = song.tracks.filter((track) => layers.includes(track.layer))
    .flatMap((track) => track.notes.filter((note) => note.tick >= start && note.tick < end));
  return notes.length / bars.length;
}

/** The `--detail` table: every part's density, register, dynamics, different bars and load. */
export function partTable(song: Song): string[] {
  const load = songLoad(song);
  const rows = song.tracks.map((track, i) => {
    const s = trackStats(song, track);
    const range = s.pitches ? `${noteName(s.lowest)}-${noteName(s.highest)}` : '—';
    return `${track.id.padEnd(10)} ${track.role.padEnd(8)} ${(track.inst ?? '').padEnd(20)} `
      + `${s.perBar.toFixed(1).padStart(9)}  ${`${s.active}/${song.bars.length}`.padStart(7)}  ${range.padEnd(9)} `
      + `${`${s.velMin}-${s.velMax}`.padStart(8)}  ${String(s.unique).padStart(9)}  ${load.tracks[i].mean.toFixed(1).padStart(4)}`;
  });
  const melody = song.tracks.find((track) => track.role === 'lead');
  return [
    `Parts (load: mean ${load.mean.toFixed(1)}, peak ${load.peak} oscillators; ${load.measuredTracks} of ${song.tracks.length} on measured instruments)`,
    `${'track'.padEnd(10)} ${'role'.padEnd(8)} ${'inst'.padEnd(20)} notes/bar     bars  range     velocity  different  load`,
    ...rows,
    ...(melody ? [melodyLine(melody)] : []),
  ];
}

/** How the lead moves: a tune is mostly steps, with leaps for its high points. */
function melodyLine(track: Track): string {
  const top = [...track.notes].sort((a, b) => a.tick - b.tick).map((note) => Math.max(...note.pitches));
  const moves = top.slice(1).map((pitch, i) => Math.abs(pitch - top[i]));
  const share = (from: number, to: number): string =>
    `${Math.round((100 * moves.filter((move) => move >= from && move <= to).length) / Math.max(1, moves.length))}%`;
  return `${track.id} moves: steps ${share(1, 2)}, leaps ${share(3, 7)}, wider ${share(8, 127)}, repeats ${share(0, 0)}`;
}

// Only slips that are rare in finished songs are listed. A supporting part that is busy, never rests or
// keeps one velocity, and a high melody, are common in songs accepted by ear, so they are left out.
export function partProblems(song: Song): Problem[] {
  const problems: Problem[] = [];
  for (const track of song.tracks) {
    const s = trackStats(song, track);
    if (s.events === 0) {
      problems.push({ what: `${track.id} has no notes`, fix: 'Write the part or delete the track.' });
    }
    if (track.role !== 'lead' || s.events < 8) continue;
    if (s.active === song.bars.length) {
      problems.push({
        what: `${track.id}, the lead, plays in every bar`,
        fix: 'Rest it for a bar or two between phrases, or hand those bars to a counter line.',
      });
    }
    if (s.velMin === s.velMax) {
      problems.push({
        what: `${track.id}, the lead, plays every note at velocity ${s.velMin}`,
        fix: 'Shape each phrase: v=84 to start, v=100 at its top note, v=76 to end.',
      });
    }
    // Phrases that mostly share one rhythm, or one contour, sound like one phrase on repeat.
    const lines = phrases(song, track);
    if (lines.length < 4) continue;
    const rhythm = mostCommon(lines.map((line) => line.rhythm));
    const shape = mostCommon(lines.map((line) => line.shape));
    if (rhythm / lines.length >= 0.6) {
      problems.push({
        what: `${rhythm} of ${track.id}'s ${lines.length} phrases have the same rhythm`,
        fix: 'Give every second phrase another rhythm, such as a held note where the first one runs.',
      });
    }
    if (shape / lines.length >= 0.5) {
      problems.push({
        what: `${shape} of ${track.id}'s ${lines.length} phrases rise and fall the same way`,
        fix: 'Turn one of each pair around, or end it on another chord note.',
      });
    }
  }
  return problems;
}
