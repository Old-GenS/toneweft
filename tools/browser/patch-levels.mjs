// Patch levels: how loud every bank instrument plays at vol 1, so a composer or host app can set
// track volumes from a table instead of finding out by rendering. Ported from Drumline Radio's
// tools/browser/patch-levels.mjs (MIT, same author); the headers use Toneweft's song format.
//
// It writes songs with one track per bank instrument; each track plays its family's audition phrase
// (tools/browser/patch-phrases.mjs, the same phrase the instrument page plays) twice in its own
// six-bar slot and rests otherwise. The balance check renders them through the real engine, and its
// playing loudness (BS.1770 gated, so the rests don't count) is the number in the table. The balance
// check taps each track before the style's effects and master chain, so the number is the same in
// every style; it is measured once, in Studio unless a style is named.
// Two patches' numbers differ by the dB a track's vol must make up: vol = 10^(dLU / 20), so 6 LU
// quieter wants about twice the vol; past vol 1 the velocities or `vol.<style>=` take over.
// --write saves the table to docs/patch-levels.md and the measured table to
// src/audio/patch-levels.ts; run it again when a patch's gain or the audition phrases change.
//   npm run patch-levels
//   npm run patch-levels -- --write
//   npm run patch-levels -- ambient
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
import { PHRASES } from './patch-phrases.mjs';

const args = process.argv.slice(2);
const write = args.includes('--write');
const style = args.find((arg) => !arg.startsWith('--')) ?? 'studio';
const root = resolve(import.meta.dirname, '../..');

// The instrument bank and styles are TypeScript, so a Vite server loads them the way the app does.
const server = await createServer({ root, configFile: false, logLevel: 'error', server: { middlewareMode: true } });
let list;
try {
  const I = await server.ssrLoadModule('/src/audio/instruments.ts');
  const S = await server.ssrLoadModule('/src/audio/styles.ts');
  const R = await server.ssrLoadModule('/src/music/roles.ts');
  if (!R.STYLES.includes(style)) throw new Error(`unknown style ${style}`);
  // Every patch, not only the ones the style lists: any song can use `inst=bank:<id>`.
  list = [];
  for (const [family, patches] of Object.entries(I.FAMILIES)) {
    const phrase = PHRASES[family];
    if (!phrase) throw new Error(`no audition phrase for family '${family}'`);
    for (const [id, patch] of Object.entries(patches)) {
      const uses = R.STYLES.filter((one) => {
        const def = S.STYLE_DEFS[one];
        return Object.values(def.patches).some((candidate) => candidate === patch)
          || Object.prototype.hasOwnProperty.call(def.bankSwaps, id);
      });
      list.push({ id, name: patch.name, family, source: patch.source, role: phrase.role, bars: phrase.bars, uses });
    }
  }
} finally {
  await server.close();
}

const SLOT = 6; // four bars of phrase, two for the release to die away
// Patches per render: inside the balance deadline, and at most 14 + 2 + 14 low-band channels, under
// the 32 an OfflineAudioContext allows even when every patch in a chunk is a bass or kit.
const CHUNK = 14;
const dir = mkdtempSync(join(tmpdir(), 'patch-levels-'));
const levels = new Map(); // id -> LU
try {
  for (let from = 0; from < list.length; from += CHUNK) {
    const patches = list.slice(from, from + CHUNK);
    const total = patches.length * SLOT;
    const tracks = patches.map((patch, k) => {
      const before = Array(k * SLOT).fill('| R |');
      const after = Array(total - k * SLOT - 4).fill('| R |');
      return [
        `track ${patch.id} role=${patch.role} inst=bank:${patch.id}`,
        ...before,
        ...patch.bars.split('\n'),
        ...patch.bars.split('\n'),
        ...after,
        '',
      ].join('\n');
    });
    const text = [
      `title: Patch levels ${style}`,
      'composer: Toneweft',
      'year: 2026',
      'source: original',
      'category: originals',
      `style: ${style}`,
      'key: C major',
      'tempo: 100',
      'time: 4/4',
      '',
      ...tracks,
    ].join('\n');
    const file = join(dir, `${style}-${from}.song`);
    writeFileSync(file, text);
    process.stderr.write(`rendering in ${style}, patches ${from + 1}-${from + patches.length} of ${list.length}...\n`);
    // One section covering the whole song: each track's playing loudness over all its notes.
    const result = spawnSync('node', [join(root, 'tools/browser/balance.mjs'), file, style, String(total)],
      { cwd: root, encoding: 'utf8' });
    const out = result.stdout ?? '';
    const row = out.split('\n').find((line) => /^\s*1-\d+\s/.test(line));
    if (!row) {
      console.error(`balance failed for ${style}:\n${out}${result.stderr ?? ''}`);
      process.exitCode = 1;
      continue;
    }
    // The row is `1-N  0:00  -29/-15  -31/-6 ...` in track order; a bass or drums cell adds its
    // low band in brackets, which is skipped.
    const cells = row.replace(/\(-?\d+\)/g, '').trim().split(/\s+/).slice(2);
    patches.forEach((patch, i) => {
      const lu = Number(cells[i]?.split('/')[0]);
      if (Number.isFinite(lu)) levels.set(patch.id, lu);
    });
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const missing = list.filter((patch) => !levels.has(patch.id)).map((patch) => patch.id);
// Loudest first within each family, with the styles that list the patch by a local name.
const families = [...new Set(list.map((patch) => patch.family))];
const rows = families.flatMap((family) => list
  .filter((patch) => patch.family === family && levels.has(patch.id))
  .sort((a, b) => levels.get(b.id) - levels.get(a.id))
  .map((patch) => `| ${patch.id} | ${patch.family} | ${patch.source} | ${levels.get(patch.id)} | ${patch.uses.join(', ') || '—'} |`));
const table = [
  '| patch | family | source | LU at vol 1 | styles that list it |',
  '|---|---|---|---:|---|',
  ...rows,
].join('\n');

if (write) {
  const doc = [
    '# Patch levels',
    '',
    'Generated by `npm run patch-levels -- --write` (tools/browser/patch-levels.mjs); do not edit by',
    'hand, run it again when a patch\'s gain or the audition phrases change.',
    '',
    'Playing loudness (LU, gated like `npm run balance`) of every bank patch playing its family\'s',
    'audition phrase from the instrument page (velocities 70-100) at `vol=1`, measured in',
    `${style}. The balance check measures each track before the style's effects, so the number`,
    'holds in every style, and any song can use any patch with `inst=bank:<id>`, not only the',
    'ones its style lists. Use it to set a track\'s `vol`',
    'before the first render: two patches that differ by d LU need vol in the ratio 10^(d/20), so',
    'a patch 6 LU quieter than its neighbour wants about twice the vol. When that passes 1, raise',
    'the velocities or use `vol.<style>=` (up to 4). Sustained patches (pads, held bass) read',
    'louder here than a plucked or struck patch at the same peak, as they do in a mix. The same',
    'numbers are exported from the library as `PATCH_LOUDNESS`, and `volumeForLoudness()` turns',
    'one into the `vol` for a target loudness.',
    '',
    'The `source` column says how a patch makes sound: `measured` instruments are the heavy path',
    '(additive partials rebuilt live, up to 24 per note, or 36 with unison strings), while `synth`',
    'and `drums` patches use 1-5 native oscillators or noise sources. Use `isMeasured(patch)` and',
    '`patchLoad(patch, midi, velocity)` from the library, or `npx toneweft report <song>` for a',
    'song\'s mean/peak load and measured-track count.',
    '',
    table,
    '',
  ].join('\n');
  writeFileSync(join(root, 'docs/patch-levels.md'), doc);

  const data = [
    '// Patch loudness at vol 1, measured through the balance check in Studio by',
    '// tools/browser/patch-levels.mjs. Generated by `npm run patch-levels -- --write`; do not edit by',
    '// hand. Run it again when a patch\'s gain or the audition phrases change.',
    `//`,
    `// Measured in ${style}: playing loudness (BS.1770 gated, LU) of each bank patch at vol 1, before`,
    '// the style\'s effects. Ported from Drumline Radio (MIT, same author).',
    'export const PATCH_LOUDNESS: Readonly<Record<string, number>> = {',
    ...list.filter((patch) => levels.has(patch.id)).map((patch) => `  '${patch.id}': ${levels.get(patch.id).toFixed(1)},`),
    '};',
    '',
  ].join('\n');
  writeFileSync(join(root, 'src/audio/patch-levels.ts'), data);
  console.log('wrote docs/patch-levels.md and src/audio/patch-levels.ts');
} else {
  console.log(table);
}

if (missing.length > 0) {
  console.error(`could not measure: ${missing.join(', ')}`);
  process.exitCode = 1;
}
