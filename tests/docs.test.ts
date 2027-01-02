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
    const missing = ['check', 'render', 'bake', 'sfx', 'audition', 'song-levels', 'patch-levels', 'levels', 'timbre', 'compose', 'midi', 'groove', 'scripts', 'copies']
      .filter((command) => !readme.includes(`npx toneweft ${command}`));
    expect(missing).toEqual([]);
  });

  it('ships an agent skill that matches the CLI and song format', () => {
    const skill = read('skills/toneweft/SKILL.md');
    expect(skill).toMatch(/^---\nname: toneweft\ndescription: .+\n---\n/);
    const missing = ['check', 'render', 'bake', 'sfx', 'audition', 'song-levels']
      .filter((command) => !skill.includes(`npx toneweft ${command}`));
    expect(missing).toEqual([]);
    const example = skill.match(/```text\n(title:[\s\S]*?)```/)?.[1] ?? '';
    const parsed = parseSong(example);
    expect(parsed.ok ? [] : parsed.errors).toEqual([]);
    for (const ref of ['references/composing.md', 'references/integration.md', 'references/sfx.md']) {
      expect(skill).toContain(ref);
      expect(read(`skills/toneweft/${ref}`).length).toBeGreaterThan(200);
    }
  });

  it('has one page for games that names every GameAudio member and option', () => {
    const page = read('docs/games.md');
    expect(page.split('\n').length).toBeLessThan(160);
    const song = parseSong(page.match(/```text\n(title:[\s\S]*?)```/)?.[1] ?? '');
    expect(song.ok ? [] : song.errors).toEqual([]);
    const source = read('src/game/game-audio.ts');
    const options = source.slice(source.indexOf('interface GameAudioOptions'), source.indexOf('const OPTIONS'));
    const names = [
      ...[...options.matchAll(/^  (\w+)\?:/gm)].map((match) => match[1]),
      ...[...source.matchAll(/^  (?:async |get |readonly )?([a-z]\w*)(?:\(|: Record)/gm)].map((match) => match[1]),
    ].filter((name) => name !== 'constructor');
    expect(names.length).toBeGreaterThan(25);
    expect(names.filter((name) => !page.includes(`\`${name}`) && !page.includes(`audio.${name}(`))).toEqual([]);
    expect(JSON.parse(read('package.json')).files).toEqual(expect.arrayContaining(['docs/games.md', 'starter.sfx']));
  });

  it('has no doc that sends anyone to a removed way of playing game audio', () => {
    const removed = /\b(BakedPlayer|loadBakedCue|STARTER_SFX|parseSfx|new Sfx|baked-files\.md|bakeCue)\b/;
    const docs = ['README.md', 'docs/games.md', 'docs/overview.md', 'docs/workflow.md', 'docs/sfx-format.md', 'docs/song-format.md',
      'skills/toneweft/SKILL.md', 'skills/toneweft/references/integration.md', 'skills/toneweft/references/sfx.md', 'bin/toneweft.mjs'];
    expect(docs.filter((path) => removed.test(read(path)))).toEqual([]);
  });

  it('has no doc that names the commands `check <song>` replaced', () => {
    const docs = ['README.md', 'AGENTS.md', 'tools/README.md', 'library/README.md', 'bin/toneweft.mjs', 'docs/overview.md', 'docs/workflow.md',
      'docs/song-format.md', 'docs/patch-levels.md', 'docs/measured-instruments.md', 'docs/benchmarking.md', 'skills/toneweft/SKILL.md',
      'skills/toneweft/references/composing.md', 'skills/toneweft/references/integration.md'];
    const removed = /toneweft (report|balance)\b|npm run (balance|report:song)|BALANCE_[A-Z]+|balance\.mjs/;
    expect(docs.filter((path) => removed.test(read(path)))).toEqual([]);
  });

  it('documents the sfx tools', () => {
    const readme = read('README.md');
    for (const text of ['npx toneweft sfx', 'npm run check:sfx', 'npm run sfx']) expect(readme).toContain(text);
    expect(read('skills/toneweft/SKILL.md')).toContain('npx toneweft sfx');
    const example = read('skills/toneweft/references/sfx.md').match(/```text\n([\s\S]*?)```/)?.[1] ?? '';
    const parsed = parseSfx(example);
    expect(parsed.ok ? [] : parsed.errors).toEqual([]);
  });

  it('documents song-levels and ships its example workflow', () => {
    const packageJson = JSON.parse(read('package.json')) as { files: string[] };
    for (const file of ['docs/song-levels.md', 'docs/song-levels.yml']) {
      expect(packageJson.files).toContain(file);
      expect(read(file).length).toBeGreaterThan(200);
    }
    const workflow = read('docs/song-levels.yml');
    for (const part of ['workflow_dispatch', 'concurrency:', 'matrix:', 'npx toneweft song-levels', '--merge', 'song-levels branch']) {
      expect(workflow).toContain(part);
    }
    expect(workflow).not.toMatch(/^\s*(push|pull_request|schedule):/m);
    expect(read('bin/toneweft.mjs')).toContain('song-levels');
  });
});
