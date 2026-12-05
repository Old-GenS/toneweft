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
  it('checks every song and sfx file in a folder', () => {
    const result = runCheck(join(root, 'examples'));
    expect(result.code).toBe(0);
    expect(result.output).toContain('demo.song');
    expect(result.output).toContain('demo.sfx');
    expect(result.output).toContain('6 sounds');
    expect(result.output).toContain('1 songs, 1 sfx files, 0 parse errors');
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

  it('checks one sfx file', () => {
    const result = runCheck(join(root, 'examples/demo.sfx'));
    expect(result.code).toBe(0);
    expect(result.output).toContain('6 sounds');
    expect(result.output).toContain('0 songs, 1 sfx files, 0 parse errors');
  });

  it('accepts a folder with only a valid sfx file', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'click.sfx'), 'sfx click\n  tone triangle 700 dur=0.06 vol=0.06\n');
    const result = runCheck(dir);
    expect(result.code).toBe(0);
    expect(result.output).toContain('click.sfx');
    expect(result.output).toContain('1 sounds');
    expect(result.output).toContain('0 songs, 1 sfx files, 0 parse errors');
  });

  it('fails on a broken sfx file and names the parse error', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'broken.sfx'), 'sfx hit\n  tone sine 440 vol=0.1\n');
    const result = runCheck(dir);
    expect(result.code).toBe(1);
    expect(result.output).toContain('PARSE ERROR');
    expect(result.output).toContain('0 songs, 1 sfx files, 1 parse errors');
  });
});

describe('toneweft check on cues', () => {
  const cue = (header: string) =>
    [
      'title: Cue',
      'composer: original',
      'year: 2026',
      'source: original',
      'category: originals',
      'style: chiptune',
      'key: C major',
      'tempo: 120',
      'time: 4/4',
      header,
      'track a role=lead',
      '| C4/1 | D4/1 | E4/1 | F4/1 | G4/1 | A4/1 | B4/1 | C5/1 |',
    ].join('\n');

  it('prints the parts and baked size of a song with a loop header', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'cue.song'), cue('loop: 3-6'));
    const result = runCheck(dir);
    expect(result.code).toBe(0);
    expect(result.output).toContain(
      '  cue: intro 4 s · loop 8 s · ending 4 s · 1 layer · about 1.9 MB baked at game quality',
    );
    expect(result.output).not.toContain('warning:');
  });

  it('warns past a limit without failing', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'cue.song'), cue('loop: 1-8'));
    const result = runCheck(dir, { limits: { loopSeconds: 10 } });
    expect(result.code).toBe(0);
    expect(result.output).toContain('  cue: no intro · loop 16 s · no ending');
    expect(result.output).toContain('  warning: loop is 16 s, over 10 s');
  });

  it('prints no cue line for a song without a loop header', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'song.song'), cue(''));
    const result = runCheck(dir);
    expect(result.code).toBe(0);
    expect(result.output).not.toContain('cue:');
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
