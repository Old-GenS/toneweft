// Pure song report builder shared by the report command and the repo's report:song script.
// This file must not import from `node:` or vitest, because it ships in the package and is used by
// the CLI bundle.
import { parseSong } from '../../src/music/song';
import type { Song, Track } from '../../src/music/song';
import { buildTimeline } from '../../src/music/timing';
import { isMeasured } from '../../src/audio/patches';
import { patchLoad } from '../../src/audio/load';
import { STYLE_DEFS, resolvePatch } from '../../src/audio/styles';

const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const noteName = (n: number) => `${NAMES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const bar = (v: number, max: number, width = 24) => '#'.repeat(Math.max(0, Math.round((v / max) * width)));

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

/** Builds the text report for one song. Throws an `Error` with the parse errors if it does not parse. */
export function reportSong(text: string, options: { verbose?: boolean; budget?: number } = {}): string {
  const result = parseSong(text);
  if (!result.ok) throw new Error(result.errors.join('; '));
  const song = result.song;
  const timeline = buildTimeline(song);
  const load = songLoad(song);
  const bars = song.bars.length;
  const out: string[] = [];

  out.push(`${song.meta.title}  ·  ${song.meta.key}  ·  ${song.meta.style}  ·  ${song.meta.tempo} BPM  ·  ${song.meta.time[0]}/${song.meta.time[1]}`);
  out.push(`${bars} bars, ${mmss(timeline.duration)}, ${song.tracks.length} tracks, ${timeline.notes.length} note events`);
  out.push(`load: mean ${load.mean.toFixed(1)} osc, peak ${load.peak} osc · measured tracks ${load.measuredTracks} of ${song.tracks.length}`);
  out.push('');
  out.push('track      role     inst            events  ev/bar  active  range          vel mean±sd (min-max)  unique  load');
  for (let i = 0; i < song.tracks.length; i += 1) {
    const track = song.tracks[i];
    const s = trackStats(song, track);
    const range = s.pitches ? `${noteName(s.lowest)}-${noteName(s.highest)}` : '—';
    out.push(
      `${track.id.padEnd(10)} ${track.role.padEnd(8)} ${(track.inst ?? '').padEnd(15)} ` +
        `${String(s.events).padStart(6)}  ${s.perBar.toFixed(2).padStart(6)}  ` +
        `${String(Math.round((100 * s.active) / bars)).padStart(4)}%  ${range.padEnd(13)}  ` +
        `${s.velMean.toFixed(0).padStart(4)}±${s.velSd.toFixed(0).padEnd(3)} (${s.velMin}-${s.velMax})`.padEnd(24) +
        `${String(s.unique).padStart(5)}  ${load.tracks[i].mean.toFixed(1).padStart(4)}`,
    );
  }

  // Melody shape: steps vs leaps, register, and how often the line rests.
  const melody = song.tracks.find((t) => t.role === 'lead' || t.role === 'lead2' || t.id === 'melody');
  if (melody) {
    const notes = [...melody.notes].sort((a, b) => a.tick - b.tick);
    const top = notes.map((n) => Math.max(...n.pitches));
    const intervals = top.slice(1).map((p, i) => Math.abs(p - top[i]));
    const repeats = intervals.filter((d) => d === 0).length;
    const steps = intervals.filter((d) => d > 0 && d <= 2).length;
    const leaps = intervals.filter((d) => d > 2 && d <= 7).length;
    const big = intervals.filter((d) => d > 7).length;
    const pct = (n: number) => (intervals.length ? Math.round((100 * n) / intervals.length) : 0);
    const m = trackStats(song, melody);
    out.push('');
    out.push(
      `melody: mean ${noteName(Math.round(mean(top)))}  ·  repeats ${pct(repeats)}%  ·  steps ${pct(steps)}%  ·  ` +
        `leaps ${pct(leaps)}%  ·  over an octave ${pct(big)}%  ·  silently rests ${Math.round(100 - (100 * m.active) / bars)}% of bars`,
    );
  }

  // Energy over 8-bar windows: how much is happening, all tracks together.
  const window = 8;
  const counts: number[] = [];
  for (let start = 0; start < bars; start += window) {
    const end = Math.min(bars, start + window);
    const n = song.tracks.reduce(
      (sum, t) => sum + t.notes.filter((note) => {
        const b = barIndexAt(song, note.tick);
        return b >= start && b < end;
      }).length,
      0,
    );
    counts.push(n / (end - start));
  }
  const max = Math.max(1, ...counts);
  out.push('');
  out.push('events per bar, 8-bar windows:');
  counts.forEach((c, i) => {
    const from = i * window + 1;
    const to = Math.min(bars, (i + 1) * window);
    out.push(`  ${String(from).padStart(3)}-${String(to).padEnd(3)} ${c.toFixed(1).padStart(5)}  ${bar(c, max)}`);
  });

  // Flags are heuristics: they point at something to listen for, they do not fail the song.
  const flags: string[] = [];
  for (const track of song.tracks) {
    const s = trackStats(song, track);
    if (s.events === 0) flags.push(`${track.id}: empty`);
    if (s.events >= 8 && s.perBar >= 5) flags.push(`${track.id}: busy (${s.perBar.toFixed(1)} events/bar)`);
    // Flat means one level throughout. Parts in mixes accepted by ear sit at sd 2-5 in pads, basses and
    // counters: varied, just gently, so those are not flagged. The table prints every track's sd.
    if (s.events >= 8 && Number(s.velSd.toFixed(1)) < 2) flags.push(`${track.id}: flat velocity (sd ${s.velSd.toFixed(1)})`);
    if (s.events >= 8 && s.active === bars) flags.push(`${track.id}: never rests`);
    if (track.role !== 'drums' && s.pitches && s.lowest < 24) flags.push(`${track.id}: below the bass range`);
  }
  if (melody) {
    const top = melody.notes.map((n) => Math.max(...n.pitches));
    const m = mean(top);
    if (m > 72) flags.push(`melody: high register (mean ${noteName(Math.round(m))}, above C5)`);
    if (m < 55) flags.push(`melody: low register (mean ${noteName(Math.round(m))})`);
    // A lead whose phrases mostly share one rhythm, or one contour, sounds like the same phrase on
    // repeat even when every check passes (night-window's first draft: 11 of 12 phrases alike).
    const ph = phrases(song, melody);
    if (ph.length >= 4) {
      const rhythm = mostCommon(ph.map((p) => p.rhythm));
      const shape = mostCommon(ph.map((p) => p.shape));
      if (rhythm / ph.length >= 0.6) flags.push(`melody: ${rhythm} of ${ph.length} phrases share one rhythm`);
      if (shape / ph.length >= 0.5) flags.push(`melody: ${shape} of ${ph.length} phrases share one contour`);
    }
  }
  if (options.budget !== undefined && load.peak > options.budget) {
    flags.push(`load: peak ${load.peak} osc over budget ${options.budget}`);
  }
  out.push('');
  out.push(flags.length ? `flags: ${flags.join(' · ')}` : 'flags: none');

  if (options.verbose) {
    out.push('');
    out.push('tracks in file order: ' + song.tracks.map((t) => `${t.id}(${t.role})`).join(', '));
    out.push('bars: ' + song.bars.map((b, i) => `${i + 1}:${b.ticks}`).filter((_, i) => i > 0).slice(0, 0).join(''));
  }
  return out.join('\n');
}
