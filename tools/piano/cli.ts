// Piano model tools. Dev-only; nothing here ships in the package.
//
//   npm run piano -- analyze <dir> --name <id> [--source <text>] [--out <file>] [--mode piano|modal|string]
//       Splits <dir>/soft.wav, medium.wav and hard.wav (whichever exist) into notes, measures each
//       one, and writes the model to src/audio/piano-models/<id>.ts (or --out) and the split points,
//       per-note measurements and match scores to <dir>/analysis.json for the comparison page.
//       <dir>/takes.json may list the notes each take holds, if it is not the full list, and
//       "groups": { "<take>": [<notes per file>, …] } when the take was joined from several files
//       with a second of digital silence between them, and "starts" (each file's first sample);
//       each file is then split on its own.
//       --mode modal peak-picks measured partials for struck bars instead of fitting string
//       stiffness, and stores them as ratios on a single-body model. --mode string fits a stiff
//       string like the piano but on one string per note, with no unison beating.
//       --step <n> thins the kept anchors to every nth note (keeping each take's range ends).
//       --in-tune sets every note's tuning to equal temperament instead of the measured tuning (for
//       players whose intonation wanders, like the Iowa pizzicato).
//       --smooth-decays <semitones> replaces each anchor's decay times with the median over the
//       anchors of its take within that many semitones, before thinning (for uneven recordings).
//   npm run piano -- thin <model-file> [--step 3] [--name <id>] [--out <file>]
//       Thins a generated model to every step-th measured note (default 3), keeping the lowest
//       and highest anchor of each velocity so the range ends stay measured. --name renames the
//       model and --out writes elsewhere (the default overwrites the input).
//   npm run piano -- compare <dir> [--port <n>] [--host]
//       Starts the comparison page for an analysed folder.
//   npm run piano -- notes
//       Prints the note list to play in each take.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import type { PackedPianoAnchor, PackedPianoModel, PianoAnchor, PianoModel } from '../../src/audio/piano.ts';
import { packPianoModel, pianoSamples } from '../../src/audio/piano.ts';
import { analyzeNote, pitchCents, type NoteReport } from './analyze.ts';
import { median } from './dsp.ts';
import { matchError } from './match.ts';
import { LAYERS, NOTES, noteHz, noteName } from './notes.ts';
import { splitByGroups, splitBySilence, splitGuided, type Segment } from './split.ts';
import { readWav } from './wav.ts';

const REPO = resolve(import.meta.dirname, '../..');
/** Anchors that rebuild worse than this are left out of the model. */
const LEAVE_OUT_DB = 10;

export interface AnalysisFile {
  model: string;
  modelFile: string;
  sampleRate: number;
  layers: {
    name: string;
    velocity: number;
    file: string;
    notes: (NoteReport & { start: number; end: number; match: number; leftOut?: boolean })[];
  }[];
}

function option(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

/** Keeps every step-th note plus the lowest and highest anchor of each velocity. */
function thinAnchors<T extends { midi: number; velocity: number }>(anchors: T[], step: number): T[] {
  const keep = new Set<T>(anchors.filter((a) => a.midi % step === 0));
  const byVelocity = new Map<number, T[]>();
  for (const anchor of anchors) byVelocity.set(anchor.velocity, [...(byVelocity.get(anchor.velocity) ?? []), anchor]);
  for (const group of byVelocity.values()) {
    const low = group.reduce((best, a) => (a.midi < best.midi ? a : best));
    const high = group.reduce((best, a) => (a.midi > best.midi ? a : best));
    keep.add(low);
    keep.add(high);
  }
  return anchors.filter((a) => keep.has(a));
}

/**
 * Each partial's decay times (and late-stage share) become the median over the anchors of the same
 * take within `semitones`. Recorded notes can ring very unevenly (a guitar's high frets damp fast,
 * a note played on another string rings on), and once the model is thinned the notes that happen to
 * be kept would set the ring for their whole neighbourhood. Partial levels stay as measured.
 */
function smoothDecays(anchors: PianoAnchor[], semitones: number): PianoAnchor[] {
  return anchors.map((anchor) => {
    const near = anchors.filter((other) => other.velocity === anchor.velocity && Math.abs(other.midi - anchor.midi) <= semitones);
    return {
      ...anchor,
      partials: anchor.partials.map((partial, i) => {
        const measured = near.map((other) => other.partials[i]).filter((q) => q !== undefined && q.amp > 0);
        if (measured.length === 0) return partial;
        return {
          ...partial,
          decay1: median(measured.map((q) => q.decay1)),
          decay2: median(measured.map((q) => q.decay2)),
          mix: median(measured.map((q) => q.mix)),
        };
      }),
    };
  });
}

function parseStep(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const step = Number(value);
  if (!Number.isInteger(step) || step < 1) throw new Error(`--step must be a positive whole number, not ${value}`);
  return step;
}

const MODEL_NAME = /^[a-z][a-z0-9-]*$/;

/** Reads the packed model from a file `analyze` wrote (a JSON string inside JSON.parse). */
function readPackedModel(file: string): PackedPianoModel {
  const text = readFileSync(file, 'utf8');
  const match = /JSON\.parse\('([\s\S]*)'\)/.exec(text);
  if (!match) throw new Error(`${file} has no JSON.parse('…') model`);
  // Undo the escaping the writer applied for a single-quoted JavaScript string.
  const json = match[1].replace(/\\(['\\])/g, '$1');
  const packed = JSON.parse(json) as PackedPianoModel;
  if (!Array.isArray(packed.anchors)) throw new Error(`${file} has no anchors`);
  return packed;
}

/** Writes a packed model in the same shape as `analyze`. */
function writeModel(out: string, name: string, source: string, packed: PackedPianoModel, step?: number): void {
  const constant = `${name.replace(/-/g, '_').toUpperCase()}_PIANO`;
  const pianoModule = relative(dirname(out), join(REPO, 'src/audio/piano')).replace(/\\/g, '/').replace(/^(?!\.)/, './');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, [
    `// Generated by \`npm run piano -- analyze\` from ${source}.`,
    '// Do not edit by hand: re-run the analysis. See docs/measured-instruments.md.',
    ...(step === undefined ? [] : [`// Thinned to every ${step}rd note by \`npm run piano -- thin\`.`]),
    '',
    `import { unpackPianoModel } from '${pianoModule}';`,
    `import type { PianoModel } from '${pianoModule}';`,
    '',
    // A JSON string, not an object literal, so bundlers keep it on one line.
    `export const ${constant}: PianoModel = unpackPianoModel(JSON.parse('${JSON.stringify(packed).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'));`,
    '',
  ].join('\n'));
}

function parseNote(name: string): number {
  const match = /^([A-G])(b|#)?(-?\d)$/.exec(name.trim());
  if (!match) throw new Error(`not a note name: ${name}`);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[match[1] as 'C'];
  const accidental = match[2] === 'b' ? -1 : match[2] === '#' ? 1 : 0;
  return base + accidental + (Number(match[3]) + 1) * 12;
}

/** Median of each note's value across the layers it was measured in. */
function perNote(anchors: PianoAnchor[], pick: (a: PianoAnchor) => number): Map<number, number> {
  const byNote = new Map<number, number[]>();
  for (const a of anchors) {
    const value = pick(a);
    if (!Number.isFinite(value)) continue;
    byNote.set(a.midi, [...(byNote.get(a.midi) ?? []), value]);
  }
  return new Map([...byNote].map(([midi, values]) => [midi, median(values)]));
}

/** Fills notes missing from `values` from their neighbours, and smooths with a 3-note median. */
function smoothAcross(notes: number[], values: Map<number, number>, fallback: number): Map<number, number> {
  const known = notes.filter((n) => values.has(n));
  const filled = notes.map((n) => {
    if (values.has(n)) return values.get(n)!;
    const nearest = known.reduce((best, k) => (Math.abs(k - n) < Math.abs(best - n) ? k : best), known[0]);
    return nearest === undefined ? fallback : values.get(nearest)!;
  });
  return new Map(notes.map((n, i) => [n, median(filled.slice(Math.max(0, i - 1), i + 2))]));
}

function analyze(args: string[]): void {
  const dir = resolve(args[0] ?? '');
  const name = option(args, '--name');
  if (!args[0] || !name || !/^[a-z][a-z0-9-]*$/.test(name)) {
    throw new Error('usage: npm run piano -- analyze <dir> --name <id> (id: lower-case letters, digits, dashes)');
  }
  const source = option(args, '--source') ?? `measured from ${basename(dir)}`;
  const mode = option(args, '--mode') ?? 'piano';
  if (mode !== 'piano' && mode !== 'modal' && mode !== 'string') throw new Error(`unknown mode: ${mode} (piano, modal or string)`);
  const step = parseStep(option(args, '--step'));
  const inTune = args.includes('--in-tune');
  const smooth = option(args, '--smooth-decays') === undefined ? undefined : parseStep(option(args, '--smooth-decays'));
  const out = resolve(option(args, '--out') ?? join(REPO, 'src/audio/piano-models', `${name}.ts`));
  const takesFile = join(dir, 'takes.json');
  const listed: Record<string, string[]> & { groups?: Record<string, number[]>; starts?: Record<string, number[]> } = existsSync(takesFile) ? JSON.parse(readFileSync(takesFile, 'utf8')) : {};

  // One record per split note. A take may hold the same note twice, so nothing is keyed by MIDI.
  const measured: { anchor: PianoAnchor; report: AnalysisFile['layers'][number]['notes'][number]; samples: Float32Array; cents: number }[] = [];
  const layers: AnalysisFile['layers'] = [];
  let sampleRate = 0;
  for (const layer of LAYERS) {
    const file = join(dir, `${layer.name}.wav`);
    if (!existsSync(file)) continue;
    const audio = readWav(readFileSync(file));
    sampleRate ||= audio.sampleRate;
    if (audio.sampleRate !== sampleRate) throw new Error(`${layer.name}.wav is ${audio.sampleRate} Hz; the takes must share a sample rate`);
    const notes = listed[layer.name]?.map(parseNote) ?? NOTES;
    // A take joined from several files, with the note count of each file listed in takes.json
    // ("groups"), is split one file at a time.
    // Several ways to split a take (at exact digital silences, as edited sample sets allow; one
    // joined file at a time; or pitch-guided over the whole take); keep the one whose notes sit
    // closest to their written pitch. Recordings differ (some files are edited, some not, some
    // players' intonation wanders), and no one method suits them all.
    const misfit = (split: Segment[], region: Float32Array, list: number[]): number =>
      split.reduce((sum, segment, i) => {
        const cents = pitchCents(region.subarray(segment.start, segment.end), audio.sampleRate, list[i], mode);
        return sum + Math.min(300, Math.abs(Number.isFinite(cents) ? cents : 300));
      }, 0);
    const best = (options: Segment[][], region: Float32Array, list: number[]): Segment[] => {
      const scores = options.map((split) => misfit(split, region, list));
      return options[scores.indexOf(Math.min(...scores))];
    };
    const groups = listed.groups?.[layer.name];
    const options: Segment[][] = [];
    const silent = splitBySilence(audio.samples, audio.sampleRate, notes.length);
    if (silent) options.push(silent);
    if (groups) {
      const starts = listed.starts?.[layer.name];
      if (!starts) throw new Error(`takes.json has groups for ${layer.name} but no starts (re-run the fetch script)`);
      options.push(splitByGroups(audio.samples, audio.sampleRate, notes, groups, starts, best));
    }
    options.push(splitGuided(audio.samples, audio.sampleRate, notes));
    const split = options.length === 1 ? options[0] : best(options, audio.samples, notes);
    const reports: AnalysisFile['layers'][number]['notes'] = [];
    split.forEach((segment, i) => {
      const midi = notes[i];
      const samples = audio.samples.subarray(segment.start, segment.end);
      const { anchor, report } = analyzeNote(samples, audio.sampleRate, midi, layer.velocity, mode);
      const entry = { ...report, start: segment.start, end: segment.end, match: NaN };
      reports.push(entry);
      measured.push({ anchor, report: entry, samples, cents: anchor.cents });
    });
    layers.push({ name: layer.name, velocity: layer.velocity, file: basename(file), notes: reports });
    console.log(`${layer.name}: ${split.length} notes`);
  }
  const anchors = measured.map((m) => m.anchor);
  if (anchors.length === 0) throw new Error(`no soft.wav, medium.wav or hard.wav in ${dir}`);

  // String stiffness, tuning and beating belong to the strings, not the strike: one value per note
  // (the median over the takes), smoothed along the keyboard. The piano's overall tuning offset is
  // removed, so a piano tuned a little flat still plays at A440. A modal (struck bar) or single
  // string model has no unison beating, but the tuning offset and cents smoothing still apply.
  const notes = [...new Set(anchors.map((a) => a.midi))].sort((x, y) => x - y);
  const stiffness = mode === 'modal' ? null : smoothAcross(notes, perNote(anchors, (a) => Math.log(a.inharmonicity)), Math.log(3e-4));
  const tuning = perNote(anchors, (a) => a.cents);
  const offset = median([...tuning.values()]);
  const stretch = smoothAcross(notes, new Map([...tuning].map(([m, c]) => [m, c - offset])), 0);
  const beat = mode === 'piano' ? smoothAcross(notes, perNote(anchors, (a) => a.beat), 1) : null;
  for (const a of anchors) {
    if (stiffness) a.inharmonicity = Math.exp(stiffness.get(a.midi)!);
    a.cents = inTune ? 0 : stretch.get(a.midi)!;
    if (beat) a.beat = beat.get(a.midi)!;
  }
  // Score each note's rebuild from its own anchor against its recording, at the pitch the note was
  // measured at, so the partials line up even where the model's tuning (smoothed, or --in-tune)
  // differs from how the note was played. The score judges the timbre, not the intonation.
  for (const { anchor: a, report: note, samples: original, cents } of measured) {
    const tuned: PianoAnchor = { ...a, cents };
    const model: PianoModel = { name, source, ...(mode !== 'piano' ? { unison: false } : {}), anchors: [tuned] };
    const rebuilt = pianoSamples(sampleRate, note.midi, a.velocity, model, original.length / sampleRate);
    const f0 = noteHz(note.midi) * 2 ** (cents / 1200);
    note.match = Number(matchError(original, rebuilt, sampleRate, f0, a.inharmonicity, a.ratios).mean.toFixed(1));
  }

  // A badly measured anchor is worse than none: leave out notes that sound like another pitch or
  // rebuild more than 10 dB off, and let their neighbours be interpolated instead.
  const left: string[] = [];
  const kept = measured.filter(({ anchor: a, report: note }) => {
    const layer = layers.find((l) => l.velocity === a.velocity)!;
    // With --in-tune, a note up to 150 cents off is the player's intonation, not a wrong note.
    const wrongNote = note.warnings.some((w) => w.startsWith('sounds like')) && !(inTune && Math.abs(note.cents - offset) <= 150);
    const bad = note.match > LEAVE_OUT_DB || wrongNote;
    if (bad) {
      left.push(`${note.note} ${layer.name}`);
      note.leftOut = true;
    }
    return !bad;
  }).map((m) => m.anchor);
  const model: PianoModel = {
    name,
    source,
    ...(mode !== 'piano' ? { unison: false } : {}),
    anchors: (() => {
      const even = smooth === undefined ? kept : smoothDecays(kept, smooth);
      return step === undefined ? even : thinAnchors(even, step);
    })(),
  };
  writeModel(out, name, source, packPianoModel(model), step);

  const analysis: AnalysisFile = { model: name, modelFile: relative(REPO, out), sampleRate, layers };
  writeFileSync(join(dir, 'analysis.json'), `${JSON.stringify(analysis, null, 2)}\n`);

  console.log(`\npiano tuned ${offset >= 0 ? '+' : ''}${offset.toFixed(1)} cents from A440 (removed)`);
  console.log('note  layer   cents  stiffness  partials  decay  match');
  for (const layer of layers) {
    for (const n of layer.notes) {
      const flag = n.match > 6 ? '  <- check' : '';
      console.log(`${n.note.padEnd(5)} ${layer.name.padEnd(7)} ${n.cents.toFixed(1).padStart(5)}  ${(Number.isFinite(n.inharmonicity) ? n.inharmonicity.toExponential(1) : '-').padStart(9)}  ${String(n.partials).padStart(8)}  ${n.decay.toFixed(1).padStart(5)}  ${n.match.toFixed(1).padStart(4)} dB${flag}`);
      for (const w of n.warnings) console.log(`      ! ${w}`);
    }
  }
  const scores = layers.flatMap((l) => l.notes.map((n) => n.match)).filter(Number.isFinite);
  console.log(`\nmedian match ${median(scores).toFixed(1)} dB (under ~3 dB is close)`);
  if (left.length) console.log(`left out (neighbours interpolated): ${left.join(', ')}`);
  console.log(`model: ${relative(REPO, out)}\nanalysis: ${relative(REPO, join(dir, 'analysis.json'))}`);
}

function thin(args: string[]): void {
  const file = resolve(args[0] ?? '');
  if (!args[0]) throw new Error('usage: npm run piano -- thin <model-file> [--step 3] [--name <id>] [--out <file>]');
  const step = parseStep(option(args, '--step')) ?? 3;
  const packed = readPackedModel(file);
  const name = option(args, '--name') ?? packed.name;
  if (!MODEL_NAME.test(name)) throw new Error(`model name must be lower-case letters, digits and dashes, not ${name}`);
  const anchors = thinAnchors(packed.anchors, step);
  const out = resolve(option(args, '--out') ?? file);
  writeModel(out, name, packed.source, { ...packed, name, anchors: anchors as PackedPianoAnchor[] }, step);
  console.log(`kept ${anchors.length} of ${packed.anchors.length} anchors`);
}

function printNotes(): void {
  console.log(`Play these ${NOTES.length} notes low to high in each take (soft, medium, hard):\n`);
  console.log(NOTES.map(noteName).join('  '));
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'analyze') analyze(args);
  else if (command === 'thin') thin(args);
  else if (command === 'notes') printNotes();
  else if (command === 'compare') {
    const { startCompare } = await import('./compare-server.ts');
    const port = option(args, '--port');
    const { url } = await startCompare(args[0] ?? '', { port: port ? Number(port) : 0, host: args.includes('--host') });
    console.log(`comparison page: ${url}`);
  } else {
    console.log('usage: npm run piano -- analyze <dir> --name <id> | thin <model-file> | compare <dir> | notes');
    process.exitCode = command ? 1 : 0;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
