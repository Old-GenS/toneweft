import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STYLE_DEFS } from '../src/audio/styles';
import { STYLES, ffmpegArgs, parseRenderArgs, wavPath } from '../tools/browser/render-options.mjs';

describe('toneweft render options', () => {
  it('defaults to an MP3 named after the song, in its home style, at -14 LUFS', () => {
    expect(parseRenderArgs(['music/theme.song'])).toEqual({
      song: resolve('music/theme.song'), out: resolve('theme.mp3'), format: 'mp3', style: null, target: -14,
    });
  });

  it('reads --out, --style and --target in any order', () => {
    const options = parseRenderArgs(['--style', 'lofi', 'a.song', '--target', '-16', '--out', 'x/b.WAV']);
    expect(options).toMatchObject({ out: resolve('x/b.WAV'), format: 'wav', style: 'lofi', target: -16 });
  });

  it.each([
    [[], 'one .song file'],
    [['a.song', 'b.song'], 'one .song file'],
    [['a.mid'], 'one .song file'],
    [['a.song', '--out'], 'needs a value'],
    [['a.song', '--out', 'a.song'], '.mp3 or .wav'],
    [['a.song', '--style', 'polka'], 'unknown style'],
    [['a.song', '--target', '3'], 'below 0'],
    [['a.song', '--loud'], 'unknown option'],
  ])('refuses %j', (argv, message) => {
    expect(() => parseRenderArgs(argv)).toThrow(message);
  });

  it('knows every style the engine has', () => {
    expect([...STYLES].sort()).toEqual(Object.keys(STYLE_DEFS).sort());
  });

  it('tags the MP3 and falls back to a .wav beside it', () => {
    const args = ffmpegArgs({ title: 'Canon', composer: 'Pachelbel', arranger: null, year: '1680' }, '/tmp/canon.mp3');
    for (const tag of ['title=Canon', 'artist=Pachelbel', 'composer=Pachelbel', 'date=1680']) expect(args).toContain(tag);
    expect(args.at(-1)).toBe('/tmp/canon.mp3');
    expect(wavPath('/tmp/canon.mp3')).toBe(resolve('/tmp/canon.wav'));
  });
});
