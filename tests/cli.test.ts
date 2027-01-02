import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkSong, runCheck } from '../tools/cli/check';
import type { MeasuredSong } from '../tools/check/levels';
import { songLoad } from '../tools/check/stats';
import { parseSong } from '../src/music/song';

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
      '  cue: intro 4 s · loop 8 s · ending 4 s · 1 layer · about 6.4 MB of memory once baked',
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

describe('toneweft check on one song', () => {
  /** Stands in for the browser: every part plays at -30, or at the level given for it. */
  const measure = (at: Record<string, number> = {}) => async (text: string): Promise<MeasuredSong[]> => {
    const parsed = parseSong(text);
    if (!parsed.ok) throw new Error('measured a song that does not parse');
    const { tracks, bars, meta } = parsed.song;
    return [{
      style: meta.style, home: meta.style, tracks,
      sections: [{ from: 1, to: bars.length, start: 0 }],
      mix: [-30, -30],
      whole: -30,
      levels: tracks.map((track) => {
        const level = at[track.id] ?? -30;
        return [{ loud: level, play: level, peak: level + 12, low: null, plays: track.notes.length > 0 }];
      }),
    }];
  };
  const song = (lead: string) => {
    const file = join(tempDir(), 'one.song');
    writeFileSync(file, ['title: One', 'composer: SZ', 'year: 2026', 'source: original', 'category: originals', 'style: studio',
      'key: C major', 'tempo: 120', 'time: 4/4', '# chords: C C', 'track tune role=lead vol=0.4', lead,
      'track pad role=pad', '| [C3 E3 G3]/1 | % |', 'track strings role=chords layer=boss', '| [C4 E4 G4]/1 | % |'].join('\n'));
    return file;
  };

  it('prints the energy and level tables, and says when there is nothing to fix', async () => {
    const result = await checkSong(song('| E4/1 | G4/1 |'), { measure: measure({ strings: -27 }) });
    expect(result.code).toBe(0);
    expect(result.output).toMatch(/bars\s+base\s+\+boss\n1-2\s+2 at -27\s+3 at -24/);
    expect(result.output).toMatch(/bars\s+tune\s+pad\s+strings\n1-2\s+-30\s+-30\s+-27/);
    expect(result.output).toContain('Nothing to fix');
  });

  it('lists a clash and a buried lead together, each with its edit', async () => {
    const result = await checkSong(song('| F4/1 | G4/1 |'), { measure: measure({ tune: -48 }) });
    expect(result.code).toBe(0);
    expect(result.output).toContain('To fix (2)');
    expect(result.output).toContain('bar 1: tune F4 is a semitone above pad E3\n     Move it to E4 or G4.');
    expect(result.output).toContain('the lead, tune, is buried');
  });

  it('names a parse error without rendering', async () => {
    const result = await checkSong(song('| E4/2 | G4/1 |'), { measure: () => { throw new Error('rendered'); } });
    expect(result.code).toBe(1);
    expect(result.output).toContain('PARSE ERROR');
  });

  it('adds every part\'s density and load with detail', async () => {
    const result = await checkSong(join(root, 'examples/demo.song'), { measure: measure(), detail: true });
    expect(result.output).toMatch(/Parts \(load: mean [\d.]+, peak \d+ oscillators; \d+ of \d+ on measured instruments\)/);
    expect(result.output).toMatch(/lead moves: steps \d+%, leaps \d+%, wider \d+%, repeats \d+%/);
  });
});

describe('songLoad', () => {
  it('counts every measured part', () => {
    const load = (tracks: number) => {
      const parsed = parseSong(loadSong(tracks));
      if (!parsed.ok) throw new Error(parsed.errors.join());
      return songLoad(parsed.song);
    };
    const [one, five] = [load(1), load(5)];
    expect([one.measuredTracks, five.measuredTracks]).toEqual([1, 5]);
    expect(one.peak).toBeGreaterThan(0);
    expect(five.peak).toBe(one.peak * 5);
    expect(five.mean).toBeCloseTo(one.mean * 5, 5);
  });
});

function loadSong(tracks: number): string {
  const header = [
    'title: Load test',
    'composer: SZ',
    'year: 2026',
    'source: original',
    'category: originals',
    'style: studio',
    'key: C major',
    'tempo: 120',
    'time: 4/4',
  ].join('\n');
  const body = Array.from(
    { length: tracks },
    (_, i) => `track g${i + 1} role=chords inst=clean-guitar\n| [C4 E4 G4]/1 |`,
  ).join('\n\n');
  return `${header}\n\n${body}\n`;
}
