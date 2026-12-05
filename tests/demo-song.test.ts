import { describe, expect, it } from 'vitest';
import { parseSong } from '../src/music/song';
import demo from '../examples/demo.song?raw';

describe('the demo song', () => {
  it('parses without errors', () => {
    const result = parseSong(demo);
    if (!result.ok) throw new Error(result.errors.join('; '));
    expect(result.song.meta.title).toBe('Toneweft Demo');
    expect(result.song.tracks).toHaveLength(5);
    expect(result.song.tracks[4].layer).toBe('boss');
    expect(result.song.meta.loop).toEqual({ fromBar: 1, toBar: 8 });
  });
});
