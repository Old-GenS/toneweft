// The measured-instrument comparison page: plays each recorded note against its rebuild. Dev-only.

import type { MeasuredModel } from '../../src/audio/measured.ts';
import { DEFAULT_PIANO, measuredSamples } from '../../src/audio/measured.ts';
import { INSTRUMENTS } from '../../src/audio/instruments.ts';
import type { SynthPatch } from '../../src/audio/patches.ts';
import { createVoiceKit, playSynth } from '../../src/audio/voices.ts';
import type { AnalysisFile } from './cli.ts';
import { partialLevels } from './match.ts';
import { noteHz } from './notes.ts';

const models = import.meta.glob<{ [name: string]: MeasuredModel }>('../../src/audio/measured-models/*.ts');

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const status = $('status');
const rows = $('rows');
const canvas = $<HTMLCanvasElement>('plot');

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let playing: AudioScheduledSourceNode[] = [];
let analysis: AnalysisFile;
let model: MeasuredModel = DEFAULT_PIANO;
/** The bank patch that plays `model` (grand-piano when none does), and its octave shift. */
let patchId = 'grand-piano';
/** Semitones the demo chords move by to sit in the model's measured range. */
let chordShift = 0;
const takes = new Map<string, Float32Array>();

function say(text: string, error = false): void {
  status.textContent = text;
  status.classList.toggle('error', error);
}

function audio(): { ctx: AudioContext; master: GainNode } {
  if (!ctx) {
    ctx = new AudioContext({ sampleRate: analysis.sampleRate });
    master = ctx.createGain();
    master.gain.value = 0.8;
    master.connect(ctx.destination);
  }
  void ctx.resume();
  return { ctx, master: master! };
}

function stop(): void {
  for (const node of playing) {
    try { node.stop(); } catch { /* already stopped */ }
  }
  playing = [];
}

function rms(samples: Float32Array, seconds: number, rate: number): number {
  const n = Math.min(samples.length, Math.round(seconds * rate));
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, n));
}

function play(samples: Float32Array, at: number, gain = 1): void {
  const { ctx, master } = audio();
  const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
  buffer.copyToChannel(Float32Array.from(samples, (v) => v * gain), 0);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(master);
  source.start(at);
  playing.push(source);
}

function length(): number {
  return Number(($<HTMLSelectElement>('length')).value);
}

function segment(layer: AnalysisFile['layers'][number], note: AnalysisFile['layers'][number]['notes'][number]): Float32Array {
  const take = takes.get(layer.file)!;
  const end = Math.min(note.end, note.start + Math.round(length() * analysis.sampleRate));
  return take.subarray(note.start, end);
}

/** A model's note, scaled to the recording's loudness over its first half second. */
function rebuild(which: MeasuredModel, midi: number, velocity: number, match: Float32Array): Float32Array {
  const rate = analysis.sampleRate;
  const notes = measuredSamples(rate, midi, velocity, which, length());
  const scale = rms(match, 0.5, rate) / Math.max(1e-9, rms(notes, 0.5, rate));
  return Float32Array.from(notes, (v) => v * scale);
}

/**
 * The note through the bank patch that plays this model: the shipped sound, with its envelope and
 * level. `midi` is the model's (recorded) pitch; the patch's octave shift is undone, so it sounds
 * the same note as the recording.
 */
function patchNote(midi: number, velocity: number, at: number, seconds: number): void {
  const { ctx, master } = audio();
  const patch = INSTRUMENTS[patchId] as SynthPatch;
  midi -= 12 * (patch.measured?.octave ?? 0);
  const gain = ctx.createGain();
  gain.gain.value = 0.5;
  gain.connect(master);
  const voice = playSynth(createVoiceKit(ctx), patch, midi, at, seconds, (velocity / 127) * patch.gain, gain, [], velocity);
  playing.push({ stop: (when?: number) => voice.stop(when ?? ctx.currentTime) } as unknown as AudioScheduledSourceNode);
}

/** Plots each partial's level at two moments; `ratios` places a bar's or bell's measured modes. */
function draw(original: Float32Array, rebuilt: Float32Array, midi: number, cents: number, inharmonicity: number, ratios?: number[]): void {
  const rate = analysis.sampleRate;
  const f0 = noteHz(midi) * 2 ** (cents / 1200);
  const times = [0.1, 1.5];
  const a = partialLevels(original, rate, f0, inharmonicity, times, 24, ratios);
  const b = partialLevels(rebuilt, rate, f0, inharmonicity, times, 24, ratios);
  const g = canvas.getContext('2d')!;
  const { width, height } = canvas;
  g.clearRect(0, 0, width, height);
  const top = Math.max(...(a[0] ?? [0]));
  const y = (db: number): number => 10 + ((top - db) / 70) * (height - 20);
  const count = Math.max(a[0]?.length ?? 0, 1);
  const x = (n: number): number => 40 + (n / Math.max(1, count - 1)) * (width - 60);
  g.strokeStyle = '#2a2233';
  g.fillStyle = '#6b5f78';
  g.font = '18px monospace';
  for (let db = 0; db <= 70; db += 10) {
    g.beginPath(); g.moveTo(40, y(top - db)); g.lineTo(width - 20, y(top - db)); g.stroke();
    g.fillText(`-${db}`, 0, y(top - db) + 6);
  }
  const line = (rowsOf: number[][], colour: string, offset: number): void => {
    rowsOf.forEach((row, r) => {
      g.strokeStyle = colour;
      g.globalAlpha = r === 0 ? 1 : 0.45;
      g.lineWidth = 3;
      g.beginPath();
      row.forEach((db, n) => (n === 0 ? g.moveTo(x(n), y(db + offset)) : g.lineTo(x(n), y(db + offset))));
      g.stroke();
    });
    g.globalAlpha = 1;
  };
  const offset = (a[0] && b[0]) ? Math.max(...a[0]) - Math.max(...b[0]) : 0;
  line(a, '#f0c98a', 0);
  line(b, '#8fd3ff', offset);
}

function render(): void {
  rows.textContent = '';
  for (const layer of analysis.layers) {
    for (const note of layer.notes) {
      const tr = document.createElement('tr');
      const cls = note.match <= 3 ? 'good' : note.match <= 6 ? 'ok' : 'bad';
      tr.innerHTML = `<td>${note.note}</td><td>${layer.name}</td><td class="match ${cls}">${note.match.toFixed(1)} dB</td>`
        + `<td>${note.cents.toFixed(1)}</td><td>${note.partials}</td><td>${note.decay.toFixed(1)} s</td><td></td><td class="warn">${note.leftOut ? 'left out of the model (neighbours interpolated). ' : ''}${note.warnings.join(' ')}</td>`;
      const cell = tr.children[6];
      const anchor = model.anchors.find((x) => x.midi === note.midi && x.velocity === layer.velocity);
      const button = (label: string, action: () => void): void => {
        const b = document.createElement('button');
        b.textContent = label;
        b.addEventListener('click', (event) => { event.stopPropagation(); stop(); action(); });
        cell.append(b, ' ');
      };
      const original = (): Float32Array => segment(layer, note);
      button('Recording', () => play(original(), audio().ctx.currentTime + 0.05));
      button('Rebuilt', () => play(rebuild(model, note.midi, layer.velocity, original()), audio().ctx.currentTime + 0.05));
      button('A/B', () => {
        const rec = original();
        const t = audio().ctx.currentTime + 0.05;
        play(rec, t);
        play(rebuild(model, note.midi, layer.velocity, rec), t + rec.length / analysis.sampleRate + Number(($<HTMLSelectElement>('gap')).value));
      });
      button('Hand', () => play(rebuild(DEFAULT_PIANO, note.midi, layer.velocity, original()), audio().ctx.currentTime + 0.05));
      button('Patch', () => patchNote(note.midi, layer.velocity, audio().ctx.currentTime + 0.05, length()));
      tr.addEventListener('click', () => {
        rows.querySelectorAll('tr.selected').forEach((r) => r.classList.remove('selected'));
        tr.classList.add('selected');
        const rec = original();
        draw(rec, rebuild(model, note.midi, layer.velocity, rec), note.midi, note.cents, anchor?.inharmonicity ?? note.inharmonicity, anchor?.ratios);
      });
      rows.append(tr);
    }
  }
}

/** A short progression in the middle of the keyboard: C, Am, F, G, C (moved by `chordShift`). */
const CHORDS = [[48, 60, 64, 67], [45, 57, 60, 64], [41, 57, 60, 65], [43, 59, 62, 67], [36, 55, 60, 64, 72]];

function chords(kind: 'rebuilt' | 'hand' | 'patch'): void {
  stop();
  const { ctx } = audio();
  const start = ctx.currentTime + 0.1;
  const rate = ctx.sampleRate;
  CHORDS.forEach((chord, i) => {
    const at = start + i * 1.4;
    const seconds = i === CHORDS.length - 1 ? 4 : 1.4;
    chord.forEach((written, j) => {
      const midi = written + chordShift;
      const velocity = 70 + ((i * 7 + j * 11) % 25);
      if (kind === 'patch') {
        patchNote(midi, velocity, at + j * 0.012, seconds);
        return;
      }
      const notes = measuredSamples(rate, midi, velocity, kind === 'hand' ? DEFAULT_PIANO : model, seconds + 0.3);
      // Let go after `seconds`: a 0.25 s damper fade, as the patch's release does.
      const fadeFrom = Math.round(seconds * rate);
      const faded = Float32Array.from(notes, (v, k) => (k < fadeFrom ? v : v * Math.exp(-(k - fadeFrom) / (0.06 * rate))));
      play(faded, at + j * 0.012, 0.12 * (velocity / 100));
    });
  });
}

/**
 * Whole octaves that move the demo chords' middle to the middle of the model's measured notes, so
 * a bass or glockenspiel model plays them where it has anchors.
 */
function shiftIntoRange(which: MeasuredModel): number {
  const midis = which.anchors.map((a) => a.midi);
  const all = CHORDS.flat();
  const middle = (Math.min(...midis) + Math.max(...midis)) / 2 - (Math.min(...all) + Math.max(...all)) / 2;
  return 12 * Math.round(middle / 12);
}

async function main(): Promise<void> {
  analysis = await (await fetch('/__measure/analysis')).json();
  const load = models[`../../src/audio/measured-models/${analysis.model}.ts`];
  if (load) {
    const module = await load();
    model = Object.values(module)[0] as MeasuredModel;
  } else {
    say(`no model file for ${analysis.model}; using the hand-set model`, true);
  }
  for (const layer of analysis.layers) {
    const bytes = await (await fetch(`/__measure/take/${layer.file}`)).arrayBuffer();
    // Decode at the takes' own rate, so split points (in samples) line up.
    const decoder = new OfflineAudioContext(1, 1, analysis.sampleRate);
    const buffer = await decoder.decodeAudioData(bytes);
    takes.set(layer.file, buffer.getChannelData(0));
  }
  render();
  patchId = Object.keys(INSTRUMENTS).find((id) => (INSTRUMENTS[id] as SynthPatch).measured?.model === model) ?? 'grand-piano';
  chordShift = shiftIntoRange(model);
  $('chord-patch').textContent = `Chords: ${patchId} patch`;
  for (const [id, kind] of [['chord-rec', 'rebuilt'], ['chord-hand', 'hand'], ['chord-patch', 'patch']] as const) {
    const b = $<HTMLButtonElement>(id);
    b.disabled = false;
    b.addEventListener('click', () => chords(kind));
  }
  $('stop').addEventListener('click', stop);
  say(`model ${model.name}: ${model.source}`);
}

main().catch((error: unknown) => say(error instanceof Error ? error.message : String(error), true));
