// The sounds of a `.sfx` file for the page: their groups, and a small picture of each.
import type { SfxSound } from '../src/sfx/parse';

export interface SoundGroup {
  title: string;
  names: string[];
}

/** The sounds under the file's comment headings, such as `# Bells and dings`. */
export function soundGroups(text: string): SoundGroup[] {
  const groups: SoundGroup[] = [];
  for (const line of text.split('\n')) {
    const name = /^sfx (\S+)/.exec(line)?.[1];
    if (name) groups[groups.length - 1]?.names.push(name);
    else if (line.startsWith('# ')) groups.push({ title: line.slice(2), names: [] });
  }
  return groups.filter((group) => group.names.length > 0);
}

const WIDTH = 120;
const HEIGHT = 48;
const [LOWEST, HIGHEST] = [40, 14500];

/** An SVG of a sound: a stroke for each layer, from its first pitch to its last, as thick as it is loud. */
export function soundPicture(sound: SfxSound): string {
  const x = (seconds: number): number => 4 + (seconds / sound.length) * (WIDTH - 8);
  const y = (hertz: number): number => {
    const share = Math.log(Math.min(HIGHEST, Math.max(LOWEST, hertz)) / LOWEST) / Math.log(HIGHEST / LOWEST);
    return HEIGHT - 5 - share * (HEIGHT - 10);
  };
  const loudest = Math.max(...sound.layers.map((layer) => layer.vol));
  const strokes = sound.layers.map((layer) => {
    if (layer.points) {
      // A band is a ribbon, as thick as it is loud from moment to moment.
      const edge = layer.points.map(([at, level]) => [x(at), Math.max(0, (level + 62) / 40) * 1.6]);
      const row = y(layer.from);
      const top = edge.map(([at, half]) => `${at.toFixed(1)} ${(row - half).toFixed(1)}`);
      const bottom = edge.map(([at, half]) => `${at.toFixed(1)} ${(row + half).toFixed(1)}`).reverse();
      return `<path class="band" d="M${[...top, ...bottom].join('L')}Z"/>`;
    }
    // Every layer dies away, so each stroke is a wedge.
    const half = 0.8 + 3.4 * (layer.vol / loudest);
    const [x1, x2] = [x(layer.at), Math.max(x(layer.at + layer.dur), x(layer.at) + 4)];
    const [y1, y2] = [y(layer.from), y(layer.to)];
    const wedge = `M${x1.toFixed(1)} ${(y1 - half).toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}L${x1.toFixed(1)} ${(y1 + half).toFixed(1)}Z`;
    if (layer.kind === 'tone') return `<path class="tone" d="${wedge}"/>`;
    return `<path class="noise" stroke-width="${(half * 2).toFixed(1)}" d="M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}"/>`;
  });
  // Noise first, so a thin tone is never hidden under it.
  strokes.sort((a, b) => Number(b.includes('noise')) - Number(a.includes('noise')));
  return `<svg viewBox="0 0 ${WIDTH} ${HEIGHT}" aria-hidden="true">${strokes.join('')}</svg>`;
}
