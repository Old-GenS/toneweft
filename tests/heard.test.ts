// Where a song is silent: a fact for whoever asks. A song may start, stop and breathe as its composer likes.
import { describe, expect, it } from 'vitest';
import { parseSong } from '../src/music/song';
import { silences } from '../tools/check/heard';

const song = (lead: string, boss = '| [C4 E4]/1 | % | % | % |') => {
  const parsed = parseSong(['title: One', 'composer: SZ', 'year: 2026', 'source: original', 'category: originals', 'style: studio', 'key: C major',
    'tempo: 120', 'time: 4/4', 'track tune role=lead', lead, 'track strings role=chords layer=boss', boss].join('\n'));
  if (!parsed.ok) throw new Error(parsed.errors.join());
  return parsed.song;
};

describe('silences', () => {
  it('says where nothing plays, leaving out a layer a game may never turn on', () => {
    expect(silences(song('| R | C4/1 | R | C4/1 |'))).toEqual(['bar 1: 2.0 s', 'bar 3: 2.0 s']);
    expect(silences(song('| C4/1 | C4/1 | C4/2 r/2 | R |'))).toEqual(['bars 3-4: 3.0 s']);
  });
  it('has nothing to say about a song that plays all through', () => expect(silences(song('| C4/1 | D4/1 | E4/1 | F4/1 |'))).toEqual([]));
});
