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
  /** Shakes the pitch of a tone, or the filter of a noise: how many times a second, from start to end, and how far. */
  wobble?: { from: number; to: number; semitones: number };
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

/** Whether a sound is rebuilt from a recording, as `isMeasured()` says of an instrument; the rest are written by hand. */
export function isMeasuredSound(sound: Pick<SfxSound, 'layers'>): boolean {
  return sound.layers.some((layer) => layer.kind === 'band');
}

export interface SfxBank {
  sounds: SfxSound[];
}

/** With mistakes, `bank` still holds the sounds that have none, so a game loses one sound, not all; `broken` names the rest. */
export type SfxParseResult = { ok: true; bank: SfxBank } | { ok: false; errors: string[]; bank: SfxBank; broken: string[] };

const WAVES = new Set<SfxWave>(['sine', 'triangle', 'square', 'sawtooth']);
const FILTERS = new Set<SfxFilter>(['lowpass', 'highpass', 'bandpass']);
const KEYWORDS = new Set(['tone', 'noise', 'notes', 'band', 'squash', 'vary', 'limit']);
const OWN_OPTIONS: Record<string, string[]> = { noise: ['q'], notes: ['step', 'glide'] };
const NAME_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;
const NUMBER_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

/** Reports a mistake on the line being read. */
type Fail = (message: string) => void;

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

/** Whether a frequency is one a layer may have. */
function isHeard(hertz: number): boolean {
  return hertz >= 20 && hertz <= 20000;
}

function parseFrequency(token: string): number | null {
  if (isNumber(token)) return Number(token);
  const midi = parsePitch(token);
  return midi === null ? null : midiToFreq(midi);
}

function inRange(value: number, rule: NumberRule): boolean {
  return value <= rule.max && (rule.strictMin ? value > rule.min : value >= rule.min) && (!rule.integer || Number.isInteger(value));
}

/** `<hz>:<semitones>` or `<hz>><hz>:<semitones>`. */
function parseWobble(value: string): SfxLayer['wobble'] {
  const [, from, to = from, depth] = /^([\d.]+)(?:>([\d.]+))?:([\d.]+)$/.exec(value) ?? [];
  const wobble = { from: Number(from), to: Number(to), semitones: Number(depth) };
  const isRate = (hertz: number): boolean => hertz >= 0.1 && hertz <= 2000;
  return isRate(wobble.from) && isRate(wobble.to) && wobble.semitones > 0 && wobble.semitones <= 24 ? wobble : undefined;
}

/** Validates every `key=value` token, rejecting unknown and duplicate keys. */
function parseOptions(
  tokens: string[],
  allowed: Set<string>,
  fail: Fail,
  overrides: Record<string, NumberRule> = {},
): { values: Record<string, number>; provided: Set<string>; wobble?: SfxLayer['wobble'] } {
  const values: Record<string, number> = {};
  const provided = new Set<string>();
  let wobble: SfxLayer['wobble'];
  for (const token of tokens) {
    const equals = token.indexOf('=');
    if (equals <= 0 || equals === token.length - 1) {
      fail(`unexpected token '${token}'`);
      continue;
    }
    const key = token.slice(0, equals);
    const raw = token.slice(equals + 1);
    if (!allowed.has(key)) {
      fail(`unknown option '${key}'`);
      continue;
    }
    if (provided.has(key)) {
      fail(`duplicate option '${key}'`);
      continue;
    }
    provided.add(key);
    if (key === 'wobble') {
      wobble = parseWobble(raw);
      if (!wobble) fail(`'wobble' needs <hz>:<semitones>, up to 2000 Hz and 24 semitones, got '${raw}'`);
      continue;
    }
    if (!isNumber(raw)) {
      fail(`'${key}' needs a number, got '${raw}'`);
      continue;
    }
    const value = Number(raw);
    const rule = overrides[key] ?? RULES[key];
    if (rule && !inRange(value, rule)) {
      const range = rule.integer ? `an integer from ${rule.min} to ${rule.max}` : `from ${rule.min} to ${rule.max}`;
      fail(`'${key}' must be ${range}, got ${raw}`);
      continue;
    }
    values[key] = value;
  }
  return { values, provided, wobble };
}

function parseRange(token: string, fail: Fail): [number, number] | null {
  const parts = token.split('>');
  if (parts.length > 2 || parts.some((part) => part === '')) {
    fail(`expected <freq> or <freq>><freq>, got '${token}'`);
    return null;
  }
  const from = parseFrequency(parts[0]);
  const to = parts.length === 2 ? parseFrequency(parts[1]) : from;
  if (from === null || to === null) {
    fail(`unknown frequency or note '${token}'`);
    return null;
  }
  const outside = [from, to].findIndex((hertz) => !isHeard(hertz));
  if (outside >= 0) {
    fail(`frequency must be from 20 to 20000 Hz, got ${parts[outside]}`);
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
  let sawContent = false;
  let sawLayer = false;
  /** The `vary` and `limit` lines the sound already has. */
  const once = new Set<string>();
  /** Marks the sound being read as broken if the last line added a mistake. */
  const checkErrors = (): void => {
    if (current && errors.length > known) broken.add(current);
    known = errors.length;
  };
  /** Ends the sound being read. */
  const finish = (): void => {
    if (current && !sawLayer) errors.push(`line ${current.line}: sound '${current.name}' has no layers`);
    checkErrors();
  };

  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = index + 1;
    const fail: Fail = (message) => errors.push(`line ${line}: ${message}`);
    checkErrors();
    const content = raw.trimStart();
    if (content === '' || content.startsWith('#')) continue;
    sawContent = true;
    const tokens = content.trim().split(/\s+/);
    if (tokens.some((token) => token.startsWith('#'))) {
      fail("'#' starts a comment only at the beginning of a line");
      continue;
    }
    const keyword = tokens[0];

    if (keyword === 'sfx') {
      finish();
      const name = tokens[1];
      const problem = tokens.length !== 2 ? "expected 'sfx <name>'"
        : !NAME_PATTERN.test(name) ? `invalid sound name '${name}'`
        : names.has(name) ? `duplicate sound name '${name}'` : '';
      if (problem) {
        fail(problem);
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
      once.clear();
      sawLayer = false;
      continue;
    }

    if (!KEYWORDS.has(keyword)) {
      fail(`unknown keyword '${keyword}'`);
      continue;
    }
    if (!current) {
      fail(`${keyword} before any sfx`);
      continue;
    }

    if (keyword === 'tone' || keyword === 'noise' || keyword === 'notes') {
      sawLayer = true;
      const start = keyword === 'notes' ? 2 : 3;
      if (tokens.length < start) {
        fail(`expected '<${keyword === 'tone' ? 'wave> <freq>' : keyword === 'noise' ? 'filter> <freq>' : 'wave> <note>...'}'`);
        continue;
      }
      let wave: SfxWave | undefined;
      let filter: SfxFilter | undefined;
      let range: [number, number] | null = null;
      const noteTokens: string[] = [];
      let optionStart = tokens.length;

      if (keyword === 'noise') {
        filter = tokens[1] as SfxFilter;
        if (!FILTERS.has(filter)) {
          fail(`unknown filter '${filter}'`);
          continue;
        }
      } else {
        wave = tokens[1] as SfxWave;
        if (!WAVES.has(wave)) {
          fail(`unknown wave '${wave}'`);
          continue;
        }
      }

      if (keyword === 'notes') {
        const options = tokens.findIndex((token) => token.includes('='));
        if (options >= 0) optionStart = options;
        noteTokens.push(...tokens.slice(2, optionStart));
        if (noteTokens.length === 0) {
          fail('notes needs at least one note');
          continue;
        }
      } else {
        range = parseRange(tokens[2], fail);
        if (!range) continue;
        if (tokens[3] && !tokens[3].includes('=')) {
          fail(`unexpected token '${tokens[3]}'`);
          continue;
        }
        optionStart = 3;
      }

      const allowed = new Set(['dur', 'vol', 'at', 'attack', 'verb', 'wobble', ...(OWN_OPTIONS[keyword] ?? [])]);
      const { values, provided, wobble } = parseOptions(tokens.slice(optionStart), allowed, fail);
      const missing = ['dur', 'vol'].filter((key) => !provided.has(key));
      if (missing.length > 0) {
        fail(`missing required option '${missing[0]}'`);
        continue;
      }
      if (values.dur === undefined || values.vol === undefined) continue;
      const { dur, vol, at = 0, attack = keyword === 'noise' ? 0 : 0.01, q = 1, verb = 0, step = 0, glide = 1 } = values;
      const shape = { wave, filter, dur, vol, attack, q, verb, wobble };

      if (keyword === 'notes') {
        for (const [noteIndex, note] of noteTokens.entries()) {
          const midi = parsePitch(note);
          if (midi === null) {
            fail(`unknown note '${note}'`);
            continue;
          }
          const from = midiToFreq(midi);
          const to = from * glide;
          if (![from, to].every(isHeard)) {
            fail(`frequency must be from 20 to 20000 Hz, got ${isHeard(from) ? to.toFixed(2) : note}`);
            continue;
          }
          current.layers.push({ ...shape, kind: 'tone', from, to, at: at + noteIndex * step });
        }
      } else if (range) {
        current.layers.push({ ...shape, kind: keyword, from: range[0], to: range[1], at });
      }
      continue;
    }

    if (keyword === 'band') {
      sawLayer = true;
      const [, hertz, ...rest] = tokens;
      const from = Number(hertz);
      const points = rest.map((token) => token.split(':').map(Number) as [number, number]);
      if (!isHeard(from)) {
        fail(`band needs a frequency from 20 to 20000 Hz, got '${hertz ?? ''}'`);
      } else if (points.length < 2 || !points.every(([ms, level], i) =>
        rest[i].split(':').length === 2 && ms >= 0 && ms <= 5000 && level >= -120 && level <= 0 && (i === 0 || ms > points[i - 1][0]))) {
        fail('band needs two or more <ms>:<dB>, in order, up to 5000 ms and from -120 to 0 dB');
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
      if (current.squash !== null) fail('duplicate squash');
      else if (tokens.length !== 2 || !(level >= -40 && level < 0)) fail(`squash needs a level from -40 to below 0 dB, got '${tokens.slice(1).join(' ')}'`);
      else current.squash = level;
      continue;
    }

    if (keyword === 'vary' || keyword === 'limit') {
      if (once.has(keyword)) {
        fail(`duplicate ${keyword}`);
        continue;
      }
      once.add(keyword);
      if (keyword === 'vary') {
        const { values } = parseOptions(tokens.slice(1), new Set(['pitch', 'vol']), fail, { vol: RULES.pitch });
        Object.assign(current.vary, values);
      } else {
        Object.assign(current, parseOptions(tokens.slice(1), new Set(['voices', 'gap']), fail).values);
      }
      continue;
    }
  }

  finish();
  if (!sawContent) errors.push('line 1: no sounds');
  for (const sound of sounds) {
    sound.length = sound.layers.reduce((max, layer) => Math.max(max, layer.at + layer.dur), 0);
  }

  if (errors.length > 0) return { ok: false, errors, bank: { sounds: sounds.filter((sound) => !broken.has(sound)) }, broken: [...broken].map((sound) => sound.name) };
  return { ok: true, bank: { sounds } };
}
