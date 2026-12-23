import { describe, expect, it } from 'vitest';
import { DURATIONS, durationText, splitDuration } from '../src/music/durations';
import { parseSong } from '../src/music/song';

/** The tick length the parser gives a note written with these durations tied together. */
function parsedTicks(texts: string[]): number {
  const total = texts.map((text) => [...DURATIONS].find(([, t]) => t === text)![0]).reduce((a, b) => a + b, 0);
  const rest = total < 3840 ? splitDuration(3840 - total).map((text) => `r${text}`) : [];
  const song = parseSong([
    'title: T', 'composer: T', 'year: 2026', 'source: original', 'category: originals', 'style: studio',
    'key: C major', 'tempo: 100', 'time: 4/4', '', 'track a role=lead',
    `| ${[texts.map((text) => `C4${text}`).join('~ '), ...rest].join(' ')} |`,
  ].join('\n'));
  if (!song.ok) throw new Error(song.errors.join('; '));
  expect(song.song.tracks[0].notes).toHaveLength(1);
  return song.song.tracks[0].notes[0].ticks;
}

describe('durations', () => {
  it('writes every length the way the parser reads it', () => {
    for (const [ticks, text] of DURATIONS) if (ticks <= 3840) expect(parsedTicks([text]), text).toBe(ticks);
  });

  it('splits other lengths into tied durations that add back up', () => {
    for (let ticks = 40; ticks <= 3800; ticks += 20) expect(parsedTicks(splitDuration(ticks))).toBe(ticks);
  });

  it('uses as few as it can, longest first', () => {
    expect(splitDuration(960)).toEqual(['/4']);
    expect(splitDuration(2400)).toEqual(['/2', '/8']);
    expect(splitDuration(0)).toEqual([]);
  });

  it('keeps to the allowed lengths, and says when it cannot', () => {
    expect(splitDuration(1440, [960, 480])).toEqual(['/4', '/8']);
    expect(() => splitDuration(100, [960])).toThrow('cannot write 100 ticks');
    expect(() => durationText(100)).toThrow('no duration for 100 ticks');
  });
});
