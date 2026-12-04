# Toneweft: lighter live playback (shared chorus, reverb cap, optional meters)

## Goal

Measured in a game (Emberswarm), live music costs about 24% of a CPU core; about 7% is one choir
track whose `chorus` patch builds a full chorus (2 modulated delays, LFO, 4 panners, 11 nodes) for
every note, and about 7% is the engine's fixed chain (a long convolution reverb plus two analysers).
Make playback lighter without changing the score format or the default sound more than needed:
1. Chorus patches share **one chorus per track** instead of one per note.
2. A new `EngineOptions.reverbMaxSeconds` caps the convolution impulse length (default: no cap, so
   existing users sound the same).
3. A new `EngineOptions.meters` (default `true`) lets a host skip the splitter and analysers.
Read `AGENTS.md` first.

## Files to touch

- `src/audio/voices.ts` — `playSynth` gains an optional shared-chorus input; `chorusStage` is
  reused to build a persistent per-track chorus.
- `src/audio/engine.ts` — per-channel shared chorus, `reverbMaxSeconds`, `meters`.
- Tests under the existing vitest setup (new file `src/audio/engine-options.test.ts` or next to
  existing tests, following their style).
- `README.md` and `AGENTS.md` — document the two options and the shared chorus.

## Steps

1. `npm ci`. Read `AGENTS.md`, `src/audio/voices.ts`, `src/audio/engine.ts`, `src/audio/patches.ts`,
   and the existing tests (find them with `git ls-files '*.test.ts'`).
2. **Shared chorus.**
   - `playSynth(kit, patch, midi, time, duration, gain, out, bends = [], velocity = 127, chorusIn?: AudioNode)`:
     when `patch.chorus` is set **and** `chorusIn` is given, connect the voice's envelope output to
     `chorusIn` and do not build a per-voice `chorusStage`. Without `chorusIn`, behaviour is exactly as
     today (so `Sfx` and any other caller are unchanged).
   - Export a function `createChorus(ctx, settings, out): { input: AudioNode; nodes: AudioNode[]; lfo: OscillatorNode }`
     that builds the same graph `chorusStage` builds today (same dry/wet/makeup gains, same panning,
     same LFO), with `input` as a `GainNode` and the LFO started immediately. Make `chorusStage` use
     it so the two can never drift apart.
   - In `Engine`, each channel gets an optional `chorus` entry, created on first use in
     `scheduleNote` when the resolved patch has `chorus`: `createChorus(ctx, patch.chorus, channel.gain)`,
     keyed by the chorus settings (`rate`, `depth`, `mix`). If the resolved patch's chorus settings
     differ from the stored key (a style change), build a new one and stop/disconnect the old one
     (its LFO is stopped after a 2 s tail so ringing notes are not cut). Pass `channel.chorus.input`
     as `chorusIn` to `playSynth`. Register all chorus nodes for `dispose()`; stop the LFOs in
     `dispose()` and when channels are rebuilt (`load`).
3. **Reverb cap.** `EngineOptions.reverbMaxSeconds?: number` (default `Infinity`). The impulse used
   in `applyStyleFx` is `reverbImpulse(Math.min(fx.reverbSeconds, this.reverbMaxSeconds))`; the
   impulse cache key is the capped length. Same decay shape as today.
4. **Meters.** `EngineOptions.meters?: boolean` (default `true`). When `false`, the splitter and both
   analysers are not created or connected, and the method that reads them (the one using `rms()`)
   returns `[0, 0]`.
5. Tests (vitest, no real audio device; if the existing tests use a fake/mock `AudioContext`, reuse
   it; otherwise add a minimal fake that records `create*` calls and `connect` targets):
   - `shared chorus`: scheduling 8 notes of a chorus patch on one track creates exactly one chorus
     (one LFO oscillator for chorus, two `DelayNode`s for chorus) instead of eight; a non-chorus patch
     creates none.
   - `playSynth without chorusIn` still builds a per-voice chorus (unchanged path).
   - `reverbMaxSeconds`: with `reverbMaxSeconds: 1.5` and a style whose `reverbSeconds` is 2.8, the
     convolver buffer length is `round(1.5 × sampleRate)`; with no option it is the full 2.8 s.
   - `meters: false` creates no `AnalyserNode` and the meter method returns `[0, 0]`.
6. Docs: README (EngineOptions section) and AGENTS.md: the two options, and that chorus patches
   share one chorus per track in the engine (per-voice only when `playSynth` is called without
   `chorusIn`).

## Acceptance

1. `npm ci` exits 0.
2. `npm run typecheck` exits 0.
3. `npm test` exits 0, including the four new tests.
4. `npm run build` exits 0.
5. `npm run check:songs` exits 0.
6. `git status --short` lists only files from Files to touch (plus `.handoff/`).

## Parallel work

None — do it sequentially.

## Constraints

- Do not commit, push, or switch branches.
- No change to the song or sfx formats, to any instrument/patch values, or to default output when
  neither option is passed — except that chorus patches now share a per-track chorus.
- The only checks to run are the Acceptance commands. If something outside Acceptance fails, note
  it in the report and finish.

## Out of scope

- Algorithmic reverb, voice limits, changes to `Sfx`, audition UI.

## If blocked

Stop and report what failed, with the command output.
