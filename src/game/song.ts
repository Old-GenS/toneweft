// What GameAudio needs from a song, whether it plays from baked files or live.

/** How long a sound or song that is cut takes to go quiet, so it doesn't click. */
export const CUT_FADE = 0.03;

export interface GameSong {
  /** Where the sound comes from: files made by `toneweft bake`, or the synth. */
  readonly source: 'files' | 'live';
  readonly layers: readonly string[];
  /** The song's sound; GameAudio connects it. */
  readonly output: AudioNode;
  /** Plays from the top, looping until `stop()`. Returns the context time of the first bar. */
  start(): number;
  fadeLayer(layer: string, level: number, seconds: number): void;
  /** Stops at once; GameAudio fades the song out first. */
  stop(): void;
  dispose(): void;
}
