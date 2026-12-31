// Downloads free multisamples hosted on GitHub (one note per file) and joins them into takes, one
// per dynamic: each note trimmed to its strike and NOTE_SECONDS long, low to high.
//
//   node tools/measure/fetch-github.mjs <instrument> <out-dir>
//
// Instruments and sources (all CC0; see docs/measured-instruments.md "Credits"):
//   steel-guitar    Martin HD28 by Jeff Learman, Discord SFZ GM Bank (one dynamic)
//   electric-piano  jRhodes GM subset by Jeff Learman, Discord SFZ GM Bank (one dynamic)
//   clean-electric  Karoryfer Emilyguitar, Epiphone recorded direct (p, mf, f)
//   electric-bass   Karoryfer Growlybass, Squier Jazz Bass recorded direct (p, f, ff)
//   muted-guitar    Karoryfer Black And Green Guitars, short stopped notes on a Gretsch (one dynamic)
//   celesta         stamperadam's celeste via Sonatina Symphonic Orchestra (soft, hard)
//
// Needs ffmpeg. Writes <out-dir>/<take>.wav (mono, 48 kHz, 24-bit) and takes.json listing the notes
// each take holds, and deletes the downloads. Nothing here ships in the package.

import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { download, inWorkDir, joinTake, toNoteWav, writeTakes } from './fetch.ts';
import { noteName, parseNote } from './notes.ts';

const NOTE_SECONDS = 7;
const DISCORD = 'sfzinstruments/Discord-SFZ-GM-Bank';
/** The MIDI note in a Discord GM file name, like MartinGM2_040__E2_1.wav or A_029__F1_3.wav. */
const DISCORD_MIDI = (file) => Number(/_(\d{3})_/.exec(file)?.[1]);
/** A lower-case note name with b or #, like "db2" or "g#4", as a MIDI note. */
const lowerNote = (name) => parseNote(name[0].toUpperCase() + name.slice(1));

// Each source: the repository, the folder, and for each file either null (skip) or
// { take, midi }. `octave` moves the file's labelled note to the pitch it really sounds at;
// `seconds` keeps less of each note than NOTE_SECONDS.
const SOURCES = {
  'steel-guitar': {
    repo: DISCORD,
    dir: 'Discord GM/Melodic/026-Acoustic Guitar (steel)/',
    note: (file) => (file.endsWith('.wav') ? { take: 'medium', midi: DISCORD_MIDI(file) } : null),
  },
  'electric-piano': {
    repo: DISCORD,
    dir: 'Discord GM/Melodic/005-Electric Piano 1/',
    note: (file) => (file.endsWith('.wav') ? { take: 'medium', midi: DISCORD_MIDI(file) } : null),
  },
  'clean-electric': {
    repo: 'sfzinstruments/karoryfer.emilyguitar',
    dir: 'notes/',
    note: (file) => {
      const m = /^([a-g]b?\d)_(p|mf|f)_rr1\.wav$/.exec(file);
      return m ? { take: { p: 'soft', mf: 'medium', f: 'hard' }[m[2]], midi: lowerNote(m[1]) } : null;
    },
  },
  'electric-bass': {
    repo: 'sfzinstruments/karoryfer.growlybass',
    dir: 'sustain/',
    // Named like written bass parts, an octave above the sound: e2 is the open low E string, E1.
    octave: -1,
    note: (file) => {
      const m = /^([a-g]b?\d)_(p|f|ff)_rr1\.wav$/.exec(file);
      return m ? { take: { p: 'soft', f: 'medium', ff: 'hard' }[m[2]], midi: lowerNote(m[1]) } : null;
    },
  },
  'muted-guitar': {
    repo: 'sfzinstruments/karoryfer.black-and-green-guitars',
    dir: 'Samples/green/stac/',
    // Named like written guitar parts, an octave above the sound: e3 is the open low E string, E2.
    octave: -1,
    // The string is stopped after about 0.15 s, so the files are under 1.1 s long.
    seconds: 1.5,
    note: (file) => {
      const m = /^staccato_([a-g]b?\d)_rr1\.wav$/.exec(file);
      return m ? { take: 'medium', midi: lowerNote(m[1]) } : null;
    },
  },
  celesta: {
    repo: 'peastman/sso',
    dir: 'Sonatina Symphonic Orchestra/Samples/Celeste/',
    note: (file) => {
      const m = /^celeste-([a-g]#?\d)-(soft|hard)\.flac$/.exec(file);
      return m ? { take: m[2], midi: lowerNote(m[1]) } : null;
    },
  },
};

const [instrument, outArg] = process.argv.slice(2);
const spec = SOURCES[instrument];
if (!spec || !outArg) {
  console.error(`usage: node tools/measure/fetch-github.mjs <${Object.keys(SOURCES).join('|')}> <out-dir>`);
  process.exit(1);
}

const tree = await (await fetch(`https://api.github.com/repos/${spec.repo}/git/trees/HEAD?recursive=1`, { headers: { 'user-agent': 'toneweft-measure' } })).json();
if (!Array.isArray(tree.tree)) throw new Error(`could not list ${spec.repo}: ${tree.message ?? 'no tree'}`);
const files = tree.tree
  .filter((entry) => entry.type === 'blob' && entry.path.startsWith(spec.dir) && !entry.path.slice(spec.dir.length).includes('/'))
  .map((entry) => ({ path: entry.path, ...spec.note(entry.path.slice(spec.dir.length)) }))
  .filter((f) => f.take && Number.isFinite(f.midi))
  .map((f) => ({ ...f, midi: f.midi + 12 * (spec.octave ?? 0) }));
if (files.length === 0) throw new Error(`no notes found in ${spec.repo}/${spec.dir}`);

inWorkDir(outArg, (work, out) => {
  const played = {};
  for (const take of [...new Set(files.map((f) => f.take))]) {
    played[take] = [];
    const parts = [];
    for (const f of files.filter((x) => x.take === take).sort((a, b) => a.midi - b.midi)) {
      const ext = f.path.slice(f.path.lastIndexOf('.'));
      const source = join(work, `${take}-${f.midi}-src${ext}`);
      const url = `https://raw.githubusercontent.com/${spec.repo}/HEAD/${f.path.split('/').map(encodeURIComponent).join('/')}`;
      if (!download(url, source)) continue;
      const wav = join(work, `${take}-${f.midi}.wav`);
      toNoteWav(source, wav, spec.seconds ?? NOTE_SECONDS);
      rmSync(source);
      parts.push(wav);
      played[take].push(noteName(f.midi));
      process.stdout.write('.');
    }
    joinTake(parts, join(out, `${take}.wav`), work);
    console.log(` ${take}.wav (${played[take].length} notes)`);
  }
  writeTakes(out, played);
});
