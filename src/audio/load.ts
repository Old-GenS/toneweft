// Per-note load: how many oscillators or partials a patch books for one note. Hosts can use
// `patchLoad` (and `isMeasured`) to budget arrangements without re-deriving the rules from
// instrument definitions. Mirrors playSynth's booked sources and measuredVoice's partial selection.
import { audibleOsc } from './curves';
import { DEFAULT_PIANO, measuredOscillatorCount, measuredVelocityStep } from './measured';
import { measuredPart } from './patches';
import type { DrumKit, Patch } from './patches';
import { midiToFreq } from '../music/pitch';

const CACHE = new WeakMap<Patch, Map<string, number>>();

function drumSources(kit: DrumKit, gm: number): number {
  switch (gm) {
    case 36:
      return 1 + (kit.kick.body ? 1 : 0) + (kit.kick.click > 0 ? 1 : 0);
    case 38: {
      const tones = kit.snare.tones ?? (kit.snare.toneHz > 0 ? [kit.snare.toneHz] : []);
      return 1 + (kit.snare.gate !== undefined ? 1 : 0) + tones.length;
    }
    case 42:
    case 41:
    case 45:
    case 46:
    case 49:
    case 50:
    case 51:
    case 39:
      return gm === 49 ? 2 : 1;
    case 37:
    case 56:
      return 2;
    default:
      return 0;
  }
}

function computeLoad(patch: Patch, midi: number, velocity: number, sampleRate: number): number {
  if (patch.source === 'drums') return drumSources(patch, midi);
  if (patch.source === 'measured') {
    const part = measuredPart(patch);
    if (!part) return 0;
    const model = part.model ?? DEFAULT_PIANO;
    const note = midi + 12 * (part.octave ?? 0);
    return measuredOscillatorCount(model, note, measuredVelocityStep(velocity), sampleRate);
  }
  const freq = midiToFreq(midi);
  let count = 0;
  for (const spec of patch.oscs) if (audibleOsc(freq, spec.octave)) count += 1;
  if (patch.string && audibleOsc(freq, patch.string.octave)) count += 1;
  if (patch.breath && patch.breath.level > 0) count += 1;
  if (patch.vibrato) count += 1;
  if (patch.fm) count += 1;
  return count;
}

/**
 * How many oscillators/partials a note of `patch` at `midi` and `velocity` books: measured notes
 * count their live partials (up to 24, or 36 with unison strings), synth notes their audible
 * oscillators/string/breath/modulator/LFO, drum hits their oscillators/noise sources. 0 when silent.
 * `sampleRate` only matters for the measured Nyquist cutoff; 48000 is the default.
 */
export function patchLoad(patch: Patch, midi: number, velocity = 100, sampleRate = 48000): number {
  let cache = CACHE.get(patch);
  if (!cache) {
    cache = new Map();
    CACHE.set(patch, cache);
  }
  const key = `${midi}|${velocity}|${sampleRate}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const load = computeLoad(patch, midi, velocity, sampleRate);
  cache.set(key, load);
  return load;
}
