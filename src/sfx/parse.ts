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
  /** Falls to this share of `vol` in `decay` seconds after the attack; 1 and 0 for no fall. */
  sustain: number;
  decay: number;
  /** Seconds at that level, before it dies away. */
  hold: number;
  q: number;
  verb: number;
  /** Shakes the pitch of a tone, or the filter of a noise: how many times a second, from start to end, and how far. */
  wobble?: { from: number; to: number; semitones: number };
  /** A tone's low-pass filter: its cutoff at the start and at the end. */
  lowpass?: Range;
  /** Seconds the filter takes to get from its first cutoff to its last; the whole layer by default. */
  sweep?: number;
  /** Distortion, 0 to 1. */
  drive: number;
  /** A sine at `ratio` times a tone's pitch that shakes it `from` times its own frequency, and `to` at the end. */
  fm?: { ratio: number; from: number; to: number };
  /** A `band` layer's level over time: seconds from its start, and dB of full scale. */
  points?: [seconds: number, level: number][];
}

/** A kind of sound, such as attacks, with the rules all its sounds share. */
export interface SfxType {
  name: string;
  /** How many of its sounds may be heard at once. */
  voices: number;
  /** How far every other sound drops while one of these plays, in dB; 0 for not at all. */
  duck: number;
}

export interface SfxSound {
  name: string;
  /** The name of its `SfxType`, if it has one. */
  type?: string;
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
  types: SfxType[];
  sounds: SfxSound[];
}

/** With mistakes, `bank` still holds the sounds that have none, so a game loses one sound, not all; `broken` names the rest. */
export type SfxParseResult = { ok: true; bank: SfxBank } | { ok: false; errors: string[]; bank: SfxBank; broken: string[] };

const WAVES = new Set<string>(['sine', 'triangle', 'square', 'sawtooth']);
const FILTERS = new Set<string>(['lowpass', 'highpass', 'bandpass']);
const KEYWORDS = new Set(['tone', 'noise', 'notes', 'band', 'squash', 'vary', 'limit']);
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
  hold: { min: 0, max: 5 },
  q: { min: 0.0001, max: 30 },
  verb: { min: 0, max: 1 },
  step: { min: 0, max: 2 },
  glide: { min: 0.05, max: 20 },
  pitch: { min: 0, max: 50 },
  voices: { min: 1, max: 32, integer: true },
  gap: { min: 0, max: 2 },
  duck: { min: 0, max: 40 },
  decay: { min: 0, max: 5, strictMin: true },
  sustain: { min: 0, max: 1, strictMin: true },
  sweep: { min: 0, max: 5, strictMin: true },
  drive: { min: 0, max: 1 },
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

/** `<ratio>:<index>` or `<ratio>:<index>><index>`. */
function parseFm(value: string): SfxLayer['fm'] {
  const [, ratio, from, to = from] = /^([\d.]+):([\d.]+)(?:>([\d.]+))?$/.exec(value) ?? [];
  const fm = { ratio: Number(ratio), from: Number(from), to: Number(to) };
  return fm.ratio >= 0.05 && fm.ratio <= 20 && fm.from > 0 && fm.from <= 20 && fm.to >= 0 && fm.to <= 20 ? fm : undefined;
}

/** Validates every `key=value` token, rejecting unknown and duplicate keys. */
function parseOptions(
  tokens: string[],
  allowed: Set<string>,
  fail: Fail,
  overrides: Record<string, NumberRule> = {},
): { values: Record<string, number>; provided: Set<string>; wobble?: SfxLayer['wobble']; lowpass?: SfxLayer['lowpass']; fm?: SfxLayer['fm'] } {
  const values: Record<string, number> = {};
  const provided = new Set<string>();
  let wobble: SfxLayer['wobble'];
  let lowpass: SfxLayer['lowpass'];
  let fm: SfxLayer['fm'];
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
    if (key === 'fm') {
      fm = parseFm(raw);
      if (!fm) fail(`'fm' needs <ratio>:<index> or <ratio>:<index>><index>, a ratio from 0.05 to 20 and an index up to 20, got '${raw}'`);
      continue;
    }
    if (key === 'lowpass') {
      lowpass = parseRange(raw, fail) ?? undefined;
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
  return { values, provided, wobble, lowpass, fm };
}

export interface Range {
  from: number;
  to: number;
}

function parseRange(token: string, fail: Fail): Range | null {
  const parts = token.split('>');
  if (parts.length > 2 || parts.includes('')) {
    fail(`expected <freq> or <freq>><freq>, got '${token}'`);
    return null;
  }
  const [from, to = from] = parts.map(parseFrequency);
  if (from === null || to === null) {
    fail(`unknown frequency or note '${token}'`);
    return null;
  }
  if (!isHeard(from) || !isHeard(to)) {
    fail(`frequency must be from 20 to 20000 Hz, got ${isHeard(from) ? parts[1] : parts[0]}`);
    return null;
  }
  return { from, to };
}

export function parseSfx(text: string): SfxParseResult {
  const errors: string[] = [];
  const types: SfxType[] = [];
  const sounds: SfxSound[] = [];
  const names = new Set<string>();
  const broken = new Set<SfxSound>();
  let current: SfxSound | null = null;
  let sawContent = false;
  let sawLayer = false;
  /** The `squash`, `vary` and `limit` lines the sound already has. */
  const once = new Set<string>();
  /** Reports a mistake, and marks the sound being read as broken. */
  const report = (line: number, message: string): void => {
    errors.push(`line ${line}: ${message}`);
    if (current) broken.add(current);
  };
  /** Ends the sound being read. */
  const finish = (): void => {
    if (current && !sawLayer) report(current.line, `sound '${current.name}' has no layers`);
    current = null;
  };

  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = index + 1;
    const fail: Fail = (message) => report(line, message);
    const content = raw.trimStart();
    if (content === '' || content.startsWith('#')) continue;
    sawContent = true;
    const tokens = content.trim().split(/\s+/);
    if (tokens.some((token) => token.startsWith('#'))) {
      fail("'#' starts a comment only at the beginning of a line");
      continue;
    }
    const keyword = tokens[0];

    if (keyword === 'type') {
      finish();
      const [, name = '', ...options] = tokens;
      if (!NAME_PATTERN.test(name)) fail("expected 'type <name> [voices=<n>] [duck=<dB>]'");
      else if (types.some((type) => type.name === name)) fail(`duplicate type '${name}'`);
      else types.push({ name, voices: 32, duck: 0, ...parseOptions(options, new Set(['voices', 'duck']), fail).values });
      continue;
    }

    if (keyword === 'sfx') {
      finish();
      const [, name, option] = tokens;
      const type = option?.startsWith('type=') ? option.slice(5) : undefined;
      const problem = tokens.length !== (type === undefined ? 2 : 3) ? "expected 'sfx <name> [type=<type>]'"
        : !NAME_PATTERN.test(name) ? `invalid sound name '${name}'`
        : names.has(name) ? `duplicate sound name '${name}'` : '';
      if (problem) {
        fail(problem);
        continue;
      }
      names.add(name);
      current = {
        name,
        type,
        line,
        layers: [],
        vary: { pitch: 0, vol: 0 },
        squash: null,
        voices: 6,
        gap: 0.015,
        length: 0,
      };
      sounds.push(current);
      if (type !== undefined && !types.some((known) => known.name === type)) fail(`no type '${type}' above this line`);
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
      const isNoise = keyword === 'noise';
      const shapeName = isNoise ? 'filter' : 'wave';
      const isNotes = keyword === 'notes';
      const [, sort, pitch] = tokens;
      if (tokens.length < (isNotes ? 2 : 3)) {
        fail(`expected '<${shapeName}> <${isNotes ? 'note>...' : 'freq>'}'`);
        continue;
      }
      if (!(isNoise ? FILTERS : WAVES).has(sort)) {
        fail(`unknown ${shapeName} '${sort}'`);
        continue;
      }
      let range: Range | null = null;
      let optionStart = 3;
      if (isNotes) {
        optionStart = tokens.findIndex((token) => token.includes('='));
        if (optionStart < 0) optionStart = tokens.length;
        if (optionStart < 3) {
          fail('notes needs at least one note');
          continue;
        }
      } else {
        range = parseRange(pitch, fail);
        if (!range) continue;
      }

      const allowed = new Set(['dur', 'vol', 'at', 'attack', 'hold', 'decay', 'sustain', 'drive', 'verb', 'wobble', ...(isNoise ? [] : ['lowpass', 'fm']), ...(isNotes ? ['step', 'glide'] : [])]);
      // `q` and `sweep` shape a filter, so a tone needs one to have them.
      if (isNoise || content.includes(' lowpass=')) allowed.add('q').add('sweep');
      const { values, provided, wobble, lowpass, fm } = parseOptions(tokens.slice(optionStart), allowed, fail);
      const missing = ['dur', 'vol'].find((key) => !provided.has(key));
      if (missing) fail(`missing required option '${missing}'`);
      if (values.dur === undefined || values.vol === undefined) continue;
      const { dur, vol, at = 0, attack = isNoise ? 0 : 0.01, hold = 0, decay = 0, sustain = 1, sweep, drive = 0, q = 1, verb = 0, step = 0, glide = 1 } = values;
      if (provided.has('decay') !== provided.has('sustain')) {
        fail("'decay' and 'sustain' go together: how long the fall takes, and the level it ends at");
        continue;
      }
      if (hold + decay > 0 && attack + decay + hold >= dur) {
        fail(`'${hold > 0 ? 'hold' : 'decay'}' must end before 'dur'`);
        continue;
      }
      const shape = { [shapeName]: sort, dur, vol, attack, decay, sustain, hold, sweep, drive, q, verb, wobble, lowpass, fm };

      if (isNotes) {
        for (const [noteIndex, note] of tokens.slice(2, optionStart).entries()) {
          const midi = parsePitch(note);
          if (midi === null) {
            fail(`unknown note '${note}'`);
            continue;
          }
          const from = midiToFreq(midi);
          const to = from * glide;
          if (!isHeard(from) || !isHeard(to)) {
            fail(`frequency must be from 20 to 20000 Hz, got ${isHeard(from) ? to.toFixed(2) : note}`);
            continue;
          }
          current.layers.push({ ...shape, kind: 'tone', from, to, at: at + noteIndex * step });
        }
      } else if (range) {
        current.layers.push({ ...shape, kind: keyword, ...range, at });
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
          kind: 'band', from, to: from, at: 0, dur: points[points.length - 1][0] / 1000, vol: 1, attack: 0, decay: 0, sustain: 1, hold: 0, drive: 0, q: 1, verb: 0,
          points: points.map(([ms, level]) => [ms / 1000, level]),
        });
      }
      continue;
    }

    if (once.has(keyword)) {
      fail(`duplicate ${keyword}`);
      continue;
    }
    once.add(keyword);
    if (keyword === 'squash') {
      const level = Number(tokens[1]);
      if (tokens.length !== 2 || !(level >= -40 && level < 0)) fail(`squash needs a level from -40 to below 0 dB, got '${tokens.slice(1).join(' ')}'`);
      else current.squash = level;
    } else if (keyword === 'vary') {
      Object.assign(current.vary, parseOptions(tokens.slice(1), new Set(['pitch', 'vol']), fail, { vol: RULES.pitch }).values);
    } else {
      Object.assign(current, parseOptions(tokens.slice(1), new Set(['voices', 'gap']), fail).values);
    }
  }

  finish();
  if (!sawContent) errors.push('line 1: no sounds');
  for (const sound of sounds) {
    sound.length = sound.layers.reduce((max, layer) => Math.max(max, layer.at + layer.dur), 0);
  }

  if (errors.length > 0) return { ok: false, errors, bank: { types, sounds: sounds.filter((sound) => !broken.has(sound)) }, broken: [...broken].map((sound) => sound.name) };
  return { ok: true, bank: { types, sounds } };
}
