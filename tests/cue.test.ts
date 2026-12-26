import { describe, expect, it } from 'vitest';
import {
  cueBytes,
  cueLayers,
  cueParts,
  cuePlan,
  cueWarnings,
  gameLoop,
  DEFAULT_CUE_LIMITS,
  GAME_CUE_QUALITY,
  notesPastLoopEnd,
} from '../src/music/cue';
import { parseSong } from '../src/music/song';
import type { Song } from '../src/music/song';

// 120 BPM in 4/4: every bar is 2 seconds.
function song(header: string, tracks: string): Song {
  const text = [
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
    tracks,
  ].join('\n');
  const result = parseSong(text);
  if (!result.ok) throw new Error(result.errors.join('; '));
  return result.song;
}

const EIGHT = '| C4/1 | D4/1 | E4/1 | F4/1 | G4/1 | A4/1 | B4/1 | C5/1 |';

describe('cueParts', () => {
  it('splits a song into intro, loop and ending seconds', () => {
    expect(cueParts(song('loop: 3-6', `track a role=lead\n${EIGHT}`))).toEqual({
      intro: 4,
      loop: 8,
      ending: 4,
      total: 16,
    });
  });

  it('gives 0 for a missing intro or ending', () => {
    expect(cueParts(song('loop: 1-8', `track a role=lead\n${EIGHT}`))).toEqual({
      intro: 0,
      loop: 16,
      ending: 0,
      total: 16,
    });
  });

  it('is null without a loop header', () => {
    expect(cueParts(song('', `track a role=lead\n${EIGHT}`))).toBeNull();
  });
});

describe('cueWarnings', () => {
  it('is empty for a cue inside the limits', () => {
    expect(cueWarnings(song('loop: 3-6', `track a role=lead\n${EIGHT}`))).toEqual([]);
  });

  it('warns for each part over its limit', () => {
    const cue = song('loop: 3-6', `track a role=lead\n${EIGHT}`);
    const limits = { loopSeconds: 6, introSeconds: 3, endingSeconds: 3, songSeconds: 10 };
    expect(cueWarnings(cue, limits)).toEqual([
      'loop is 8 s, over 6 s',
      'intro is 4 s, over 3 s',
      'ending is 4 s, over 3 s',
      'song is 16 s, over 10 s',
    ]);
  });

  it('keeps the default limits', () => {
    expect(DEFAULT_CUE_LIMITS).toEqual({ loopSeconds: 60, introSeconds: 15, endingSeconds: 15, songSeconds: 90 });
  });

  it('warns about notes that sound past the loop end, but not drums', () => {
    const cue = song(
      'loop: 1-2',
      [
        'track a role=lead',
        '| C4/1 | D4/2 E4/2~ | E4/1 | R |',
        'track b role=pad',
        '| C4/1 | D4/1=/1. | R | R |',
        'track d role=drums',
        '| k/1 | k/1 | R | R |',
      ].join('\n'),
    );
    expect(notesPastLoopEnd(cue)).toEqual(['a bar 2', 'b bar 2']);
    expect(cueWarnings(cue)).toEqual(['2 notes sound past the loop end (a bar 2, b bar 2)']);
  });

  it('is empty without a loop header', () => {
    expect(cueWarnings(song('', `track a role=lead\n${EIGHT}`))).toEqual([]);
  });
});

describe('cueBytes', () => {
  it('counts every part with its tail, once per layer, as float samples', () => {
    const cue = song(
      'loop: 3-6',
      `track a role=lead\n${EIGHT}\ntrack b role=pad layer=combat\n${EIGHT}`,
    );
    expect(cueLayers(cue)).toEqual(['base', 'combat']);
    // (4 + 3) + (8 + 3) = 18 s, at 44 100 Hz stereo, 4 bytes, 2 layers. Bars after the loop don't count.
    expect(cueBytes(cue)).toBe(18 * 44100 * 2 * 4 * 2);
    expect(cueBytes(cue, { sampleRate: 44100, channels: 2, tailSeconds: 0 })).toBe(12 * 44100 * 2 * 4 * 2);
  });

  it('skips the tail of a missing part', () => {
    const cue = song('loop: 1-8', `track a role=lead\n${EIGHT}`);
    expect(cueBytes(cue, GAME_CUE_QUALITY)).toBe(19 * 44100 * 2 * 4);
  });

  it('counts the whole song without a loop header', () => {
    expect(cueBytes(song('', `track a role=lead\n${EIGHT}`))).toBe(19 * 44100 * 2 * 4);
  });
});

describe('cuePlan', () => {
  it('gives the intro and the loop with their bars, starts and lengths', () => {
    const plan = cuePlan(song('loop: 3-6', `track a role=lead\n${EIGHT}`));
    expect(plan?.intro).toEqual({ fromBar: 1, toBar: 2, start: 0, seconds: 4 });
    expect(plan?.loop).toEqual({ fromBar: 3, toBar: 6, start: 4, seconds: 8 });
    expect(plan?.preroll).toBeCloseTo(0.05);
  });

  it('has no intro when the loop starts the song, but keeps a pickup', () => {
    expect(cuePlan(song('loop: 1-8', `track a role=lead\n${EIGHT}`))?.intro).toBeNull();
    const pickup = cuePlan(song('pickup: /4\nloop: 1-2', 'track a role=lead\n| C4/4 | D4/1 | E4/1 |'));
    expect(pickup?.intro).toMatchObject({ fromBar: 0, toBar: 0, seconds: 0.5 });
  });

  it('adds the earliest micro-timing pull to the preroll', () => {
    // -240 ticks at 120 BPM is a sixteenth note early: 0.125 s.
    const plan = cuePlan(song('loop: 1-8', `track a role=lead\n| C4/1 | D4/1-240 | E4/1 | F4/1 | G4/1 | A4/1 | B4/1 | C5/1 |`));
    expect(plan?.preroll).toBeCloseTo(0.175);
  });

  it('loops every numbered bar without a loop header, as a live game does', () => {
    expect(cuePlan(song('', `track a role=lead\n${EIGHT}`))?.loop).toMatchObject({ fromBar: 1, toBar: 8 });
    expect(gameLoop(song('pickup: /4', 'track a role=lead\n| C4/4 |'))).toBeNull();
  });
});
