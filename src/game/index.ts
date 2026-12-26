/**
 * `toneweft/game`: music and sound effects for a game, in one class. See docs/games.md.
 *
 * It stays small because it plays finished audio: the synth is loaded only for a song that has not been
 * baked. tests/game-bundle.test.mjs holds it to its size and to this list of exports.
 */
export { GameAudio } from './game-audio';
export type { GameAudioOptions, GameMusicOptions, GameSfxOptions } from './game-audio';
