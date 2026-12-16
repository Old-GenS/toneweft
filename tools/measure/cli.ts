// Measured-instrument tools. Dev-only; nothing here ships in the package.
//
//   npm run measure -- analyze <dir> --name <id> [--source <text>] [--out <file>] [--mode piano|modal|string]
//       Splits <dir>/soft.wav, medium.wav and hard.wav (whichever exist) into notes, measures each
//       one, and writes the model to src/audio/measured-models/<id>.ts (or --out) and the split points,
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
//       --noise asks the analyzer to measure each anchor's noise layer (levels, attack, decay); it
//       is off by default because real-recording separation is not accurate yet
//       (docs/noise-layer.md). With --noise, each anchor's layer is smoothed over its take within
//       2 semitones before thinning.
//   npm run measure -- thin <model-file> [--step 3] [--name <id>] [--out <file>]
//       Thins a generated model to every step-th measured note (default 3), keeping the lowest
//       and highest anchor of each velocity so the range ends stay measured. --name renames the
//       model and --out writes elsewhere (the default overwrites the input).
//   npm run measure -- derive <model-file> --name <id> --as "<instrument>" [--tilt dB] [--decay x]
//         [--decay-tilt dB] [--stiffness x] [--hammer x] [--partials n] [--ratios a,b,c]
//       Makes a model for an instrument that was not measured from one that works the same way
//       (see deriveModel in model.ts), written like an analysed model with its settings in the
//       header and source.
//   npm run measure -- compare <dir> [--port <n>] [--host]
//       Starts the comparison page for an analysed folder.
//   npm run measure -- notes
//       Prints the note list to play in each take.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import type { PackedMeasuredAnchor, PackedMeasuredModel, MeasuredAnchor, MeasuredModel } from '../../src/audio/measured.ts';
import { packMeasuredModel, measuredSamples, unpackMeasuredModel } from '../../src/audio/measured.ts';
import { analyzeNote, pitchCents, type NoteReport } from './analyze.ts';
import { median } from './dsp.ts';
import { matchError } from './match.ts';
import { deriveModel, leaveOut, perNote, smoothAcross, smoothDecays, smoothNoise, thinAnchors, type DeriveOptions } from './model.ts';
import { LAYERS, NOTES, noteHz, noteName, parseNote } from './notes.ts';
import { splitByGroups, splitBySilence, splitGuided, type Segment } from './split.ts';
import { readWav } from './wav.ts';

const REPO = resolve(import.meta.dirname, '../..');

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

/** The analyze arguments, minus --out/--source, with values that contain a space quoted. */
function analyzeCommand(args: string[]): string {
  const kept: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--out' || arg === '--source') {
      i += 1;
      continue;
    }
    if (arg.startsWith('--out=') || arg.startsWith('--source=')) continue;
    kept.push(/\s/.test(arg) ? `"${arg}"` : arg);
  }
  return kept.join(' ');
}

function parseStep(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const step = Number(value);
  if (!Number.isInteger(step) || step < 1) throw new Error(`--step must be a positive whole number, not ${value}`);
  return step;
}

const MODEL_NAME = /^[a-z][a-z0-9-]*$/;

/** Reads the packed model from a file `analyze` wrote (a JSON string inside JSON.parse). */
function readPackedModel(file: string): PackedMeasuredModel {
  const text = readFileSync(file, 'utf8');
  const match = /JSON\.parse\('([\s\S]*)'\)/.exec(text);
  if (!match) throw new Error(`${file} has no JSON.parse('…') model`);
  // Undo the escaping the writer applied for a single-quoted JavaScript string.
  const json = match[1].replace(/\\(['\\])/g, '$1');
  const packed = JSON.parse(json) as PackedMeasuredModel;
  if (!Array.isArray(packed.anchors)) throw new Error(`${file} has no anchors`);
  return packed;
}

/** 1st, 2nd, 3rd, 4th … */
function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}

/** Writes a packed model in the same shape as `analyze`. */
function writeModel(out: string, name: string, source: string, packed: PackedMeasuredModel, step?: number, made = `Generated by \`npm run measure -- analyze\` from ${source}.`): void {
  const constant = `${name.replace(/-/g, '_').toUpperCase()}_MODEL`;
  const measuredModule = relative(dirname(out), join(REPO, 'src/audio/measured')).replace(/\\/g, '/').replace(/^(?!\.)/, './');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, [
    `// ${made}`,
    `// Do not edit by hand: re-run ${made.startsWith('Derived') ? 'the command above' : 'the analysis'}. See docs/measured-instruments.md.`,
    ...(step === undefined ? [] : [`// Thinned to every ${ordinal(step)} note by \`npm run measure -- thin\`.`]),
    '',
    `import { unpackMeasuredModel } from '${measuredModule}';`,
    `import type { MeasuredModel } from '${measuredModule}';`,
    '',
    // A JSON string, not an object literal, so bundlers keep it on one line.
    `export const ${constant}: MeasuredModel = unpackMeasuredModel(JSON.parse('${JSON.stringify(packed).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'));`,
    '',
  ].join('\n'));
}

type Mode = 'piano' | 'modal' | 'string';
type NoteRecord = AnalysisFile['layers'][number]['notes'][number];
/** One split note: its anchor, its report row, its recording, and the pitch it was measured at. */
interface Measured { anchor: MeasuredAnchor; report: NoteRecord; samples: Float32Array; cents: number }
interface AnalyzeOptions { dir: string; name: string; source: string; mode: Mode; step?: number; inTune: boolean; smooth?: number; noise: boolean; out: string }
type Takes = Record<string, string[]> & { groups?: Record<string, number[]>; starts?: Record<string, number[]> };

function analyzeOptions(args: string[]): AnalyzeOptions {
  const dir = resolve(args[0] ?? '');
  const name = option(args, '--name');
  if (!args[0] || !name || !MODEL_NAME.test(name)) {
    throw new Error('usage: npm run measure -- analyze <dir> --name <id> (id: lower-case letters, digits, dashes)');
  }
  const mode = option(args, '--mode') ?? 'piano';
  if (mode !== 'piano' && mode !== 'modal' && mode !== 'string') throw new Error(`unknown mode: ${mode} (piano, modal or string)`);
  return {
    dir,
    name,
    source: option(args, '--source') ?? `measured from ${basename(dir)}`,
    mode,
    step: parseStep(option(args, '--step')),
    inTune: args.includes('--in-tune'),
    smooth: option(args, '--smooth-decays') === undefined ? undefined : parseStep(option(args, '--smooth-decays')),
    noise: args.includes('--noise'),
    out: resolve(option(args, '--out') ?? join(REPO, 'src/audio/measured-models', `${name}.ts`)),
  };
}

/**
 * Splits one take into its notes. There are several ways (at exact digital silences, as edited
 * sample sets allow; one joined file at a time, when takes.json lists "groups" and "starts"; or
 * pitch-guided over the whole take), and recordings differ (some files are edited, some not, some
 * players' intonation wanders), so no one method suits them all: keep the split whose notes sit
 * closest to their written pitch.
 */
function splitNotes(samples: Float32Array, sampleRate: number, notes: number[], mode: Mode, groups?: number[], starts?: number[], take = ''): Segment[] {
  const misfit = (split: Segment[], region: Float32Array, list: number[]): number =>
    split.reduce((sum, segment, i) => {
      const cents = pitchCents(region.subarray(segment.start, segment.end), sampleRate, list[i], mode);
      return sum + Math.min(300, Math.abs(Number.isFinite(cents) ? cents : 300));
    }, 0);
  const best = (options: Segment[][], region: Float32Array, list: number[]): Segment[] => {
    const scores = options.map((split) => misfit(split, region, list));
    return options[scores.indexOf(Math.min(...scores))];
  };
  const options: Segment[][] = [];
  const silent = splitBySilence(samples, sampleRate, notes.length);
  if (silent) options.push(silent);
  if (groups) {
    if (!starts) throw new Error(`takes.json has groups for ${take} but no starts (re-run the fetch script)`);
    options.push(splitByGroups(samples, sampleRate, notes, groups, starts, best));
  }
  // The guided split can fail (a quiet note's strike not found) where another way still fits, so
  // it only throws when it is the only way left.
  try {
    options.push(splitGuided(samples, sampleRate, notes));
  } catch (error) {
    if (options.length === 0) throw error;
  }
  return options.length === 1 ? options[0] : best(options, samples, notes);
}

/** Reads each take in the folder, splits it and measures every note. */
function measureTakes(o: AnalyzeOptions): { measured: Measured[]; layers: AnalysisFile['layers']; sampleRate: number } {
  const takesFile = join(o.dir, 'takes.json');
  const listed: Takes = existsSync(takesFile) ? JSON.parse(readFileSync(takesFile, 'utf8')) : {};
  // One record per split note. A take may hold the same note twice, so nothing is keyed by MIDI.
  const measured: Measured[] = [];
  const layers: AnalysisFile['layers'] = [];
  let sampleRate = 0;
  for (const layer of LAYERS) {
    const file = join(o.dir, `${layer.name}.wav`);
    if (!existsSync(file)) continue;
    const audio = readWav(readFileSync(file));
    sampleRate ||= audio.sampleRate;
    if (audio.sampleRate !== sampleRate) throw new Error(`${layer.name}.wav is ${audio.sampleRate} Hz; the takes must share a sample rate`);
    const notes = listed[layer.name]?.map(parseNote) ?? NOTES;
    const split = splitNotes(audio.samples, sampleRate, notes, o.mode, listed.groups?.[layer.name], listed.starts?.[layer.name], layer.name);
    const reports: NoteRecord[] = [];
    split.forEach((segment, i) => {
      const samples = audio.samples.subarray(segment.start, segment.end);
      const { anchor, report } = analyzeNote(samples, sampleRate, notes[i], layer.velocity, o.mode, o.noise);
      const entry = { ...report, start: segment.start, end: segment.end, match: NaN };
      reports.push(entry);
      measured.push({ anchor, report: entry, samples, cents: anchor.cents });
    });
    layers.push({ name: layer.name, velocity: layer.velocity, file: basename(file), notes: reports });
    console.log(`${layer.name}: ${split.length} notes`);
  }
  if (measured.length === 0) throw new Error(`no soft.wav, medium.wav or hard.wav in ${o.dir}`);
  return { measured, layers, sampleRate };
}

/**
 * String stiffness, tuning and beating belong to the instrument, not the strike: one value per
 * note (the median over the takes), smoothed along the range. The instrument's overall tuning
 * offset is removed, so one tuned a little flat still plays at A440. A modal (struck bar) or single
 * string model has no unison beating, but the tuning offset and cents smoothing still apply.
 * Changes the anchors in place and returns the offset, in cents.
 */
function fitAcrossNotes(anchors: MeasuredAnchor[], mode: Mode, inTune: boolean): number {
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
  return offset;
}

/**
 * Scores each note's rebuild from its own anchor against its recording, at the pitch the note was
 * measured at, so the partials line up even where the model's tuning (smoothed, or --in-tune)
 * differs from how the note was played. The score judges the timbre, not the intonation.
 */
function scoreRebuilds(measured: Measured[], o: AnalyzeOptions, sampleRate: number): void {
  for (const { anchor: a, report: note, samples: original, cents } of measured) {
    const model: MeasuredModel = { name: o.name, source: o.source, ...(o.mode !== 'piano' ? { unison: false } : {}), anchors: [{ ...a, cents }] };
    const rebuilt = measuredSamples(sampleRate, note.midi, a.velocity, model, original.length / sampleRate);
    const f0 = noteHz(note.midi) * 2 ** (cents / 1200);
    note.match = Number(matchError(original, rebuilt, sampleRate, f0, a.inharmonicity, a.ratios).mean.toFixed(1));
  }
}

/**
 * The model from the measured notes. A badly measured anchor is worse than none: notes that sound
 * like another pitch or rebuild too far off are left out (marked in their report rows) and their
 * neighbours interpolated instead. Then decays are smoothed and the anchors thinned, if asked.
 */
function buildModel(measured: Measured[], layers: AnalysisFile['layers'], o: AnalyzeOptions, offset: number): { model: MeasuredModel; left: string[] } {
  const left: string[] = [];
  const kept = measured.filter(({ anchor: a, report: note }) => {
    const bad = leaveOut(note, o.inTune, offset);
    if (bad) {
      left.push(`${note.note} ${layers.find((l) => l.velocity === a.velocity)!.name}`);
      note.leftOut = true;
    }
    return !bad;
  }).map((m) => m.anchor);
  const even = o.smooth === undefined ? kept : smoothDecays(kept, o.smooth);
  const softened = smoothNoise(even, 2);
  const anchors = o.step === undefined ? softened : thinAnchors(softened, o.step);
  return { model: { name: o.name, source: o.source, ...(o.mode !== 'piano' ? { unison: false } : {}), anchors }, left };
}

/** Prints the per-note table, the median match and what was left out. */
function printReport(layers: AnalysisFile['layers'], offset: number, left: string[], o: AnalyzeOptions): void {
  console.log(`\ntakes tuned ${offset >= 0 ? '+' : ''}${offset.toFixed(1)} cents from A440 (removed)`);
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
  console.log(`model: ${relative(REPO, o.out)}\nanalysis: ${relative(REPO, join(o.dir, 'analysis.json'))}`);
}

function analyze(args: string[]): void {
  const o = analyzeOptions(args);
  const { measured, layers, sampleRate } = measureTakes(o);
  const offset = fitAcrossNotes(measured.map((m) => m.anchor), o.mode, o.inTune);
  scoreRebuilds(measured, o, sampleRate);
  const { model, left } = buildModel(measured, layers, o, offset);
  const made = `Generated by \`npm run measure -- analyze ${analyzeCommand(args)}\` from ${o.source}.`;
  writeModel(o.out, o.name, o.source, packMeasuredModel(model), o.step, made);
  const analysis: AnalysisFile = { model: o.name, modelFile: relative(REPO, o.out), sampleRate, layers };
  writeFileSync(join(o.dir, 'analysis.json'), `${JSON.stringify(analysis, null, 2)}\n`);
  printReport(layers, offset, left, o);
}

function thin(args: string[]): void {
  const file = resolve(args[0] ?? '');
  if (!args[0]) throw new Error('usage: npm run measure -- thin <model-file> [--step 3] [--name <id>] [--out <file>]');
  const step = parseStep(option(args, '--step')) ?? 3;
  const packed = readPackedModel(file);
  const name = option(args, '--name') ?? packed.name;
  if (!MODEL_NAME.test(name)) throw new Error(`model name must be lower-case letters, digits and dashes, not ${name}`);
  const anchors = thinAnchors(packed.anchors, step);
  const out = resolve(option(args, '--out') ?? file);
  writeModel(out, name, packed.source, { ...packed, name, anchors: anchors as PackedMeasuredAnchor[] }, step);
  console.log(`kept ${anchors.length} of ${packed.anchors.length} anchors`);
}

/** Numeric option, or undefined when absent; throws on a value that is not a number. */
function numberOption(args: string[], name: string): number | undefined {
  const value = option(args, name);
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number, not ${value}`);
  return n;
}

function derive(args: string[]): void {
  const file = resolve(args[0] ?? '');
  const name = option(args, '--name');
  if (!args[0] || !name || !MODEL_NAME.test(name)) {
    throw new Error('usage: npm run measure -- derive <model-file> --name <id> --as "<instrument>" [--tilt dB] [--decay x] [--decay-tilt dB] [--stiffness x] [--hammer x] [--partials n] [--ratios a,b,c]');
  }
  const as = option(args, '--as');
  if (!as) throw new Error('--as "<instrument>" is required: what the derived model stands for (it goes in the source)');
  const ratios = option(args, '--ratios')?.split(',').map(Number);
  if (ratios?.some((r) => !Number.isFinite(r) || r <= 0)) throw new Error('--ratios must be positive numbers separated by commas');
  const partials = numberOption(args, '--partials');
  const o: DeriveOptions = {
    tilt: numberOption(args, '--tilt'),
    decay: numberOption(args, '--decay'),
    decayTilt: numberOption(args, '--decay-tilt'),
    stiffness: numberOption(args, '--stiffness'),
    hammer: numberOption(args, '--hammer'),
    partials: partials === undefined ? undefined : Math.max(1, Math.round(partials)),
    ratios,
  };
  const base = unpackMeasuredModel(readPackedModel(file));
  const settings = Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(',') : v}`).join(', ') || 'no changes';
  const source = `${as}, derived from the ${base.name} model (${base.source}): ${settings}`;
  const out = resolve(option(args, '--out') ?? join(REPO, 'src/audio/measured-models', `${name}.ts`));
  const made = `Derived by \`npm run measure -- derive\` from ${relative(REPO, file)}: ${as} (${settings}).`;
  writeModel(out, name, source, packMeasuredModel(deriveModel(base, name, source, o)), undefined, made);
  console.log(`model: ${relative(REPO, out)}\n${source}`);
}

function printNotes(): void {
  console.log(`Play these ${NOTES.length} notes low to high in each take (soft, medium, hard):\n`);
  console.log(NOTES.map(noteName).join('  '));
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'analyze') analyze(args);
  else if (command === 'thin') thin(args);
  else if (command === 'derive') derive(args);
  else if (command === 'notes') printNotes();
  else if (command === 'compare') {
    const { startCompare } = await import('./compare-server.ts');
    const port = option(args, '--port');
    const { url } = await startCompare(args[0] ?? '', { port: port ? Number(port) : 0, host: args.includes('--host') });
    console.log(`comparison page: ${url}`);
  } else {
    console.log('usage: npm run measure -- analyze <dir> --name <id> | thin <model-file> | compare <dir> | notes');
    process.exitCode = command ? 1 : 0;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
