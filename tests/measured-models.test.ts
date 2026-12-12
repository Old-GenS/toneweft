// A string's partials form a smooth series, so a lone partial far above its neighbours is a
// measuring error; re-measure with `npm run measure -- analyze`, never edit the model.

import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MeasuredModel } from '../src/audio/measured';

const dir = resolve(import.meta.dirname, '../src/audio/measured-models');
const files = readdirSync(dir).filter((file) => file.endsWith('.ts')).sort();

describe('measured models', () => {
  for (const file of files) {
    it(file, async () => {
      const module = await import(`../src/audio/measured-models/${file}`) as Record<string, unknown>;
      const failures: string[] = [];
      for (const [name, value] of Object.entries(module)) {
        if (!name.endsWith('_MODEL')) continue;
        const model = value as MeasuredModel;
        for (const anchor of model.anchors) {
          if (anchor.ratios !== undefined) continue;
          for (let i = 5; i < anchor.partials.length; i += 1) {
            const amp = anchor.partials[i].amp;
            if (!(amp > 0.02)) continue;
            let ref = 0;
            for (let j = Math.max(0, i - 3); j <= Math.min(anchor.partials.length - 1, i + 3); j += 1) {
              if (j !== i) ref = Math.max(ref, anchor.partials[j].amp);
            }
            if (amp > 10 * ref) {
              failures.push(`${file} midi${anchor.midi} v${anchor.velocity} partial ${i + 1}: ${(20 * Math.log10(amp / ref)).toFixed(1)} dB over its neighbours`);
            }
          }
        }
      }
      expect(failures).toEqual([]);
    });
  }
});
