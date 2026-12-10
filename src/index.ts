/**
 * Toneweft is a small Web Audio music engine: parse a text score, play it with a
 * style's instruments, or render it offline.
 *
 * The radio-facing library loader and UI are intentionally not part of this package.
 */

export * from './music/chords';
export * from './music/cue';
export * from './music/pitch';
export * from './music/roles';
export * from './music/song';
export * from './music/timing';
export * from './sfx/parse';

export { Engine, createMasterChain, renderSong } from './audio/engine';
export type { MasterChain } from './audio/engine';
export { BAKE_QUALITIES, bakeCue, resolveBakeQuality } from './audio/bake';
export type { BakeOptions, BakeQuality, BakeQualitySettings, BakedCue, BakedPart } from './audio/bake';
export { BakedPlayer } from './audio/baked-player';
export type { BakedPlayOptions, BakedPlayerOptions, BakedStopOptions } from './audio/baked-player';
export { PATCH_LOUDNESS } from './audio/patch-levels';
export { volumeForLoudness } from './audio/loudness';
export { Sfx } from './audio/sfx';
export type { SfxBakeOptions, SfxOptions, SfxPlayOptions } from './audio/sfx';
export type { EngineOptions } from './audio/engine';
export { createVoiceKit, playDrum, playSynth } from './audio/voices';
export type { Voice, VoiceKit } from './audio/voices';
export {
  BASSES,
  FAMILIES,
  INSTRUMENTS,
  KEYS,
  KITS,
  LEADS,
  PADS,
} from './audio/instruments';
export {
  BANK_PREFIX,
  STYLE_DEFS,
  bankId,
  patchKey,
  resolvePatch,
  trackVolume,
  withBankInstruments,
} from './audio/styles';
export type { StyleDef } from './audio/styles';
export { DEFAULT_CLAP, DEFAULT_TOMS, VOWELS, drums, env, kitClap, kitToms, osc, synth } from './audio/patches';
export type { DrumKit, Formant, Osc, Patch, SynthPatch, Wave } from './audio/patches';
export * from './audio/curves';
export { STRING_SECONDS, pluckSamples } from './audio/strings';
export { DEFAULT_PIANO, OUTER_STRING_LEVEL, PIANO_MAX_SECONDS, packPianoModel, partialHz, partialRatio, pianoAnchorAt, pianoSamples, pianoStrings, pianoVelocityStep, stringShare, unpackPianoModel } from './audio/piano';
export type { PackedPianoAnchor, PackedPianoModel, PianoAnchor, PianoModel, PianoPartial } from './audio/piano';
export { GLOCKENSPIEL_PIANO } from './audio/piano-models/glockenspiel';
export { MARIMBA_PIANO } from './audio/piano-models/marimba';
export { VIBRAPHONE_PIANO } from './audio/piano-models/vibraphone';
export { XYLOPHONE_PIANO } from './audio/piano-models/xylophone';
export { CLASSICAL_GUITAR_PIANO } from './audio/piano-models/classical-guitar';
export { CONCERT_HARP_PIANO } from './audio/piano-models/concert-harp';
export { TUBULAR_BELLS_PIANO } from './audio/piano-models/tubular-bells';
export { SALAMANDER_PIANO } from './audio/piano-models/salamander';
export { PIZZICATO_PIANO } from './audio/piano-models/pizzicato';
export { DOUBLE_BASS_PIANO } from './audio/piano-models/double-bass';
export { encodeWav } from './audio/wav';
