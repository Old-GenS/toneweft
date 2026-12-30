// Parser for the plain-text `.sfx` sound-effect format. Pure TypeScript: no Web Audio and no DOM.
import { midiToFreq, parsePitch } from '../music/pitch';

export type SfxWave = 'sine' | 'triangle' | 'square' | 'sawtooth';
export type SfxFilter = 'lowpass' | 'highpass' | 'bandpass';

export interface SfxLayer {
  kind: 'tone' | 'noise' | 'band';
  wave?: SfxWave;
  filter?: SfxFilter;
  from: number;
  to: number;
  at: number;
  dur: number;
  vol: number;
  attack: number;
  q: number;
  verb: number;
  /** A `band` layer's level over time: seconds from its start, and dB of full scale. */
  points?: [seconds: number, level: number][];
}

export interface SfxSound {
  name: string;
  line: number;
  layers: SfxLayer[];
  vary: { pitch: number; vol: number };
  /** The level in dB the whole sound is squashed under, or null. */
  squash: number | null;
  voices: number;
  gap: number;
  length: number;
}

export interface SfxBank {
  sounds: SfxSound[];
}

/** With mistakes, `bank` still holds the sounds that have none, so a game loses one sound, not all; `broken` names the rest. */
export type SfxParseResult = { ok: true; bank: SfxBank } | { ok: false; errors: string[]; bank: SfxBank; broken: string[] };

const WAVES = new Set<SfxWave>(['sine', 'triangle', 'square', 'sawtooth']);
const FILTERS = new Set<SfxFilter>(['lowpass', 'highpass', 'bandpass']);
const NAME_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;
const NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

interface NumberRule {
  min: number;
  max: number;
  integer?: boolean;
  strictMin?: boolean;
}

const RULES: Record<string, NumberRule> = {
  dur: { min: 0, max: 5, strictMin: true },
  vol: { min: 0, max: 1, strictMin: true },
  at: { min: 0, max: 5 },
  attack: { min: 0, max: 1 },
  q: { min: 0.0001, max: 30 },
  verb: { min: 0, max: 1 },
  step: { min: 0, max: 2 },
  glide: { min: 0.05, max: 20 },
  pitch: { min: 0, max: 50 },
  voices: { min: 1, max: 32, integer: true },
  gap: { min: 0, max: 2 },
};

function isNumber(value: string): boolean {
  return NUMBER_PATTERN.test(value);
}

function parseFrequency(token: string): number | null {
  if (isNumber(token)) return Number(token);
  const midi = parsePitch(token);
  return midi === null ? null : midiToFreq(midi);
}

function inRange(value: number, rule: NumberRule): boolean {
  if (!Number.isFinite(value) || value > rule.max) return false;
  if (rule.strictMin ? value <= rule.min : value < rule.min) return false;
  if (rule.integer && !Number.isInteger(value)) return false;
  return true;
}

/** Validates every `key=value` token, rejecting unknown and duplicate keys. */
function parseOptions(
  tokens: string[],
  allowed: Set<string>,
  line: number,
  errors: string[],
  overrides: Record<string, NumberRule> = {},
): { values: Record<string, number>; provided: Set<string> } {
  const values: Record<string, number> = {};
  const provided = new Set<string>();
  for (const token of tokens) {
    const equals = token.indexOf('=');
    if (equals <= 0 || equals === token.length - 1) {
      errors.push(`line ${line}: unexpected token '${token}'`);
      continue;
    }
    const key = token.slice(0, equals);
    const raw = token.slice(equals + 1);
    if (!allowed.has(key)) {
      errors.push(`line ${line}: unknown option '${key}'`);
      continue;
    }
    if (provided.has(key)) {
      errors.push(`line ${line}: duplicate option '${key}'`);
      continue;
    }
    provided.add(key);
    if (!isNumber(raw)) {
      errors.push(`line ${line}: '${key}' needs a number, got '${raw}'`);
      continue;
    }
    const value = Number(raw);
    const rule = overrides[key] ?? RULES[key];
    if (rule && !inRange(value, rule)) {
      const range = rule.integer ? `an integer from ${rule.min} to ${rule.max}` : `from ${rule.min} to ${rule.max}`;
      errors.push(`line ${line}: '${key}' must be ${range}, got ${raw}`);
      continue;
    }
    values[key] = value;
  }
  return { values, provided };
}

function parseRange(token: string, line: number, errors: string[]): [number, number] | null {
  const parts = token.split('>');
  if (parts.length > 2 || parts.some((part) => part === '')) {
    errors.push(`line ${line}: expected <freq> or <freq>><freq>, got '${token}'`);
    return null;
  }
  const from = parseFrequency(parts[0]);
  const to = parts.length === 2 ? parseFrequency(parts[1]) : from;
  if (from === null || to === null) {
    errors.push(`line ${line}: unknown frequency or note '${token}'`);
    return null;
  }
  if (from < 20 || from > 20000) {
    errors.push(`line ${line}: frequency must be from 20 to 20000 Hz, got ${parts[0]}`);
    return null;
  }
  if (to < 20 || to > 20000) {
    errors.push(`line ${line}: frequency must be from 20 to 20000 Hz, got ${parts[1] ?? parts[0]}`);
    return null;
  }
  return [from, to];
}

export function parseSfx(text: string): SfxParseResult {
  const errors: string[] = [];
  const sounds: SfxSound[] = [];
  const names = new Set<string>();
  const broken = new Set<SfxSound>();
  let current: SfxSound | null = null;
  let known = 0;
  let sawSound = false;
  let sawContent = false;
  let sawLayer = false;
  let sawVary = false;
  let sawLimit = false;

  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = index + 1;
    if (current && errors.length > known) broken.add(current);
    known = errors.length;
    const content = raw.trimStart();
    if (content === '' || content.startsWith('#')) continue;
    sawContent = true;
    const tokens = content.trim().split(/\s+/);
    if (tokens.some((token) => token.startsWith('#'))) {
      errors.push(`line ${line}: '#' starts a comment only at the beginning of a line`);
      continue;
    }
    const keyword = tokens[0];

    if (keyword === 'sfx') {
      sawSound = true;
      if (current && current.layers.length === 0 && !sawLayer) {
        errors.push(`line ${current.line}: sound '${current.name}' has no layers`);
        broken.add(current);
        known = errors.length;
      }
      if (tokens.length !== 2) {
        errors.push(`line ${line}: expected 'sfx <name>'`);
        current = null;
        continue;
      }
      const name = tokens[1];
      if (!NAME_PATTERN.test(name)) {
        errors.push(`line ${line}: invalid sound name '${name}'`);
        current = null;
        continue;
      }
      if (names.has(name)) {
        errors.push(`line ${line}: duplicate sound name '${name}'`);
        current = null;
        continue;
      }
      names.add(name);
      current = {
        name,
        line,
        layers: [],
        vary: { pitch: 0, vol: 0 },
        squash: null,
        voices: 6,
        gap: 0.015,
        length: 0,
      };
      sounds.push(current);
      sawVary = false;
      sawLimit = false;
      sawLayer = false;
      continue;
    }

    if (keyword === 'tone' || keyword === 'noise' || keyword === 'notes') {
      if (!current) {
        errors.push(`line ${line}: ${keyword} before any sfx`);
        continue;
      }
      sawLayer = true;
      const start = keyword === 'notes' ? 2 : 3;
      if (tokens.length < start) {
        errors.push(`line ${line}: expected '<${keyword === 'tone' ? 'wave> <freq>' : keyword === 'noise' ? 'filter> <freq>' : 'wave> <note>...'}'`);
        continue;
      }
      let wave: SfxWave | undefined;
      let filter: SfxFilter | undefined;
      let range: [number, number] | null = null;
      const noteTokens: string[] = [];
      let optionStart = tokens.length;

      if (keyword === 'notes') {
        if (!WAVES.has(tokens[1] as SfxWave)) {
          errors.push(`line ${line}: unknown wave '${tokens[1]}'`);
          continue;
        }
        wave = tokens[1] as SfxWave;
        let i = 2;
        for (; i < tokens.length; i += 1) {
          if (tokens[i].includes('=')) break;
          noteTokens.push(tokens[i]);
        }
        optionStart = i;
        if (noteTokens.length === 0) {
          errors.push(`line ${line}: notes needs at least one note`);
          continue;
        }
      } else {
        if (keyword === 'tone') {
          if (!WAVES.has(tokens[1] as SfxWave)) {
            errors.push(`line ${line}: unknown wave '${tokens[1]}'`);
            continue;
          }
          wave = tokens[1] as SfxWave;
        } else {
          if (!FILTERS.has(tokens[1] as SfxFilter)) {
            errors.push(`line ${line}: unknown filter '${tokens[1]}'`);
            continue;
          }
          filter = tokens[1] as SfxFilter;
        }
        range = parseRange(tokens[2], line, errors);
        if (!range) continue;
        if (tokens[3] && !tokens[3].includes('=')) {
          errors.push(`line ${line}: unexpected token '${tokens[3]}'`);
          continue;
        }
        optionStart = 3;
      }

      const allowed = new Set(
        keyword === 'noise'
          ? ['dur', 'vol', 'at', 'attack', 'q', 'verb']
          : ['dur', 'vol', 'at', 'attack', 'verb'],
      );
      if (keyword === 'notes') {
        allowed.add('step');
        allowed.add('glide');
      }
      const { values, provided } = parseOptions(tokens.slice(optionStart), allowed, line, errors);
      if (!provided.has('dur')) {
        errors.push(`line ${line}: missing required option 'dur'`);
        continue;
      }
      if (!provided.has('vol')) {
        errors.push(`line ${line}: missing required option 'vol'`);
        continue;
      }
      if (!Object.prototype.hasOwnProperty.call(values, 'dur') || !Object.prototype.hasOwnProperty.call(values, 'vol')) {
        continue;
      }
      const dur = values.dur;
      const vol = values.vol;
      const at = values.at ?? 0;
      const attack = values.attack ?? (keyword === 'noise' ? 0 : 0.01);
      const q = values.q ?? 1;
      const verb = values.verb ?? 0;

      if (keyword === 'notes') {
        const step = values.step ?? 0;
        const glide = values.glide ?? 1;
        for (const [noteIndex, note] of noteTokens.entries()) {
          const midi = parsePitch(note);
          if (midi === null) {
            errors.push(`line ${line}: unknown note '${note}'`);
            continue;
          }
          const from = midiToFreq(midi);
          const to = from * glide;
          if (from < 20 || from > 20000) {
            errors.push(`line ${line}: frequency must be from 20 to 20000 Hz, got ${note}`);
            continue;
          }
          if (to < 20 || to > 20000) {
            errors.push(`line ${line}: glided frequency must be from 20 to 20000 Hz, got ${to.toFixed(2)}`);
            continue;
          }
          current.layers.push({
            kind: 'tone',
            wave,
            from,
            to,
            at: at + noteIndex * step,
            dur,
            vol,
            attack,
            q,
            verb,
          });
        }
      } else if (range) {
        current.layers.push({
          kind: keyword === 'noise' ? 'noise' : 'tone',
          wave,
          filter,
          from: range[0],
          to: range[1],
          at,
          dur,
          vol,
          attack,
          q,
          verb,
        });
      }
      continue;
    }

    if (keyword === 'band') {
      if (!current) {
        errors.push(`line ${line}: band before any sfx`);
        continue;
      }
      sawLayer = true;
      const [, hertz, ...rest] = tokens;
      const from = Number(hertz);
      const points = rest.map((token) => token.split(':').map(Number) as [number, number]);
      if (!(from >= 20 && from <= 20000)) {
        errors.push(`line ${line}: band needs a frequency from 20 to 20000 Hz, got '${hertz ?? ''}'`);
      } else if (points.length < 2 || !points.every(([ms, level], i) =>
        rest[i].split(':').length === 2 && ms >= 0 && ms <= 5000 && level >= -120 && level <= 0 && (i === 0 || ms > points[i - 1][0]))) {
        errors.push(`line ${line}: band needs two or more <ms>:<dB>, in order, up to 5000 ms and from -120 to 0 dB`);
      } else {
        current.layers.push({
          kind: 'band', from, to: from, at: 0, dur: points[points.length - 1][0] / 1000, vol: 1, attack: 0, q: 1, verb: 0,
          points: points.map(([ms, level]) => [ms / 1000, level]),
        });
      }
      continue;
    }

    if (keyword === 'squash') {
      const level = Number(tokens[1]);
      if (!current) errors.push(`line ${line}: squash before any sfx`);
      else if (current.squash !== null) errors.push(`line ${line}: duplicate squash`);
      else if (tokens.length !== 2 || !(level >= -40 && level < 0)) errors.push(`line ${line}: squash needs a level from -40 to below 0 dB, got '${tokens.slice(1).join(' ')}'`);
      else current.squash = level;
      continue;
    }

    if (keyword === 'vary' || keyword === 'limit') {
      if (!current) {
        errors.push(`line ${line}: ${keyword} before any sfx`);
        continue;
      }
      const isVary = keyword === 'vary';
      if (isVary ? sawVary : sawLimit) {
        errors.push(`line ${line}: duplicate ${keyword}`);
        continue;
      }
      if (isVary) sawVary = true;
      else sawLimit = true;
      const { values } = parseOptions(
        tokens.slice(1),
        new Set(isVary ? ['pitch', 'vol'] : ['voices', 'gap']),
        line,
        errors,
        isVary ? { pitch: { min: 0, max: 50 }, vol: { min: 0, max: 50 } } : {},
      );
      if (isVary) {
        current.vary.pitch = values.pitch ?? 0;
        current.vary.vol = values.vol ?? 0;
      } else {
        current.voices = values.voices ?? 6;
        current.gap = values.gap ?? 0.015;
      }
      continue;
    }

    errors.push(`line ${line}: unknown keyword '${keyword}'`);
  }

  if (current && current.layers.length === 0 && !sawLayer) {
    errors.push(`line ${current.line}: sound '${current.name}' has no layers`);
  }
  if (current && errors.length > known) broken.add(current);
  if (!sawSound && !sawContent) errors.push('line 1: no sounds');
  for (const sound of sounds) {
    sound.length = sound.layers.reduce((max, layer) => Math.max(max, layer.at + layer.dur), 0);
  }

  if (errors.length > 0) return { ok: false, errors, bank: { sounds: sounds.filter((sound) => !broken.has(sound)) }, broken: [...broken].map((sound) => sound.name) };
  return { ok: true, bank: { sounds } };
}
