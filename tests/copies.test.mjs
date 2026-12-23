import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { findCopies } from '../tools/copies.mjs';

const root = resolve(import.meta.dirname, '..');
let dir;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('finds pasted code, even reindented and without its comments', () => {
  dir = mkdtempSync(join(tmpdir(), 'toneweft-copies-'));
  const meter = readFileSync(join(root, 'tools/browser/gated-loudness.mjs'), 'utf8');
  writeFileSync(join(dir, 'meter.mjs'), meter.split('\n').filter((line) => !line.trim().startsWith('//')).map((line) => `  ${line}`).join('\n'));
  writeFileSync(join(dir, 'own.mjs'), "import { gatedLoudness } from 'toneweft/tools/loudness';\nconsole.log(gatedLoudness([], 0, 0, 1));\n");
  const copies = findCopies([dir]);
  expect(copies).toHaveLength(1);
  expect(copies[0]).toMatchObject({ file: join(dir, 'meter.mjs'), source: 'tools/browser/gated-loudness.mjs' });
});
