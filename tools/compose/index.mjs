// `toneweft/compose`: what a script needs to write a `.song` file, the same for a music app and a game. It runs on the
// developer's machine only, so it adds nothing to what a player downloads. How to use it:
// skills/toneweft/references/composing.md.
export * from './score.mjs';
export * from './arranger.mjs';
export { quantise, readMidi, splitVoices, writeBars } from './midi.mjs';
