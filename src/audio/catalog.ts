// The instrument bank described for people: each instrument's family, how its sound is made, which
// styles use it, and a short phrase to hear it with. For instrument pickers and the patch-level table.
import { FAMILIES } from './instruments';
import type { Patch } from './patches';
import { measuredPart } from './patches';
import { STYLE_DEFS } from './styles';
import { STYLES } from '../music/roles';
import type { Role, StyleId } from '../music/roles';

export type Family = keyof typeof FAMILIES;

export interface InstrumentUse {
  style: StyleId;
  /** The style's own name for the instrument (what `inst=` takes in that style). */
  local: string;
  /** The roles that play it in that style, if any. */
  roles: Role[];
}

export interface CatalogEntry {
  id: string;
  name: string;
  family: Family;
  /** How the sound is made, such as `oscillators`, `FM` or `measured`. */
  techniques: string[];
  uses: InstrumentUse[];
}

/** The role, and two bars in that role's range, that each family is heard with. */
export const AUDITION_PHRASES: Record<Family, { role: Role; bars: string }> = {
  leads: {
    role: 'lead',
    bars: '| v=96 C5/8 D5/8 E5/8 G5/8 A5/4 G5/8 E5/8 | D5/4. E5/8 C5/2 |',
  },
  keys: {
    role: 'chords',
    bars: '| v=92 C4/8 E4/8 G4/8 C5/8 v=70 E5/8 C5/8 G4/8 E4/8 | v=100 [C4 E4 G4]/2 [F4 A4 C5]/2 |',
  },
  pads: { role: 'pad', bars: '| v=90 [C4 E4 G4]/1 | [A3 C4 E4]/1 |' },
  basses: { role: 'bass', bars: '| v=100 C2/4. C2/8 G2/4 C3/4 | F2/4. F2/8 G2/2 |' },
  kits: {
    role: 'drums',
    bars: '| v=100 [k h]/8 h/8 [s h]/8 h/8 [k h]/8 [k h]/8 [s h]/8 oh/8 | [k cr]/4 tm/8 tm/8 tl/8 tl/8 s/4 |',
  },
};

function techniques(patch: Patch): string[] {
  if (patch.kind === 'drums') return ['drum kit'];
  const tags: string[] = [];
  if (measuredPart(patch)) tags.push('measured');
  if (patch.oscs.length > 0) tags.push('oscillators');
  if (patch.string) tags.push('plucked string');
  if (patch.fm) tags.push('FM');
  if (patch.filter) tags.push(`${patch.filter.type} filter`);
  if (patch.drive) tags.push('drive');
  return tags;
}

function usesOf(patch: Patch): InstrumentUse[] {
  return STYLES.flatMap((style) => {
    const def = STYLE_DEFS[style];
    return Object.entries(def.patches)
      .filter(([, candidate]) => candidate === patch)
      .map(([local]) => ({
        style,
        local,
        roles: (Object.entries(def.roles) as [Role, string][])
          .filter(([, name]) => name === local)
          .map(([role]) => role),
      }));
  });
}

/** Every bank instrument, family by family, in bank order. */
export function instrumentCatalog(): CatalogEntry[] {
  return (Object.entries(FAMILIES) as [Family, Record<string, Patch>][]).flatMap(([family, patches]) =>
    Object.entries(patches).map(([id, patch]) => ({
      id, name: patch.name, family, techniques: techniques(patch), uses: usesOf(patch),
    })));
}

/** The style to hear an instrument in: the first that gives it a role, else the first that lists it. */
export function defaultStyle(entry: CatalogEntry): StyleId {
  return (entry.uses.find((use) => use.roles.length > 0) ?? entry.uses[0])?.style ?? 'synthwave';
}

/** A one-track song in which an instrument plays its family's audition phrase twice. */
export function auditionSongText(entry: CatalogEntry, style: StyleId): string {
  const { role, bars } = AUDITION_PHRASES[entry.family];
  return [
    `title: ${entry.name}`, 'composer: Toneweft', 'year: 2026', 'source: original', 'category: originals', `style: ${style}`,
    'key: C major', 'tempo: 100', 'time: 4/4', '', `track audition role=${role} inst=bank:${entry.id}`, bars, bars, '',
  ].join('\n');
}
