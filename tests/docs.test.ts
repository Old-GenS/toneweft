/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSong } from '../src/music/song';
import { parseSfx } from '../src/sfx/parse';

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
    const missing = ['check', 'report', 'balance', 'sfx', 'audition']
      .filter((command) => !readme.includes(`npx toneweft ${command}`));
    expect(missing).toEqual([]);
  });

  it('ships an agent skill that matches the CLI and song format', () => {
    const skill = read('skills/toneweft/SKILL.md');
    expect(skill).toMatch(/^---\nname: toneweft\ndescription: .+\n---\n/);
    const missing = ['check', 'report', 'balance', 'sfx', 'audition']
      .filter((command) => !skill.includes(`npx toneweft ${command}`));
    expect(missing).toEqual([]);
    const example = skill.match(/```text\n([\s\S]*?)```/)?.[1] ?? '';
    const parsed = parseSong(example);
    expect(parsed.ok ? [] : parsed.errors).toEqual([]);
    for (const ref of ['references/composing.md', 'references/integration.md', 'references/sfx.md']) {
      expect(skill).toContain(ref);
      expect(read(`skills/toneweft/${ref}`).length).toBeGreaterThan(200);
    }
  });

  it('documents the Sfx API and the sfx tools', () => {
    const readme = read('README.md');
    expect(readme).toContain('npx toneweft sfx');
    const start = readme.indexOf('## Sound effects');
    expect(start).toBeGreaterThan(-1);
    const end = readme.indexOf('\n## ', start + 1);
    const section = readme.slice(start, end === -1 ? undefined : end);
    for (const word of ['Sfx', 'load', 'play', 'has', 'names', 'dispose', 'disposed']) {
      expect(section).toContain(word);
    }
    for (const script of ['check:sfx', 'sfx']) {
      expect(readme).toContain(`npm run ${script}`);
    }
    expect(read('skills/toneweft/SKILL.md')).toContain('npx toneweft sfx');

    const reference = read('skills/toneweft/references/sfx.md');
    const example = reference.match(/```text\n([\s\S]*?)```/)?.[1] ?? '';
    const parsed = parseSfx(example);
    expect(parsed.ok ? [] : parsed.errors).toEqual([]);
  });
});
