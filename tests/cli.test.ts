import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCheck } from '../tools/cli/check';
import { runReport } from '../tools/cli/report';

const root = resolve(import.meta.dirname, '..');
const tempDirs: string[] = [];
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'toneweft-cli-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('toneweft check', () => {
  it('checks every song in a folder', () => {
    const result = runCheck(join(root, 'examples'));
    expect(result.code).toBe(0);
    expect(result.output).toContain('demo.song');
    expect(result.output).toContain('1 songs, 0 parse errors');
  });

  it('checks one song file', () => {
    const result = runCheck(join(root, 'examples/demo.song'));
    expect(result.code).toBe(0);
    expect(result.output).toContain('demo.song');
    expect(result.output).toContain('1 songs, 0 parse errors');
  });

  it('fails when a folder has no songs', () => {
    const result = runCheck(tempDir());
    expect(result.code).toBe(1);
    expect(result.output).toContain('0 songs, 0 parse errors');
  });

  it('fails on a broken song and names the parse error', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'broken.song'), 'track a role=kazoo\n| C4/1 |\n');
    const result = runCheck(dir);
    expect(result.code).toBe(1);
    expect(result.output).toContain('PARSE ERROR');
    expect(result.output).toContain('1 songs, 1 parse errors');
  });
});

describe('toneweft report', () => {
  it('reports every track id in the demo song', () => {
    const file = join(root, 'examples/demo.song');
    const result = runReport(file);
    expect(result.code).toBe(0);
    const ids = [...readFileSync(file, 'utf8').matchAll(/^track\s+(\S+)/gm)].map((match) => match[1]);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) expect(result.output).toContain(id);
  });
});
