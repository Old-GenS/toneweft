import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
});
