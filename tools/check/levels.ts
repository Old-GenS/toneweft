// Judges how loud a song's parts play against each other, from the numbers that `measureTracks()` in
// tools/browser/track-levels.mjs gives. Each problem names the volume to set.
//
// A section (8 bars) is judged against its loudest lead, by loudness while playing, so the rests in a
// sparse part don't count against it.
import type { Song } from '../../src/music/song';
import { faintProblems } from './heard';
import { barsText } from './problem';
import type { Problem } from './problem';
import { notesPerBar } from './stats';

export interface PartLevel {
  /** K-weighted average over the section, silence included. */
  loud: number;
  /** Loudness while it plays (BS.1770, gated). */
  play: number;
  peak: number;
  /** Plain level below 150 Hz, for the bass and drums. */
  low: number | null;
  /** Whether the part has a note in the section. */
  plays: boolean;
}

export interface MeasuredSong {
  style: string;
  /** The song's own style. */
  home: string;
  tracks: { id: string; role: string; layer: string; vol: number }[];
  sections: { from: number; to: number; start: number }[];
  /** `levels[track][section]`. */
  levels: PartLevel[][];
  /** Loudness of every second of what a game always plays, its base layer. */
  mix: number[];
  /** Loudness of that over the whole song, while it plays. */
  whole: number;
}

// How far under the lead a supporting part may play, in LU: one above the largest gap that role shows
// across nine Drumline Radio songs whose mixes were accepted by ear. A bright arp cuts through far under
// the lead, while a counter line shares the lead's range and is masked soon.
const UNDER: Record<string, number> = { pad: 18, chords: 19, arp: 25, counter: 7, lead2: 12 };
// How far over the lead a supporting part, or the bass, may play.
const OVER = 4;
const BASS_OVER = 3;
// How far the bass's low end may go over the kick's, in dB.
const KICK_OVER = 1;
// What a layer must add to the music under it to be noticed, in LU. The boss layer of EmberSwarm's first
// Ashen song added 2.3 and players heard no change; those accepted by ear add 3 or more.
const LAYER_LIFT = 2.5;
/** A suggested volume clears its limit by this much. */
const MARGIN = 2;
// A change past this isn't a matter of level: the part is faded out, or the two sounds don't fit.
const MOST = 15;
// Closing a bigger gap than this with the bass alone would lose the bass.
const FAR_BASS = 6;
const SILENT = -70;

type Kind = 'quiet' | 'loud' | 'low end' | 'buried lead';
interface Slip { track: number; section: number; kind: Kind; amount: number; against: string; change: number }

/** Every part over or under its limit, section by section. */
function findSlips({ tracks, sections, levels }: MeasuredSong): Slip[] {
  return sections.flatMap((_, section) => {
    const parts = tracks.map((track, i) => ({ ...track, i, level: levels[i][section] }));
    // Clearly there, not a stray tail: above -55 and within 25 dB of the section's loudest part.
    const floor = Math.max(-55, Math.max(...parts.map((part) => part.level.loud)) - 25);
    const basses = parts.filter((part) => part.role === 'bass' && part.level.loud > floor);
    const slips: Slip[] = [];

    const [lead] = parts.filter((part) => part.role === 'lead' && part.level.plays)
      .sort((a, b) => b.level.play - a.level.play);
    if (lead) {
      const others = [...parts.filter((part) => part.role in UNDER && part.level.plays), ...basses];
      const over = others.map((part) => ({
        part,
        amount: part.level.play - lead.level.play,
        limit: part.role === 'bass' ? BASS_OVER : OVER,
      })).filter(({ amount, limit }) => amount > limit).sort((a, b) => b.amount - b.limit - (a.amount - a.limit));
      // One part over the lead is that part's slip. Most of them over it is the lead's.
      if (over.length >= 2 && over.length * 2 >= others.length) {
        slips.push({
          track: lead.i, section, kind: 'buried lead', amount: over[0].amount,
          against: over.map(({ part }) => part.id).join(', '), change: over[0].amount - over[0].limit + MARGIN,
        });
      } else {
        for (const { part, amount, limit } of over) {
          slips.push({ track: part.i, section, kind: 'loud', amount, against: lead.id, change: -(amount - limit + MARGIN) });
        }
      }
      for (const part of others) {
        const amount = lead.level.play - part.level.play;
        const limit = UNDER[part.role] ?? Infinity;
        if (amount > limit) {
          slips.push({ track: part.i, section, kind: 'quiet', amount, against: lead.id, change: amount - limit + MARGIN });
        }
      }
    }

    // Only a kit with a real low end, a kick that plays through the section, is compared with the bass.
    const [kit] = parts.filter((part) => part.role === 'drums' && part.level.loud > floor && (part.level.low ?? -120) > -45)
      .sort((a, b) => (b.level.low ?? 0) - (a.level.low ?? 0));
    for (const bass of kit ? basses : []) {
      const amount = (bass.level.low ?? -120) - (kit.level.low ?? 0);
      if (amount > KICK_OVER) {
        slips.push({ track: bass.i, section, kind: 'low end', amount, against: kit.id, change: -(amount - KICK_OVER + MARGIN) });
      }
    }
    return slips;
  });
}

/** Reads `# balance-ok [@<from>-<to>|@<bar>] <track>: <reason>`; gives the reason for a track's bars. */
export function readExceptions(text: string): (track: string, from: number, to: number) => string | null {
  const found = [...text.matchAll(/^#\s*balance-ok\s+(?:@(\d+)(?:-(\d+))?\s+)?([A-Za-z0-9_-]+):\s*(\S.*)$/gm)].map((match) => ({
    track: match[3],
    from: match[1] ? Number(match[1]) : -Infinity,
    to: match[1] ? Number(match[2] || match[1]) : Infinity,
    reason: match[4],
  }));
  return (track, from, to) =>
    found.find((ok) => ok.track === track && from <= ok.to && to >= ok.from)?.reason ?? null;
}

const theLead = (id: string): string => (id === 'lead' ? 'the lead' : `the lead, ${id},`);
const SAYS: Record<Kind, (id: string, amount: string, against: string) => string> = {
  quiet: (id, amount, against) => `${id} is lost, ${amount} LU under ${against}`,
  loud: (id, amount, against) => `${id} covers ${theLead(against)} by ${amount} LU`,
  'low end': (id, amount, against) => `the low end of ${id} covers the kick in ${against} by ${amount} dB`,
  'buried lead': (id, amount, against) => `${theLead(id)} is buried, up to ${amount} LU under ${against}`,
};

/** What to multiply velocities by for a change in dB: `velocityGain()` in src/audio/curves.ts is a power of 1.6. */
const velocityFactor = (change: number): string => (10 ** (change / 20 / 1.6)).toFixed(2);

export interface LevelReport {
  problems: Problem[];
  /** Slips the song explains with `# balance-ok`. */
  explained: string[];
}

export function levelProblems(measured: MeasuredSong, text: string): LevelReport {
  const { tracks, sections, levels } = measured;
  const exception = readExceptions(text);
  const slips: Slip[] = [];
  const explained: string[] = [];
  const where = (some: readonly Slip[]): string => barsText(some.flatMap(({ section }) => {
    const { from, to } = sections[section];
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  }));
  const say = (some: readonly Slip[]): string => {
    const worst = some.reduce((a, b) => (b.amount > a.amount ? b : a));
    return `${where(some)}: ${SAYS[worst.kind](tracks[worst.track].id, worst.amount.toFixed(0), worst.against)}`;
  };
  for (const slip of findSlips(measured)) {
    const { from, to } = sections[slip.section];
    const reason = exception(tracks[slip.track].id, from, to);
    if (reason === null) slips.push(slip);
    else explained.push(`${say([slip])}: ${reason}`);
  }

  const problems: Problem[] = faintProblems(measured, (from, to) => exception('song', from, to) !== null);
  // In another style the change goes in `vol.<style>=`, so the song's own mix stays as it is.
  const remix = measured.style !== measured.home;
  const key = remix ? `vol.${measured.style}` : 'vol';
  const top = remix ? 4 : 1;
  const kinds = new Map<string, Slip[]>();
  for (const slip of slips) kinds.set(`${slip.track} ${slip.kind}`, [...(kinds.get(`${slip.track} ${slip.kind}`) ?? []), slip]);
  for (const some of kinds.values()) {
    // A bass over both the lead and the kick is one entry: turning it down helps both.
    if (some[0].kind === 'low end' && kinds.has(`${some[0].track} loud`)) continue;
    const lowEnd = some[0].kind === 'loud' ? kinds.get(`${some[0].track} low end`) : undefined;
    const worst = some.reduce((a, b) => (Math.abs(b.change) > Math.abs(a.change) ? b : a));
    const track = tracks[worst.track];
    const mine = slips.filter((slip) => slip.track === worst.track);
    const playing = levels[worst.track].filter((level) => level.loud > -55 || level.plays).length;
    const mixed = mine.some((slip) => slip.change > 0) && mine.some((slip) => slip.change < 0);
    const step = `${worst.change > 0 ? 'up' : 'down'} ${Math.abs(worst.change).toFixed(0)} dB`;
    const want = track.vol * 10 ** (worst.change / 20);
    let fix: string;
    if (worst.change < -FAR_BASS && worst.kind === 'low end') {
      fix = `Too far for one volume: turn ${track.id} down a little and ${worst.against} up. If the bass should carry the low end, as under a soft kit, say so: # balance-ok ${track.id}: <reason>`;
    } else if (worst.change > MOST && worst.kind === 'quiet') {
      fix = `It can hardly be heard: raise its ${key}= (now ${track.vol}), vol@ or v= there, or delete those notes.`;
    } else if (mixed || new Set(mine.map((slip) => slip.section)).size * 2 < playing) {
      // Not the volume: that would change the bars that are fine too.
      fix = `Multiply its velocities in those bars by ${velocityFactor(worst.change)} (${step}); leave ${key}= alone.`;
    } else if (want > top && worst.kind === 'buried lead') {
      fix = `Set ${key}=${top} on ${track.id} (now ${track.vol}), then turn the others down, ${worst.against.split(', ')[0]} first.`;
    } else if (want > top) {
      fix = `Set ${key}=${top} on ${track.id} (now ${track.vol}) and raise its velocities, or turn ${worst.against} down.`;
    } else {
      fix = `Set ${key}=${want.toFixed(2)} on ${track.id} (now ${track.vol}, ${step}).`;
    }
    problems.push({ what: say(some) + (lowEnd ? `, and in ${say(lowEnd)}` : ''), fix });
  }

  for (const { name, lift } of layerLifts(measured)) {
    if (lift >= LAYER_LIFT) continue;
    problems.push({
      what: `the ${name} layer adds only ${lift.toFixed(1)} LU, so a player won't notice it come in`,
      fix: `Turn its parts up about ${Math.ceil(3 + MARGIN / 2 - lift)} dB, or add drums, low brass or a line above the lead to it.`,
    });
  }
  return { problems, explained };
}

const sum = (levels: readonly number[]): number => 10 * Math.log10(levels.reduce((total, level) => total + 10 ** (level / 10), 1e-12));
const layerNames = ({ tracks }: MeasuredSong): string[] =>
  [...new Set(tracks.map((track) => track.layer))].sort((a, b) => Number(b === 'base') - Number(a === 'base'));

/** How loud a section is with only the tracks on `layers`. */
const loudness = ({ tracks, levels }: MeasuredSong, section: number, layers: readonly string[]): number =>
  sum(tracks.flatMap((track, i) => (layers.includes(track.layer) ? [levels[i][section].loud] : [])));

/** What each layer but the base adds to the base, averaged over the sections it plays in. */
function layerLifts(measured: MeasuredSong): { name: string; lift: number }[] {
  const names = layerNames(measured);
  if (names[0] !== 'base') return [];
  return names.slice(1).map((name) => {
    const lifts = measured.sections.flatMap((_, section) => {
      const plays = measured.tracks.some((track, i) => track.layer === name && measured.levels[i][section].plays);
      return plays ? [loudness(measured, section, ['base', name]) - loudness(measured, section, ['base'])] : [];
    });
    return { name, lift: lifts.reduce((total, lift) => total + lift, 0) / Math.max(1, lifts.length) };
  });
}

/** The song's shape: how much plays, and how loud, in each section, without and with each layer. */
export function energyTable(song: Song, measured: MeasuredSong): string[] {
  const names = layerNames(measured);
  const mixes = names.map((name, i) => (i === 0 ? [name] : [names[0], name]));
  const heads = names.map((name, i) => (i === 0 ? name : `+${name}`));
  return [
    'Energy: notes a bar and loudness (LU) of all parts together',
    `${'bars'.padEnd(9)}${heads.map((head) => head.padStart(14)).join('')}`,
    ...measured.sections.map(({ from, to }, section) => `${`${from}-${to}`.padEnd(9)}${mixes
      .map((mix) => `${notesPerBar(song, from, to, mix).toFixed(0)} at ${loudness(measured, section, mix).toFixed(0)}`.padStart(14)).join('')}`),
  ];
}

/** How loud each part plays in each section. */
export function levelTable({ style, tracks, sections, levels }: MeasuredSong): string[] {
  const isLow = (role: string): boolean => role === 'bass' || role === 'drums';
  const heads = tracks.map((track) => track.id);
  const cell = (level: PartLevel, role: string): string => {
    if (level.play <= SILENT) return '—';
    return isLow(role) && level.low !== null ? `${level.play.toFixed(0)} (${level.low.toFixed(0)})` : level.play.toFixed(0);
  };
  const width = (i: number): number => Math.max(heads[i].length, isLow(tracks[i].role) ? 9 : 5) + 2;
  return [
    `Levels in ${style}: loudness of each part while it plays (LU)${tracks.some((track) => isLow(track.role)) ? ', and below 150 Hz (dB)' : ''}`,
    `${'bars'.padEnd(9)}${heads.map((head, i) => head.padStart(width(i))).join('')}`,
    ...sections.map(({ from, to }, section) =>
      `${`${from}-${to}`.padEnd(9)}${tracks.map((track, i) => cell(levels[i][section], track.role).padStart(width(i))).join('')}`),
  ];
}
