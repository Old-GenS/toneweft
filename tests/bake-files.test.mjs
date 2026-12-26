import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadBakedCue, readBakedManifest } from '../src/audio/baked-files';
import { isCurrent, parseBakeArgs, songFiles, sourceHash, stemArgs, stemFile } from '../tools/browser/bake-options.mjs';

const manifest = (change = {}) => ({
  format: 'toneweft-cue', version: 1, title: 'Cue', style: 'chiptune', preroll: 0.05, layers: ['base', 'boss'],
  intro: null,
  loop: { seconds: 8, files: { base: 'my cue.loop.base.mp3', boss: 'my cue.loop.boss.mp3' } },
  ending: null, source: 'abc', ...change,
});

describe('toneweft bake options', () => {
  it('bakes to 96 kbps stereo MP3s in ./baked by default', () => {
    expect(parseBakeArgs(['music'])).toEqual({
      target: resolve('music'), out: resolve('baked'), format: 'mp3', bitrate: 96, style: null, mono: false, force: false, check: false,
    });
  });

  it.each([
    [[], 'give one'],
    [['a', 'b'], 'give one'],
    [['a', '--format', 'ogg'], 'mp3 or wav'],
    [['a', '--bitrate', '8'], '32 to 320'],
    [['a', '--style', 'polka'], 'unknown style'],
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

  it('takes one song or every song in a folder', () => {
    expect(() => songFiles(dir)).toThrow('no .song files');
    for (const file of ['b.song', 'a.song', 'c.sfx']) writeFileSync(join(dir, file), '');
    expect(songFiles(dir)).toEqual([join(dir, 'a.song'), join(dir, 'b.song')]);
    expect(songFiles(join(dir, 'a.song'))).toEqual([join(dir, 'a.song')]);
    expect(() => songFiles(join(dir, 'c.sfx'))).toThrow('.song');
    expect(() => songFiles(join(dir, 'none'))).toThrow('nothing at');
  });

  it('calls a song current only when its manifest matches and every file is there', () => {
    expect(isCurrent(dir, 'cue', 'abc')).toBe(false);
    writeFileSync(join(dir, 'cue.json'), JSON.stringify(manifest()));
    writeFileSync(join(dir, 'my cue.loop.base.mp3'), '');
    expect(isCurrent(dir, 'cue', 'abc')).toBe(false);
    writeFileSync(join(dir, 'my cue.loop.boss.mp3'), '');
    expect(isCurrent(dir, 'cue', 'abc')).toBe(true);
    expect(isCurrent(dir, 'cue', 'changed')).toBe(false);
    writeFileSync(join(dir, 'cue.json'), '{ broken');
    expect(isCurrent(dir, 'cue', 'abc')).toBe(false);
  });
});

describe('loadBakedCue', () => {
  const ctx = {
    decodeAudioData: async (data) => {
      if (data.byteLength === 0) throw new Error('bad audio');
      return { length: 1000, numberOfChannels: 2, sampleRate: 48000, duration: 11.05 };
    },
  };
  const server = (json, audio = 10) => {
    const asked = [];
    const fetch = async (url) => {
      asked.push(url);
      return url.includes('.json') ? new Response(json) : new Response(new Uint8Array(audio));
    };
    return { asked, options: { fetch } };
  };

  it('loads every layer from beside the manifest', async () => {
    const { asked, options } = server(JSON.stringify(manifest()));
    const cue = await loadBakedCue(ctx, 'audio/v1.2/cue.json?x=a/b', options);
    expect(asked).toEqual(['audio/v1.2/cue.json?x=a/b', 'audio/v1.2/my%20cue.loop.base.mp3', 'audio/v1.2/my%20cue.loop.boss.mp3']);
    expect(cue).toMatchObject({ title: 'Cue', layers: ['base', 'boss'], preroll: 0.05, intro: null, ending: null, bytes: 16000 });
    expect(cue.loop).toMatchObject({ name: 'loop', seconds: 8 });
    expect(cue.quality.tailSeconds).toBeCloseTo(3);
  });

  it('says what went wrong', async () => {
    const load = ({ options }) => loadBakedCue(ctx, 'cue.json', options);
    await expect(load(server('<!doctype html>'))).rejects.toThrow('cue.json: not JSON');
    await expect(load(server('{}'))).rejects.toThrow('not a manifest');
    await expect(load(server(JSON.stringify(manifest()), 0))).rejects.toThrow('could not decode my%20cue.loop.base.mp3');
    await expect(loadBakedCue(ctx, 'cue.json', { fetch: async () => new Response('', { status: 404 }) })).rejects.toThrow('404');
  });

  it('refuses a manifest that is newer or incomplete', () => {
    expect(readBakedManifest(manifest()).title).toBe('Cue');
    expect(() => readBakedManifest(manifest({ version: 2 }))).toThrow('newer Toneweft');
    for (const change of [{ loop: null }, { layers: [] }, { layers: ['base', 'rage'] }, { style: 'polka' }, { intro: { seconds: 0, files: {} } }]) {
      expect(() => readBakedManifest(manifest(change))).toThrow('incomplete');
    }
  });
});
