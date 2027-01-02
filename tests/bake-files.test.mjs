import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isCurrent, parseBakeArgs, songFiles, songId, sourceHash, stemArgs, stemFile } from '../tools/browser/bake-options.mjs';

const manifest = (change = {}) => ({
  format: 'toneweft-cue', version: 1, song: 'x', preroll: 0.05, level: 1, layers: ['base', 'boss'],
  intro: null,
  loop: { seconds: 8, files: { base: 'my cue.loop.base.mp3', boss: 'my cue.loop.boss.mp3' } },
  source: 'abc', ...change,
});

describe('toneweft bake options', () => {
  it('has a light mode for games and a full one for the best sound, each with its own limits', () => {
    const pick = ({ bitrate, maxMb, maxSources }) => ({ bitrate, maxMb, maxSources });
    expect(pick(parseBakeArgs(['music']))).toEqual({ bitrate: 96, maxMb: 50, maxSources: 200 });
    expect(pick(parseBakeArgs(['music', '--quality', 'full']))).toEqual({ bitrate: 256, maxMb: Infinity, maxSources: Infinity });
    // Any one setting can be tuned in either mode.
    expect(pick(parseBakeArgs(['music', '--quality', 'full', '--max-mb', '80']))).toEqual({ bitrate: 256, maxMb: 80, maxSources: Infinity });
    expect(pick(parseBakeArgs(['music', '--max-sources', '400']))).toEqual({ bitrate: 96, maxMb: 50, maxSources: 400 });
    expect(() => parseBakeArgs(['music', '--quality', 'best'])).toThrow('game or full');
    const hash = (...args) => sourceHash('song', parseBakeArgs(['music', ...args]), '1');
    expect(new Set([hash(), hash('--quality', 'full'), hash('--max-sources', '400'), hash('--loudness', '-28')]).size).toBe(4);
  });

  it('bakes to 96 kbps stereo MP3s beside the songs by default', () => {
    expect(parseBakeArgs(['music'])).toEqual({
      target: resolve('music'), out: null, format: 'mp3', bitrate: 96, maxMb: 50, maxSources: 200, loudness: -31, reverb: 2.8, style: null, mono: false, force: false, check: false,
    });
  });

  it.each([
    [[], 'give one'],
    [['a', 'b'], 'give one'],
    [['a', '--format', 'ogg'], 'mp3 or wav'],
    [['a', '--bitrate', '8'], '32 to 320'],
    [['a', '--max-mb', '0'], 'above 0'],
    [['a', '--style', 'polka'], 'unknown style'],
    [['a', '--reverb', '-1'], '0 to 10'],
    [['a', '--out'], 'needs a value'],
    [['a', '--loud'], 'unknown option'],
  ])('refuses %j', (argv, message) => {
    expect(() => parseBakeArgs(argv)).toThrow(message);
  });

  it('hashes the song, the options that change the audio, and the version', () => {
    const options = parseBakeArgs(['music']);
    const hash = sourceHash('text', options, '1.0.0');
    expect(sourceHash('text', { ...options, out: '/x', force: true }, '1.0.0')).toBe(hash);
    expect(sourceHash('a\r\nb', options, '1.0.0')).toBe(sourceHash('a\nb', options, '1.0.0'));
    for (const other of [
      sourceHash('text!', options, '1.0.0'), sourceHash('text', options, '1.0.1'),
      sourceHash('text', { ...options, mono: true }, '1.0.0'), sourceHash('text', { ...options, bitrate: 128 }, '1.0.0'),
    ]) expect(other).not.toBe(hash);
    // The reverb is part of a sound, and a song's style is not.
    expect(sourceHash('text', { ...options, reverb: 1 }, '1.0.0')).toBe(hash);
    const sounds = sourceHash('text', options, '1.0.0', true);
    expect(sourceHash('text', { ...options, reverb: 1 }, '1.0.0', true)).not.toBe(sounds);
    expect(sourceHash('text', { ...options, style: 'lofi' }, '1.0.0', true)).toBe(sounds);
  });

  it('writes MP3s without tags at the bitrate asked for', () => {
    const args = stemArgs(96, 'x.mp3.part');
    expect(args[args.indexOf('-b:a') + 1]).toBe('96k');
    expect(args.slice(-3)).toEqual(['-f', 'mp3', 'x.mp3.part']);
    expect(stemFile('ashen', 'loop', 'boss', 'mp3')).toBe('ashen.loop.boss.mp3');
  });
});

describe('finding songs to bake', () => {
  let dir;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'toneweft-bake-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('takes one file, or every song and sound file in a folder', () => {
    expect(() => songFiles(dir)).toThrow('no .song or .sfx files');
    for (const file of ['b.song', 'a.song', 'c.sfx', 'd.txt']) writeFileSync(join(dir, file), '');
    expect(songFiles(dir)).toEqual([join(dir, 'a.song'), join(dir, 'b.song'), join(dir, 'c.sfx')]);
    expect(songFiles(join(dir, 'a.song'))).toEqual([join(dir, 'a.song')]);
    expect(songFiles(join(dir, 'c.sfx'))).toEqual([join(dir, 'c.sfx')]);
    expect(() => songFiles(join(dir, 'd.txt'))).toThrow('.song');
    expect(() => songFiles(join(dir, 'none'))).toThrow('nothing at');
  });

  it('keeps the files of boss.song and boss.sfx apart, and knows when sounds are current', () => {
    expect([songId('x/boss.song'), songId('x/boss.sfx')]).toEqual(['boss', 'boss.sfx']);
    writeFileSync(join(dir, 'boss.sfx.baked.json'), JSON.stringify({ format: 'toneweft-sounds', version: 1, file: 'boss.sfx.mp3', source: 'abc' }));
    expect(isCurrent(dir, 'boss.sfx', 'abc')).toBe(false);
    writeFileSync(join(dir, 'boss.sfx.mp3'), '');
    expect(isCurrent(dir, 'boss.sfx', 'abc')).toBe(true);
  });

  it('calls a song current only when its manifest matches and every file is there', () => {
    expect(isCurrent(dir, 'cue', 'abc')).toBe(false);
    writeFileSync(join(dir, 'cue.baked.json'), JSON.stringify(manifest()));
    writeFileSync(join(dir, 'my cue.loop.base.mp3'), '');
    expect(isCurrent(dir, 'cue', 'abc')).toBe(false);
    writeFileSync(join(dir, 'my cue.loop.boss.mp3'), '');
    expect(isCurrent(dir, 'cue', 'abc')).toBe(true);
    expect(isCurrent(dir, 'cue', 'changed')).toBe(false);
    writeFileSync(join(dir, 'cue.baked.json'), '{ broken');
    expect(isCurrent(dir, 'cue', 'abc')).toBe(false);
  });
});
