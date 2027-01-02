// How loud a song and each of its parts play, as tables, from the numbers that `measureTracks()` in
// tools/browser/track-levels.mjs gives. Numbers only: how loud a part should be is the composer's.
import type { Song } from '../../src/music/song';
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
}

const SILENT = -70;

const sum = (levels: readonly number[]): number => 10 * Math.log10(levels.reduce((total, level) => total + 10 ** (level / 10), 1e-12));
const layerNames = ({ tracks }: MeasuredSong): string[] =>
  [...new Set(tracks.map((track) => track.layer))].sort((a, b) => Number(b === 'base') - Number(a === 'base'));

/** How loud a section is with only the tracks on `layers`. */
const loudness = ({ tracks, levels }: MeasuredSong, section: number, layers: readonly string[]): number =>
  sum(tracks.flatMap((track, i) => (layers.includes(track.layer) ? [levels[i][section].loud] : [])));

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
