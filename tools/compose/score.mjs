// Plumbing shared by every song script, a game's and a music app's: writing a track's bars as song-file text, measuring a
// bar's length in ticks, naming and transposing notes, reading chord symbols, and moving bars
// around. This module must never hold musical choices - pitches, chord progressions, voicings,
// rhythms, grooves, patterns, velocities, swing amounts. Those stay in each song's own script, so a
// new song starts from a blank musical slate and songs never start to sound alike through this file.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  durationText as writeDuration, DURATIONS, midiName, NOTE_NAMES, parseChordSymbol, parsePitch,
  splitDuration as splitTicks,
} from 'toneweft';

// A rest bar.
export const R = 'R';

// The length of each note value in ticks, 4/4 at 3840 ticks a bar.
export const TICKS = { 1: 3840, 2: 1920, 4: 960, 8: 480, 16: 240, 32: 120, 64: 60 };

// Returns the bars as song-file lines. `first`, when given, is written on its own line ahead of
// them (a pickup bar). `marks` is an array of [barIndex, text] pairs or a Map of the same; each
// mark flushes the pending row and writes a comment line before that bar. With `collapseRests`, a
// marked section whose bars are all 'R' is written as one `R*<count>` line after its comment.
export function writeBlock(bars, marks = [], { perRow = 4, first = null, collapseRests = false } = {}) {
  const at = marks instanceof Map ? marks : new Map(marks);
  const markAt = [...at.keys()].sort((a, b) => a - b);
  const lines = first === null ? [] : [`| ${first} |`];
  let row = [];
  const flush = () => { if (row.length) lines.push(`| ${row.join(' | ')} |`); row = []; };
  for (let i = 0; i < bars.length; i += 1) {
    if (at.has(i)) {
      flush();
      lines.push(`# ${at.get(i)}`);
      if (collapseRests) {
        const end = markAt.find((mark) => mark > i) ?? bars.length;
        if (bars.slice(i, end).every((bar) => bar === 'R')) {
          lines.push(`| R*${end - i} |`);
          i = end - 1;
          continue;
        }
      }
    }
    row.push(bars[i]);
    if (row.length === perRow) flush();
  }
  flush();
  return lines.join('\n');
}

const TICKS_OF = new Map([...DURATIONS].map(([ticks, text]) => [text, ticks]));

// The length in ticks of one bar string. 'R' and null count as a whole bar; velocity markings do
// not add length.
export function barLength(bar, wholeBar = 3840) {
  if (bar === 'R' || bar === null) return wholeBar;
  let sum = 0;
  const tokens = bar.match(/\[[^\]]*\][^\s]*|[^\s]+/g) ?? [];
  for (const token of tokens) {
    if (/^v=\d+$/.test(token)) continue;
    const m = token.match(/\/\d+(?:\.\.|\.|t)?/);
    if (!m) throw new Error(`no duration in token ${token}`);
    const ticks = TICKS_OF.get(m[0]);
    if (ticks === undefined) throw new Error(`unknown duration ${m[0]} in token ${token}`);
    sum += ticks;
  }
  return sum;
}

// The text of the single duration with exactly this many ticks.
export const durationText = (ticks) => writeDuration(ticks);

// The lengths `splitDuration` uses unless told otherwise: no triplets, and dots only down to /8.
const PLAIN = [3840, 2880, 1920, 1680, 1440, 960, 720, 480, 240, 120];

// A length as the shortest list of duration texts that add up to it, largest size first.
// `sizes` is which durations may be used, in ticks.
export const splitDuration = (ticks, sizes = PLAIN) => splitTicks(ticks, sizes);

// A span as repeated notes: `fn` gets the index and the unit's duration text.
export function fillUnits(ticks, unit, fn) {
  return Array.from({ length: ticks / unit }, (_, i) => fn(i, durationText(unit))).join(' ');
}

// Note spellings, chosen per song: sharps, flats, or the mixed spellings most of them use.
export const { sharps: SHARPS, flats: FLATS, mixed: MIXED } = NOTE_NAMES;

// A MIDI number as a note name with an octave, spelled from `names`.
export const noteName = (midi, names = SHARPS) => midiName(midi, names);

// The MIDI number of a note name like C4, C#4 or Db4.
export function noteMidi(name) {
  const midi = parsePitch(name);
  if (midi === null) throw new Error(`bad note ${name}`);
  return midi;
}

// A chord symbol as { pc (root pitch class), iv (intervals), bass (slash bass pitch class) }, moved
// by `shift` semitones.
export function parseChord(symbol, shift = 0) {
  const chord = parseChordSymbol(symbol);
  if (!chord) throw new Error(`bad chord ${symbol}`);
  const moved = (pc) => (((pc + shift) % 12) + 12) % 12;
  return { pc: moved(chord.root), iv: chord.intervals, bass: moved(chord.bass) };
}

// Pitches as a bracket chord text, spelled by `name`.
export function chordText(pitches, name = noteName) {
  return `[${pitches.map((pitch) => name(pitch)).join(' ')}]`;
}

// A bar's note text moved by `by` semitones, spelled by `name`.
export function transpose(text, by, name = noteName) {
  if (by === 0) return text;
  return text.replace(/\b[A-G](?:#|b)?\d\b/g, (match) => name(noteMidi(match) + by));
}

// `fn` called with each index from 0 to n - 1.
export function times(n, fn) {
  return Array.from({ length: n }, (_, i) => fn(i));
}

// The bar repeated n times.
export function repeatBar(bar, n) {
  return Array(n).fill(bar);
}

// Bars repeated n times, flattened.
export function repeatBars(bars, n) {
  return Array.from({ length: n }, () => bars).flat();
}

// n bars taken from `list`, starting over when it runs out.
export function cycle(list, n) {
  return Array.from({ length: n }, (_, i) => list[i % list.length]);
}

// Bars with `v=<vel> ` set on the first bar and on the first bar after a rest.
export function entryVelocity(vel, bars, { afterRests = true } = {}) {
  return bars.map((bar, i) => {
    if (bar === null || bar === undefined || bar === R) return R;
    const previous = bars[i - 1];
    const afterRest = previous === null || previous === undefined || previous === R;
    return i === 0 || (afterRests && afterRest) ? `v=${vel} ${bar}` : bar;
  });
}

// The value of the last [start, value] entry whose start is at or before i.
export function valueAt(table, i) {
  return table.filter(([a]) => a <= i).pop()[1];
}

// A list of [1-based bar, text] pairs as a Map of [0-based bar, text] marks for writeBlock.
export function barMarks(list) {
  return new Map([...list].map(([bar, text]) => [bar - 1, text]));
}

// A bar of chord symbols as { c: parseChord(s), ticks } spans, one span per chord.
export function chordSpans(text) {
  const symbols = text.split(' ');
  return symbols.map((s) => ({ c: parseChord(s), ticks: 3840 / symbols.length }));
}

// Each bar's chord spans passed to `fn(c, ticks)` and joined back into bar text.
export function eachChord(texts, fn) {
  return texts.map((t) => chordSpans(t).map(({ c, ticks }) => fn(c, ticks)).join(' '));
}

// A tick offset as note text: '' for none, '+12' later, '-6' earlier.
export function offsetText(ticks) {
  if (!ticks) return '';
  return ticks > 0 ? `+${ticks}` : String(ticks);
}

// A note, chord or drum hit as song text: `name/dur`, then the offset, then `:vel`. The song picks
// the name (its spelling, or a bracket chord) and the velocity (its own cap).
export function noteText(name, dur, vel, off = 0) {
  return `${name}/${dur}${offsetText(off)}:${vel}`;
}

// A velocity rounded into 1..max.
export function clampVelocity(v, max = 127) {
  return Math.max(1, Math.min(max, Math.round(v)));
}

// The tracks, bar marks and section writer shared by the generators that lay parts out section by
// section. `keys` names the tracks; `section(name, n, parts)` adds n bars, resting where a part has
// no bar. A `label` names the mark from the section's 1-based start and end bars; `exact` requires
// every part it is given to supply exactly n bars; `map` reworks each bar before it is stored.
// `barTicks`, given to the builder or to one section, makes every stored non-rest bar that many
// ticks or the section throws with the bar's number; without it no bar length is checked.
export function sectionBuilder(keys, { label, exact = false, barTicks } = {}) {
  const tracks = Object.fromEntries(keys.map((k) => [k, []]));
  const marks = [];
  const sections = [];
  function section(name, n, parts, { map, barTicks: sectionBarTicks } = {}) {
    const start = tracks[keys[0]].length + 1;
    const end = start + n - 1;
    const want = sectionBarTicks ?? barTicks;
    marks.push([start - 1, label ? label(name, start, end) : name]);
    sections.push({ name, start, end });
    for (const key of keys) {
      const list = parts[key] ?? [];
      if (list.length > n) throw new Error(`${name}: ${key} has ${list.length} bars, more than ${n}`);
      if (exact && parts[key] !== undefined && list.length !== n) throw new Error(`${name}: ${key} has ${list.length} bars`);
      for (let i = 0; i < n; i += 1) {
        const bar = map ? map(list[i] ?? R, key) : list[i] ?? R;
        if (want !== undefined && bar !== R) {
          const got = barLength(bar, want);
          if (got !== want) throw new Error(`${name}: ${key} bar ${start + i} is ${got} ticks, not ${want}: ${bar}`);
        }
        tracks[key].push(bar);
      }
    }
  }
  // The first bar of the first section whose name starts with `name`.
  const startOf = (name) => sections.find((s) => s.name.startsWith(name)).start;
  return { tracks, marks, sections, section, startOf, block: (key, options) => writeBlock(tracks[key], marks, options) };
}

// The chords, section starts, chord-range lookup and `# chords:`/`# <start>-<end>:` header lines
// for a form of { name, bars } entries, each bars string a bar of space-separated chord names.
export function formHeader(form) {
  const chords = form.flatMap((section) => section.bars.split(' '));
  const starts = form.map((_, index) =>
    1 + form.slice(0, index).reduce((sum, section) => sum + section.bars.split(' ').length, 0));
  const chordRange = (from, count) => chords.slice(from - 1, from - 1 + count);
  // The chord symbol of a 1-based bar, so a part can read its own bar's chord.
  const at = (bar) => chords[bar - 1];
  const chordLines = form.map((section, index) =>
    `${index === 0 ? '# chords:' : `# chords @${starts[index]}:`} ${section.bars}`);
  const formLines = form.map((section, index) => {
    const end = starts[index] + section.bars.split(' ').length - 1;
    return `# ${starts[index]}-${end}: ${section.name}`;
  });
  // The chords of the section with this name, as its bars string.
  const chordsOf = (name) => form.find((section) => section.name === name).bars;
  return { chords, starts, chordRange, at, chordsOf, chordLines, formLines };
}

// The generator's output folder: the first argument, or `fallback` (the app's songs folder).
export function outDir(fallback = 'src/songs') {
  return process.argv[2] ?? fallback;
}

// Writes a song file under out, making the folder first, and returns the path written.
export function saveSong(out, file, text) {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, file), text);
  return join(out, file);
}

// A bar of chord symbols as runs over `barTicks`, each symbol an equal share of the bar, with the
// same symbol repeated in a row merged into one longer run: [{ symbol, chord, ticks }]. `shift`
// moves every chord by that many semitones.
export function chordRuns(text, barTicks = 3840, shift = 0) {
  const symbols = text.split(' ');
  const each = barTicks / symbols.length;
  const runs = [];
  for (const symbol of symbols) {
    const last = runs[runs.length - 1];
    if (last && last.symbol === symbol) last.ticks += each;
    else runs.push({ symbol, chord: parseChord(symbol, shift), ticks: each });
  }
  return runs;
}

// The chord's pitch classes, root first, in the order of its intervals.
export function chordPitchClasses({ pc, iv }) {
  return iv.map((i) => (pc + i) % 12);
}

// The MIDI notes from lo to hi that belong to the chord, lowest first.
export function chordTones(chord, lo, hi) {
  const pcs = chordPitchClasses(chord);
  const out = [];
  for (let n = lo; n <= hi; n += 1) if (pcs.includes(n % 12)) out.push(n);
  return out;
}

// The note of pitch class `pc` from lo to hi nearest to `prev`.
export function nearestPitch(pc, prev, lo, hi) {
  let best = null;
  for (let n = lo; n <= hi; n += 1) {
    if (((n % 12) + 12) % 12 === pc && (best === null || Math.abs(n - prev) < Math.abs(best - prev))) best = n;
  }
  if (best === null) throw new Error(`no pitch class ${pc} from ${lo} to ${hi}`);
  return best;
}

// The voicing of the chord from lo to hi, as many notes as `prev` with no pitch class twice,
// holding every pitch class in `must`, that moves least in total from `prev`. The song picks the
// range, the number of voices and what must be held.
export function closestVoicing(chord, prev, { lo, hi, must = [] }) {
  const tones = chordTones(chord, lo, hi);
  let best = null;
  const pick = (from, chosen) => {
    if (chosen.length === prev.length) {
      const pcs = new Set(chosen.map((n) => n % 12));
      if (pcs.size < chosen.length || !must.every((p) => pcs.has(p))) return;
      const cost = chosen.reduce((sum, n, i) => sum + Math.abs(n - prev[i]), 0);
      if (!best || cost < best.cost) best = { notes: chosen, cost };
      return;
    }
    for (let i = from; i < tones.length; i += 1) pick(i + 1, [...chosen, tones[i]]);
  };
  pick(0, []);
  if (!best) throw new Error(`no ${prev.length}-note voicing from ${lo} to ${hi}`);
  return best.notes;
}

// Bars moved by `by` semitones, spelled by `name`, with rest bars left as they are.
export function transposeBars(bars, by, name = noteName) {
  return bars.map((bar) => (bar === R ? R : transpose(bar, by, name)));
}

// The chord under each beat of a bar of chord symbols (see chordRuns), as a list of parsed chords;
// beats under one run share the same chord object.
export function chordBeats(text, barTicks = 3840, beatTicks = 960, shift = 0) {
  const list = [];
  for (const run of chordRuns(text, barTicks, shift)) for (let t = 0; t < run.ticks; t += beatTicks) list.push(run.chord);
  return list;
}

// A chord-voicing function for one part: each call returns the bracket chord text of the voicing
// (see closestVoicing) that moves least from the part's last one and holds the chord's third and
// any seventh. The song picks the starting voicing, the range and the spelling.
export function voiceLeader(start, lo, hi, name = noteName) {
  let prev = start;
  return (chord) => {
    // Major or minor third, then the sixth or seventh; a suspended chord holds its 2nd or 4th.
    const third = chord.iv.find((i) => i === 3 || i === 4) ?? chord.iv[1];
    const must = [third, ...chord.iv.filter((i) => i > 8)].map((i) => (chord.pc + i) % 12);
    prev = closestVoicing(chord, prev, { lo, hi, must });
    return chordText(prev, name);
  };
}

// A bar of chord symbols as held chords, one per run (see chordRuns): `fn(chord)` gives each run's
// note or bracket chord text, and the run's length is added.
export function heldBar(text, fn, barTicks = 3840, shift = 0) {
  return chordRuns(text, barTicks, shift).map(({ chord, ticks }) => `${fn(chord)}${durationText(ticks)}`).join(' ');
}

// `count` hits of one drum (or notes of one pitch) as song text, each `/<duration>` long, with the
// velocity starting at `from` and moving by `step` each hit: a roll that swells or dies away.
export function rampHits(name, count, duration, from, step) {
  return Array.from({ length: count }, (_, i) => `${name}/${duration}:${from + i * step}`).join(' ');
}

// A bar written on a grid, as song text: each token is a note, a bracket chord or `r`, then
// `*<units>` when it is not one unit long (halves allowed), then any of `'` (staccato), `~` (tie)
// or `^` (bend). `unit` is the grid's step in ticks. `touch({ at, units, name })` gives a note's
// { vel, off }, from the song; a tie or bend's next note takes neither.
export function gridBar(text, unit, touch = () => ({})) {
  let at = 0;
  let joined = false;
  return (text.match(/\[[^\]]*\]\S*|\S+/g) ?? []).map((token) => {
    const m = /^(\[[^\]]*\]|[A-G][#b]?\d|r)(?:\*([\d.]+))?(')?([~^]*)$/.exec(token);
    if (!m) throw new Error(`bad grid token ${token} in ${text}`);
    const [, name, length, staccato = '', join = ''] = m;
    const units = Number(length ?? 1);
    const start = at;
    at += units;
    const dur = durationText(units * unit);
    if (name === 'r') return `r${dur}`;
    const { vel, off } = joined ? {} : touch({ at: start, units, name });
    joined = join !== '';
    return `${name}${dur}${staccato}${offsetText(off)}${vel ? `:${vel}` : ''}${join}`;
  }).join(' ');
}

// A bar of drums on a grid, as song text: `rows` maps a drum name to one character per step, `.`
// for silence or a digit for a level, which `velocity(digit)` turns into a velocity. Hits on one
// step become a chord at the loudest one's velocity; `off(step)` gives a step's tick offset.
export function drumGrid(rows, unit, velocity, off = () => 0) {
  const names = Object.keys(rows);
  const steps = rows[names[0]].length;
  for (const n of names) if (rows[n].length !== steps) throw new Error(`${n} has ${rows[n].length} steps, not ${steps}`);
  return times(steps, (i) => {
    const hits = names.filter((n) => rows[n][i] !== '.');
    if (hits.length === 0) return `r${durationText(unit)}`;
    const level = Math.max(...hits.map((n) => Number(rows[n][i])));
    const name = hits.length === 1 ? hits[0] : `[${hits.join(' ')}]`;
    return `${name}${durationText(unit)}${offsetText(off(i))}:${velocity(level)}`;
  }).join(' ');
}

// Bars written on a grid (see gridBar), rests left as they are. `touchFor(i)` gives bar i's touch, so
// a song can shape a phrase across its bars. A note tied or bent over a bar line takes no touch.
export function gridBars(bars, unit, touchFor) {
  return bars.map((bar, i) => {
    if (bar === R) return R;
    const touch = touchFor(i);
    const heldOver = i > 0 && /[~^]$/.test(bars[i - 1]);
    return gridBar(bar, unit, (note) => (heldOver && note.at === 0 ? {} : touch(note)));
  });
}
