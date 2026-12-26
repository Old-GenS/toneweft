/**
 * Toneweft is a small Web Audio music engine: parse a text score, play it with a
 * style's instruments, or render it offline.
 *
 * The radio-facing library loader and UI are intentionally not part of this package.
 */

export * from './music/chords';
export * from './music/cue';
export { DURATIONS, durationText, splitDuration } from './music/durations';
export * from './music/pitch';
export * from './music/roles';
export * from './music/song';
export * from './music/timing';
export * from './sfx/parse';
export { STARTER_SFX } from './sfx/starter';

export { Engine, createMasterChain, renderSong } from './audio/engine';
export type { MasterChain } from './audio/engine';
export { BAKE_QUALITIES, bakeCue, resolveBakeQuality } from './audio/bake';
export type { BakeOptions, BakeQuality, BakeQualitySettings, BakedCue, BakedPart } from './audio/bake';
export { loadBakedCue, readBakedManifest } from './audio/baked-files';
export type { BakedFilesPart, BakedManifest, LoadBakedCueOptions } from './audio/baked-files';
export { BakedPlayer } from './audio/baked-player';
export type { BakedPlayOptions, BakedPlayerOptions, BakedStopOptions } from './audio/baked-player';
export { AUDITION_PHRASES, instrumentCatalog } from './audio/catalog';
export type { CatalogEntry, Family, InstrumentUse } from './audio/catalog';
export { GameAudio } from './audio/game-audio';
export type { GameAudioOptions, GameMusicOptions, GameSfxOptions, GameTheme } from './audio/game-audio';
export { PATCH_LOUDNESS } from './audio/patch-levels';
export { volumeForLoudness } from './audio/loudness';
export { Sfx } from './audio/sfx';
export type { SfxBakeOptions, SfxOptions, SfxPlayOptions } from './audio/sfx';
export type { EngineOptions } from './audio/engine';
export { createVoiceKit, OSCILLATOR_BUDGET, playDrum, playSynth } from './audio/voices';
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
export { DEFAULT_CLAP, DEFAULT_COWBELL, DEFAULT_TOMS, VOWELS, drums, env, isMeasured, kitClap, kitCowbell, kitToms, measuredPart, osc, patchOctave, synth } from './audio/patches';
export type { DrumKit, Formant, MeasuredPart, Osc, Patch, PatchSource, SynthPatch, Wave } from './audio/patches';
export { patchLoad } from './audio/load';
export * from './audio/curves';
export { STRING_SECONDS, pluckSamples } from './audio/strings';
export { DEFAULT_PIANO, OUTER_STRING_LEVEL, MEASURED_MAX_SECONDS, packMeasuredModel, partialHz, partialRatio, measuredAnchorAt, measuredOscillatorCount, measuredSamples, pianoStrings, measuredVelocityStep, stringShare, unpackMeasuredModel } from './audio/measured';
export type { PackedMeasuredAnchor, PackedMeasuredModel, MeasuredAnchor, MeasuredModel, MeasuredPartial } from './audio/measured';
export { GLOCKENSPIEL_MODEL } from './audio/measured-models/glockenspiel';
export { MARIMBA_MODEL } from './audio/measured-models/marimba';
export { VIBRAPHONE_MODEL } from './audio/measured-models/vibraphone';
export { XYLOPHONE_MODEL } from './audio/measured-models/xylophone';
export { CLASSICAL_GUITAR_MODEL } from './audio/measured-models/classical-guitar';
export { CONCERT_HARP_MODEL } from './audio/measured-models/concert-harp';
export { TUBULAR_BELLS_MODEL } from './audio/measured-models/tubular-bells';
export { SALAMANDER_MODEL } from './audio/measured-models/salamander';
export { PIZZICATO_MODEL } from './audio/measured-models/pizzicato';
export { DOUBLE_BASS_MODEL } from './audio/measured-models/double-bass';
export { STEEL_GUITAR_MODEL } from './audio/measured-models/steel-guitar';
export { CLEAN_ELECTRIC_GUITAR_MODEL } from './audio/measured-models/clean-electric-guitar';
export { ELECTRIC_BASS_MODEL } from './audio/measured-models/electric-bass';
export { ELECTRIC_PIANO_MODEL } from './audio/measured-models/electric-piano';
export { CELESTA_MODEL } from './audio/measured-models/celesta';
export { MUSIC_BOX_MODEL } from './audio/measured-models/music-box';
// Names from before 0.4.0, when the measured models were all called pianos. Deprecated: use the
// Measured* names above.
export {
  /** @deprecated Use MEASURED_MAX_SECONDS. */ MEASURED_MAX_SECONDS as PIANO_MAX_SECONDS,
  /** @deprecated Use packMeasuredModel. */ packMeasuredModel as packPianoModel,
  /** @deprecated Use measuredAnchorAt. */ measuredAnchorAt as pianoAnchorAt,
  /** @deprecated Use measuredSamples. */ measuredSamples as pianoSamples,
  /** @deprecated Use measuredVelocityStep. */ measuredVelocityStep as pianoVelocityStep,
  /** @deprecated Use unpackMeasuredModel. */ unpackMeasuredModel as unpackPianoModel,
} from './audio/measured';
export type {
  /** @deprecated Use PackedMeasuredAnchor. */ PackedMeasuredAnchor as PackedPianoAnchor,
  /** @deprecated Use PackedMeasuredModel. */ PackedMeasuredModel as PackedPianoModel,
  /** @deprecated Use MeasuredAnchor. */ MeasuredAnchor as PianoAnchor,
  /** @deprecated Use MeasuredModel. */ MeasuredModel as PianoModel,
  /** @deprecated Use MeasuredPartial. */ MeasuredPartial as PianoPartial,
} from './audio/measured';
export { /** @deprecated Use GLOCKENSPIEL_MODEL. */ GLOCKENSPIEL_MODEL as GLOCKENSPIEL_PIANO } from './audio/measured-models/glockenspiel';
export { /** @deprecated Use MARIMBA_MODEL. */ MARIMBA_MODEL as MARIMBA_PIANO } from './audio/measured-models/marimba';
export { /** @deprecated Use VIBRAPHONE_MODEL. */ VIBRAPHONE_MODEL as VIBRAPHONE_PIANO } from './audio/measured-models/vibraphone';
export { /** @deprecated Use XYLOPHONE_MODEL. */ XYLOPHONE_MODEL as XYLOPHONE_PIANO } from './audio/measured-models/xylophone';
export { /** @deprecated Use CLASSICAL_GUITAR_MODEL. */ CLASSICAL_GUITAR_MODEL as CLASSICAL_GUITAR_PIANO } from './audio/measured-models/classical-guitar';
export { /** @deprecated Use CONCERT_HARP_MODEL. */ CONCERT_HARP_MODEL as CONCERT_HARP_PIANO } from './audio/measured-models/concert-harp';
export { /** @deprecated Use TUBULAR_BELLS_MODEL. */ TUBULAR_BELLS_MODEL as TUBULAR_BELLS_PIANO } from './audio/measured-models/tubular-bells';
export { /** @deprecated Use SALAMANDER_MODEL. */ SALAMANDER_MODEL as SALAMANDER_PIANO } from './audio/measured-models/salamander';
export { /** @deprecated Use PIZZICATO_MODEL. */ PIZZICATO_MODEL as PIZZICATO_PIANO } from './audio/measured-models/pizzicato';
export { /** @deprecated Use DOUBLE_BASS_MODEL. */ DOUBLE_BASS_MODEL as DOUBLE_BASS_PIANO } from './audio/measured-models/double-bass';
export { encodeWav } from './audio/wav';
