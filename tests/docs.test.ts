/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

describe('docs coverage', () => {
  it('lists every package.json script in the README or tools README', () => {
    const packageJson = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
    const docs = `${read('README.md')}\n${read('tools/README.md')}`;
    const missing = Object.keys(packageJson.scripts).filter((key) => {
      const forms = key === 'test' ? [`npm run ${key}`, `npm ${key}`] : [`npm run ${key}`];
      return !forms.some((form) => docs.includes(form));
    });
    expect(missing).toEqual([]);
  });

  it('lists every public Engine member in the README', () => {
    const source = read('src/audio/engine.ts');
    const readme = read('README.md');
    const members = [...source.matchAll(/^  (?:get )?([a-z]\w*)\(/gm)]
      .map((match) => match[1])
      .filter((name) => name !== 'constructor' && name !== 'bookOffline');
    expect(members.length).toBeGreaterThan(10);
    const missing = members.filter((name) => !readme.includes(name));
    expect(missing).toEqual([]);
  });

  it('documents every track option the parser accepts', () => {
    const format = read('docs/song-format.md');
    const options = ['role', 'inst', 'vol', 'vol@', 'vol.', 'inst.', 'pan', 'layer'];
    const missing = options.filter((option) => !format.includes(option));
    expect(missing).toEqual([]);
  });

  it('has a composing workflow that mentions the audition page', () => {
    const workflow = read('docs/workflow.md');
    expect(workflow).toContain('npm run audition');
  });

  it('documents every CLI command in the README', () => {
    const readme = read('README.md');
    const missing = ['check', 'report', 'balance', 'audition']
      .filter((command) => !readme.includes(`npx toneweft ${command}`));
    expect(missing).toEqual([]);
  });
});
