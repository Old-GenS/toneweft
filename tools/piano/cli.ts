// Piano model tools. Dev-only; nothing here ships in the package.
//
//   npm run piano -- analyze <dir> --name <id> [--source <text>] [--out <file>] [--mode piano|modal|string]
//       Splits <dir>/soft.wav, medium.wav and hard.wav (whichever exist) into notes, measures each
//       one, and writes the model to src/audio/piano-models/<id>.ts (or --out) and the split points,
//       per-note measurements and match scores to <dir>/analysis.json for the comparison page.
//       <dir>/takes.json may list the notes each take holds, if it is not the full list.
//       --mode modal peak-picks measured partials for struck bars instead of fitting string
//       stiffness, and stores them as ratios on a single-body model. --mode string fits a stiff
//       string like the piano but on one string per note, with no unison beating.
//   npm run piano -- compare <dir> [--port <n>] [--host]
//       Starts the comparison page for an analysed folder.
//   npm run piano -- notes
//       Prints the note list to play in each take.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import type { PianoAnchor, PianoModel } from '../../src/audio/piano.ts';
import { packPianoModel, pianoSamples } from '../../src/audio/piano.ts';
import { analyzeNote, type NoteReport } from './analyze.ts';
import { median } from './dsp.ts';
import { matchError } from './match.ts';
import { LAYERS, NOTES, noteHz, noteName } from './notes.ts';
import { splitGuided } from './split.ts';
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
  const out = resolve(option(args, '--out') ?? join(REPO, 'src/audio/piano-models', `${name}.ts`));
  const takesFile = join(dir, 'takes.json');
  const listed: Record<string, string[]> = existsSync(takesFile) ? JSON.parse(readFileSync(takesFile, 'utf8')) : {};

  const anchors: PianoAnchor[] = [];
  const layers: AnalysisFile['layers'] = [];
  const segments = new Map<string, Float32Array>();
  let sampleRate = 0;
  for (const layer of LAYERS) {
    const file = join(dir, `${layer.name}.wav`);
    if (!existsSync(file)) continue;
    const audio = readWav(readFileSync(file));
    sampleRate ||= audio.sampleRate;
    if (audio.sampleRate !== sampleRate) throw new Error(`${layer.name}.wav is ${audio.sampleRate} Hz; the takes must share a sample rate`);
    const notes = listed[layer.name]?.map(parseNote) ?? NOTES;
    const split = splitGuided(audio.samples, audio.sampleRate, notes);
    const reports: AnalysisFile['layers'][number]['notes'] = [];
    split.forEach((segment, i) => {
      const midi = notes[i];
      const samples = audio.samples.subarray(segment.start, segment.end);
      const { anchor, report } = analyzeNote(samples, audio.sampleRate, midi, layer.velocity, mode);
      anchors.push(anchor);
      segments.set(`${layer.name}:${midi}`, samples);
      reports.push({ ...report, start: segment.start, end: segment.end, match: NaN });
    });
    layers.push({ name: layer.name, velocity: layer.velocity, file: basename(file), notes: reports });
    console.log(`${layer.name}: ${split.length} notes`);
  }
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
    a.cents = stretch.get(a.midi)!;
    if (beat) a.beat = beat.get(a.midi)!;
  }
  // Score each note's rebuild from its own anchor against its recording, at the piano's own tuning
  // (the offset put back) so the partials line up.
  for (const layer of layers) {
    for (const note of layer.notes) {
      const original = segments.get(`${layer.name}:${note.midi}`)!;
      const a = anchors.find((x) => x.midi === note.midi && x.velocity === layer.velocity)!;
      const tuned: PianoAnchor = { ...a, cents: a.cents + offset };
      const model: PianoModel = { name, source, ...(mode !== 'piano' ? { unison: false } : {}), anchors: [tuned] };
      const rebuilt = pianoSamples(sampleRate, note.midi, layer.velocity, model, original.length / sampleRate);
      const f0 = noteHz(note.midi) * 2 ** (tuned.cents / 1200);
      note.match = Number(matchError(original, rebuilt, sampleRate, f0, a.inharmonicity, a.ratios).mean.toFixed(1));
    }
  }

  // A badly measured anchor is worse than none: leave out notes that sound like another pitch or
  // rebuild more than 10 dB off, and let their neighbours be interpolated instead.
  const left: string[] = [];
  const kept = anchors.filter((a) => {
    const layer = layers.find((l) => l.velocity === a.velocity)!;
    const note = layer.notes.find((n) => n.midi === a.midi)!;
    const bad = note.match > LEAVE_OUT_DB || note.warnings.some((w) => w.startsWith('sounds like'));
    if (bad) {
      left.push(`${note.note} ${layer.name}`);
      note.leftOut = true;
    }
    return !bad;
  });
  const model: PianoModel = { name, source, ...(mode !== 'piano' ? { unison: false } : {}), anchors: kept };
  const packed = packPianoModel(model);

  const constant = `${name.replace(/-/g, '_').toUpperCase()}_PIANO`;
  const pianoModule = relative(dirname(out), join(REPO, 'src/audio/piano')).replace(/\\/g, '/').replace(/^(?!\.)/, './');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, [
    `// Generated by \`npm run piano -- analyze\` from ${source}.`,
    '// Do not edit by hand: re-run the analysis. See docs/piano.md.',
    '',
    `import { unpackPianoModel } from '${pianoModule}';`,
    `import type { PianoModel } from '${pianoModule}';`,
    '',
    // A JSON string, not an object literal, so bundlers keep it on one line.
    `export const ${constant}: PianoModel = unpackPianoModel(JSON.parse('${JSON.stringify(packed).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'));`,
    '',
  ].join('\n'));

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

function printNotes(): void {
  console.log(`Play these ${NOTES.length} notes low to high in each take (soft, medium, hard):\n`);
  console.log(NOTES.map(noteName).join('  '));
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'analyze') analyze(args);
  else if (command === 'notes') printNotes();
  else if (command === 'compare') {
    const { startCompare } = await import('./compare-server.ts');
    const port = option(args, '--port');
    const { url } = await startCompare(args[0] ?? '', { port: port ? Number(port) : 0, host: args.includes('--host') });
    console.log(`comparison page: ${url}`);
  } else {
    console.log('usage: npm run piano -- analyze <dir> --name <id> | compare <dir> | notes');
    process.exitCode = command ? 1 : 0;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
