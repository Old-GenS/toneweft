// Pure song analysis shared by the song checker and the audition page. This file must not import
// from `node:` or vitest, because the browser page bundles it.
import { chordTones, parseChordMap } from '../../src/music/chords';
import type { ChordMap } from '../../src/music/chords';
import { midiName, NOTE_NAMES, parsePitch } from '../../src/music/pitch';
import { parseSong, TICKS_PER_WHOLE } from '../../src/music/song';
import type { Song } from '../../src/music/song';
import { barAt, buildTimeline, secondsToTick, tickToSeconds } from '../../src/music/timing';

const MIN_SECONDS = 0.3;
const noteName = (midi: number): string => midiName(midi, NOTE_NAMES.mixed);
// A song explains a deliberate clash or off-chord note with `# ok @<bar> <track> <note>: <reason>`,
// on its own line anywhere in the file. A counted note whose bar, track id and pitch match one of
// these lines counts as explained instead; the line is then no longer "unused".
const OK_LINE = /^#\s*ok\s+@(\d+)\s+(\S+)\s+([A-G](?:#|b)?[0-8])\s*:\s*(.*)$/gm;
interface OkLine { bar: number; track: string; note: string; midi: number; reason: string; used: boolean; }

function parseOkLines(text: string): OkLine[] {
  return [...text.matchAll(OK_LINE)].flatMap((match) => {
    const midi = parsePitch(match[3]);
    return midi === null ? [] : [{
      bar: Number(match[1]), track: match[2], note: match[3], midi,
      reason: match[4].trim(), used: false,
    }];
  });
}

/** One clash or off-chord note. */
export interface NoteFinding {
  bar: number;
  track: string;
  midi: number;
  /** For a clash: the pad or bass note a semitone below, in some octave. */
  over?: { track: string; midi: number };
  /** Pitch classes the note could move to: the bar's chord, else what the pad and bass play under it. */
  safe: number[];
  /** The bar's chord, when the song's `# chords:` map names one there. */
  chord: string | null;
  /** The reason of the song's `# ok` line for this note. */
  ok?: string;
}

export interface SongAnalysis {
  ok: boolean;
  /** Parse errors (first 3) when `!ok`. */
  errors: string[];
  seconds: number;
  bars: number;
  clashes: number;
  explained: number;
  /** `null` when the song has no `# chords:` map. */
  offChord: number | null;
  clashByTrack: Record<string, number>;
  /** Every clash, then every off-chord note, explained ones included. */
  findings: NoteFinding[];
  /** The `--detail` lines: clashes first, then off-chord notes. */
  details: string[];
  unusedOk: string[];
  /** Extra fields the song checker needs to print exactly what it printed before this extraction. */
  clashAt: string[];
  offChordByTrack: Record<string, number>;
  explainedOffChord: number;
  chordError: string | null;
  /** The parsed song, when parsing succeeded. */
  song: Song | null;
}

const empty = (errors: string[]): SongAnalysis => ({
  ok: false,
  errors,
  seconds: 0,
  bars: 0,
  clashes: 0,
  explained: 0,
  offChord: null,
  clashByTrack: {},
  findings: [],
  details: [],
  unusedOk: [],
  clashAt: [],
  offChordByTrack: {},
  explainedOffChord: 0,
  chordError: null,
  song: null,
});

/** Parses and checks one song's text: length, clashes and off-chord notes. */
export function analyzeSong(text: string): SongAnalysis {
  const result = parseSong(text);
  if (!result.ok) return empty(result.errors.slice(0, 3));
  const song = result.song;
  const timeline = buildTimeline(song);
  const okLines = parseOkLines(text);
  // A matching `# ok` line explains every counted note in its bar, on its track, at its pitch.
  const explain = (bar: number, track: number, pitch: number): OkLine | undefined => {
    const found = okLines.find((ok) => ok.bar === bar && ok.track === song.tracks[track].id && ok.midi === pitch);
    if (found) found.used = true;
    return found;
  };
  // Every pitched part except the pad and bass: any track whose role is not pad, bass, or drums
  // (lead, lead2, counter, arp, chords, and the melody track whatever its role).
  const checked = new Set(
    song.tracks.flatMap((t, i) => (t.role !== 'pad' && t.role !== 'bass' && t.role !== 'drums' ? [i] : [])),
  );
  const under = new Set(
    song.tracks.flatMap((t, i) => (t.role === 'pad' || t.role === 'bass' ? [i] : [])),
  );
  let chordMap: ChordMap | null = null;
  let chordError: string | null = null;
  try {
    chordMap = parseChordMap(text);
  } catch (error) {
    chordError = error instanceof Error ? error.message : String(error);
  }
  const where: string[] = [];
  const findings: NoteFinding[] = [];
  const details: string[] = [];
  const perTrack = new Map<number, number>();
  let clashes = 0;
  let explainedClashes = 0;
  for (const note of timeline.notes) {
    if (!checked.has(note.track) || note.duration < MIN_SECONDS) continue;
    const below = timeline.notes.filter((other) => under.has(other.track)
      && other.start <= note.start + 1e-6 && other.start + other.duration > note.start + 1e-6);
    const sounding = [...new Set(below.flatMap((other) => other.pitches.map((pitch) => pitch % 12)))];
    for (const other of below) {
      for (const a of note.pitches) {
        for (const b of other.pitches) {
          if ((((a - b) % 12) + 12) % 12 !== 1) continue;
          const bar = barAt(song, secondsToTick(song, note.start)).number;
          const chord = chordMap?.chordAt(bar) ?? null;
          const ok = explain(bar, note.track, a);
          if (ok) {
            explainedClashes += 1;
          } else {
            clashes += 1;
            perTrack.set(note.track, (perTrack.get(note.track) ?? 0) + 1);
            if (where.length < 3) where.push(`${note.start.toFixed(1)}s`);
          }
          findings.push({
            bar, track: song.tracks[note.track].id, midi: a, over: { track: song.tracks[other.track].id, midi: b },
            chord, safe: (chord && chordTones(chord)) || sounding, ok: ok?.reason,
          });
          details.push(
            `  ${note.start.toFixed(1)}s ${song.tracks[note.track].id} ${noteName(a)} (${note.duration.toFixed(2)}s) over ${song.tracks[other.track].id} ${noteName(b)}${ok ? ` ok: ${ok.reason}` : ''}`,
          );
        }
      }
    }
  }
  const offPerTrack = new Map<number, number>();
  let offChord = 0;
  let explainedOff = 0;
  if (chordMap) {
    for (let trackIndex = 0; trackIndex < song.tracks.length; trackIndex++) {
      const track = song.tracks[trackIndex];
      if (track.role === 'drums') continue;
      for (const note of track.notes) {
        // The bar is the last one that starts at or before the note.
        let bar = song.bars[0];
        for (const candidate of song.bars) {
          if (candidate.startTick > note.tick) break;
          bar = candidate;
        }
        if (!bar) continue;
        const chord = chordMap.chordAt(bar.number);
        if (chord === null) continue;
        const tones = chordTones(chord);
        if (!tones) continue;
        const length =
          tickToSeconds(song, note.tick + note.ticks) - tickToSeconds(song, note.tick);
        if (length < MIN_SECONDS) continue;
        const beat = TICKS_PER_WHOLE / bar.time[1];
        if ((note.tick - bar.startTick) % beat !== 0) continue;
        const offending = note.pitches.find(
          (pitch) => !tones.includes(((pitch % 12) + 12) % 12),
        );
        if (offending === undefined) continue;
        const ok = explain(bar.number, trackIndex, offending);
        if (ok) explainedOff += 1;
        else {
          offChord += 1;
          offPerTrack.set(trackIndex, (offPerTrack.get(trackIndex) ?? 0) + 1);
        }
        findings.push({ bar: bar.number, track: track.id, midi: offending, chord, safe: tones, ok: ok?.reason });
        const start = tickToSeconds(song, note.tick);
        details.push(
          `  off-chord bar ${bar.number} (${chord}) ${track.id} ${noteName(offending)} (${length.toFixed(2)}s) at ${start.toFixed(1)}s${ok ? ` ok: ${ok.reason}` : ''}`,
        );
      }
    }
  }
  const clashByTrack: Record<string, number> = {};
  for (const [track, count] of perTrack) clashByTrack[song.tracks[track].id] = count;
  const offChordByTrack: Record<string, number> = {};
  for (const [track, count] of offPerTrack) offChordByTrack[song.tracks[track].id] = count;
  const unusedOk = okLines
    .filter((ok) => !ok.used)
    .map((ok) => `unused ok @${ok.bar} ${ok.track} ${ok.note}`);

  return {
    ok: true,
    errors: [],
    seconds: timeline.duration,
    bars: song.bars.length,
    clashes,
    explained: explainedClashes,
    offChord: chordMap ? offChord : null,
    clashByTrack,
    findings,
    details,
    unusedOk,
    clashAt: where,
    offChordByTrack,
    explainedOffChord: explainedOff,
    chordError,
    song,
  };
}
