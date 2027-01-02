import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as compose from '../tools/compose/index.mjs';
import { parseSong } from '../src/music/song';

const root = resolve(import.meta.dirname, '..');

describe('toneweft/compose', () => {
  it('runs the script in the composing guide, and its song parses', () => {
    const guide = readFileSync(resolve(root, 'skills/toneweft/references/composing.md'), 'utf8');
    const script = guide.match(/```js\n([\s\S]*?)```/)[1];
    const names = script.match(/import \{([^}]*)\} from 'toneweft\/compose'/)[1].split(',').map((name) => name.trim());
    expect(names.filter((name) => !(name in compose))).toEqual([]);
    let text = '';
    const scope = { ...compose, saveSong: (_out, _file, song) => { text = song; } };
    new Function(...names, script.replace(/^import .*\n/m, ''))(...names.map((name) => scope[name]));
    const parsed = parseSong(text);
    expect(parsed.ok ? [] : parsed.errors).toEqual([]);
    expect(parsed.song.bars).toHaveLength(8);
  });

  it('gives games and music apps the same tools, and never ships them to a player', () => {
    const { exports, files } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
    expect(exports['./compose']).toBe('./tools/compose/index.mjs');
    expect(files).toContain('tools/compose');
    for (const name of ['voiceLeader', 'closestVoicing', 'drumGrid', 'formHeader', 'sectionBuilder', 'arrange', 'arrangeForm']) expect(compose[name]).toBeTypeOf('function');
  });

  it('reads a MIDI file as bars, and its groove', () => {
    const dir = mkdtempSync(join(tmpdir(), 'toneweft-midi-'));
    try {
      // Two bars of 4/4: a kick on every beat, 480 ticks a quarter.
      const events = Array.from({ length: 8 }, () => [0, 0x99, 36, 100, 0x83, 0x60, 0x89, 36, 0]).flat();
      const track = [...events, 0, 0xff, 0x2f, 0];
      const file = join(dir, 'beat.mid');
      writeFileSync(file, Buffer.from([...Buffer.from('MThd'), 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0, ...Buffer.from('MTrk'), 0, 0, 0, track.length, ...track]));
      const { tracks } = compose.readMidi(file);
      const [voice] = compose.splitVoices(compose.quantise(tracks[0].notes, 120).events);
      expect(compose.writeBars(voice, { bar: 3840, count: 2 })).toEqual(Array(2).fill('C2/4 C2/4 C2/4 C2/4'));
      const groove = spawnSync(process.execPath, [resolve(root, 'bin/toneweft.mjs'), 'groove', file], { encoding: 'utf8' });
      expect(groove.stdout).toContain('kick    0.00, 1.00, 2.00, 3.00');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
