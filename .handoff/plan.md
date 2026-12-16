## Goal

Play each measured-instrument note through one AudioWorkletNode instead of an OscillatorNode per
partial plus two GainNodes per partial plus a noise source, IIR filter and gain for the knock. The
sound must stay the same (same partial frequencies, levels, two-stage fades, 2 ms rise, knock);
the node count per measured note drops from about 70 to 1, so the audio thread does far less work.
Contexts without `audioWorklet` (or before the module has loaded) keep the current oscillator path.

## Files to touch

- `src/audio/measured-worklet.ts` (new: the processor source as a string, and the loader)
- `src/audio/voices.ts` (use the worklet node for measured notes when ready)
- `src/audio/engine.ts` (`Engine.ready()`; `renderSong` and other offline renders await it)
- `tools/browser/measured-cpu.mjs` (new: render time and sound comparison, worklet vs oscillators)
- `package.json` (script `check:measured-cpu`)
- `tests/measured-worklet.test.ts` (new)
- `docs/measured-instruments.md`, `AGENTS.md` (short notes)
- `.handoff/report.md`

## Steps

1. Run `npm ci`. Append the outcome to `.handoff/report.md`.

2. Create `src/audio/measured-worklet.ts`:
   - Export `MEASURED_PROCESSOR = 'toneweft-measured-note'` and `MEASURED_WORKLET_SOURCE`, a string
     holding the full JavaScript source of an `AudioWorkletProcessor` registered under that name.
     It must be plain JavaScript (no imports), because it is loaded from a Blob URL.
   - The processor receives in `processorOptions`: `start` (context seconds), `end` (context
     seconds), `rise` (seconds, 0.002), `partials` (array of `{ hz, early, late, earlyDecay,
     lateDecay }`, exactly the `MeasuredVoice.oscillators` entries), `knock` (`{ level, hz, decay,
     seed }` or null), `sampleRate`.
   - It has one AudioParam `detune` (cents, default 0, a-rate not required: k-rate per 128-sample
     block is fine) applied to every partial's frequency, so bends and vibrato work as they do now
     on `osc.detune`.
   - Per sample, for each partial: a sine at `hz · 2^(detune/1200)` starting at phase 0 at `start`
     (the oscillator path's phase), times `early·e1 + late·e2`, where e1 and e2 start at 1 after the
     rise and each fall by `exp(-ln(1000) / (decay · sampleRate))` per sample (the same curve as
     `setTargetAtTime(0, rise, decay / ln 1000)`), and the whole partial sum is multiplied by a
     linear ramp 0→1 over `rise`. Use a per-sample phase accumulator with `Math.sin`, or a
     recursive oscillator re-normalised each block; either is fine if the output matches.
   - Knock: white noise from a seeded generator (the same LCG style as `src/audio/noise.ts`'s
     `seededNoise`, seeded with `knock.seed`), through the one-pole low-pass
     `y = (1 - a)·x + a·y[-1]` with `a = exp(-2π·hz / sampleRate)`, times a linear ramp 0→level over
     1.5 ms from `start`, then falling like the partials with `knock.decay`.
   - Output silence before `start`. Return `false` from `process` once `currentTime` is past `end`
     (the node is then freed). A port message `{ stop: t }` sets `end = min(end, t)`.
   - Export `loadMeasuredWorklet(ctx: BaseAudioContext): Promise<boolean>`: resolves `false` when
     `ctx.audioWorklet` is missing; otherwise `addModule` on a Blob URL of the source (revoke the URL
     after), resolving `true`, or `false` if loading throws. Cache the promise per context in a
     WeakMap so it loads once.

3. In `src/audio/voices.ts`:
   - Add `measuredWorklet: boolean` to `VoiceKit` (false at creation). `createVoiceKit` calls
     `loadMeasuredWorklet(ctx)` and sets `kit.measuredWorklet = true` when it resolves true; store
     the promise as `kit.measuredWorkletLoad: Promise<boolean>`.
   - In `playSynth`'s measured branch, when `kit.measuredWorklet` is true: create one
     `AudioWorkletNode(ctx, MEASURED_PROCESSOR, { numberOfInputs: 0, outputChannelCount: [1],
     processorOptions: {...} })` with the plan's oscillators, the plan's hammer as the knock
     (`null` when its level is 0; `seed` = the midi note), `start` = `time`, `end` = the voice's end
     (`relStart + release * 2 + 0.05`, computed before the node is made), and connect it to the
     existing `sum` gain. Schedule bends on its `detune` param with `scheduleBends(node.parameters.get('detune'), 0)`
     and push that param into `detuneTargets` (vibrato). Push the node into `collected.nodes`.
   - The worklet node is not an AudioScheduledSourceNode, so it must not go in `collected.sources`.
     Add `collected.stoppers: ((at: number) => void)[]` to the `Part` type (empty by default), push
     `(at) => node.port.postMessage({ stop: at + STOP_FADE + 0.02 })`, and make `makeVoice`'s
     `stop()` call every stopper. Make sure a voice whose only sounding part is the worklet still
     disconnects its nodes when it ends: if `collected.sources` is empty, call the cleanup with a
     `setTimeout` is not allowed (offline); instead keep a silent `ConstantSourceNode` source with
     offset 0 started at `time` and stopped at `end` (and at a stop) so the existing `onended`
     cleanup runs. Do this only for the worklet path.
   - The oscillator budget (`makeRoom`) keeps counting the plan's oscillator count for a measured
     note on both paths (so the budget behaves the same); compute `count` from the plan, not from
     `collected.sources.length`, for measured notes.
   - When `kit.measuredWorklet` is false, the current oscillator code runs unchanged.

4. In `src/audio/engine.ts`: add `ready(): Promise<void>` on `Engine` that awaits
   `this.voiceKit.measuredWorkletLoad`. `renderSong` awaits `engine.ready()` before
   `bookOffline`. Find every other offline render entry point in `src/` that creates an Engine or a
   voice kit and books notes (search `bookOffline`, `bookOfflinePart`, `createVoiceKit`) and await
   readiness there too, so offline renders always use the worklet when available. Live `play()`
   stays synchronous: notes before the module loads use the oscillator path.

5. Create `tests/measured-worklet.test.ts` (vitest runs in Node, without Web Audio): evaluate
   `MEASURED_WORKLET_SOURCE` with a stub `AudioWorkletProcessor` base class, a stub
   `registerProcessor`, and globals `sampleRate = 48000` and a settable `currentTime`; instantiate
   the processor with two partials and a knock; call `process` for enough blocks to cover 1 s and
   assert: silence before `start`; partial 1's level after 0.5 s within 0.5 dB of
   `early·exp(-0.5·ln1000/earlyDecay) + late·exp(...)` (measure by correlating with the sine);
   `process` returns false after `end`; a `{ stop }` message ends it early.

6. Create `tools/browser/measured-cpu.mjs` (use `tools/browser/cdp.mjs` and
   `tools/browser/server.mjs` like `tools/browser/clicks.mjs`), npm script `check:measured-cpu`:
   - Build an inline dense piano song (style `cinematic`, tempo 60, 4/4, 16 bars, six tracks with
     `inst=grand-piano`, each playing four-note chords every beat with `/1` whole-note durations,
     velocities 60–90, pitches spread over C2–C6) so many measured notes overlap.
   - Render it offline twice through `renderSong`'s path (an `Engine` on an `OfflineAudioContext`,
     44.1 kHz), once with the worklet (after `engine.ready()`) and once with
     `voiceKit.measuredWorklet = false`; time each `startRendering()` with `performance.now()`.
   - Also render one note at a time for `grand-piano`, `clean-guitar` and `marimba` at MIDI
     48, 60 and 72, velocity 90, 1.5 s, both paths, and compare per note: RMS level within 0.5 dB,
     and the difference signal at least 30 dB under the note (the knock's noise differs between
     paths, so measure the difference after the first 0.1 s).
   - Print a JSON line `{ "oscillatorMs", "workletMs", "speedup", "worstLevelDb", "worstDiffDb", "ok" }`
     and exit 1 unless `speedup >= 3`, `worstLevelDb <= 0.5` and `worstDiffDb <= -30`.
   - Clean up the browser and server in `finally`.

7. Docs: in `docs/measured-instruments.md`, replace the description of live playback (an
   oscillator per partial with two gain stages) with the worklet description, keeping one sentence
   on the oscillator fallback. In `AGENTS.md`, next to the oscillator-budget line, add that measured
   notes play through the `toneweft-measured-note` AudioWorklet (one node per note) and that
   `npm run check:measured-cpu` must pass after changes to measured playback.

8. Run the Acceptance commands and append each result to `.handoff/report.md`, with the JSON line
   from `check:measured-cpu`.

## Acceptance

- `npm run typecheck` exits 0.
- `npm test` exits 0.
- `npm run check:measured-cpu` exits 0 and prints `"ok":true`.
- `npm run check:clicks` exits 0 (prints `"ok":true`).
- `npm run check:late` exits 0 and reports 0 late.
- `npm run build` exits 0.

## Parallel work

None — do it sequentially.

## Constraints

- Do not commit, push, or switch branches.
- Keep `src/audio/measured.ts` import-free and unchanged. Do not edit any file in
  `src/audio/measured-models/`.
- No new runtime dependencies. The worklet source must work from a Blob URL in Chromium and
  Firefox (plain ES2020, no imports, no TypeScript syntax inside the string).
- A step may touch a file outside **Files to touch** when it has to; list every such file in the
  report under "outside the plan", one line each saying why.
- The only checks to run are the Acceptance commands. Don't write or run extra end-to-end tests,
  and don't run a script against a server the plan doesn't set up. If something outside
  Acceptance fails, note it in the report and finish.
- Write every output the report needs under `.handoff/results/` in the repo clone, never under
  `/tmp`. Append each step's outcome to `.handoff/report.md` as soon as the step finishes.
- Run one browser at a time.

## Out of scope

- The oscillator budget's rules, patches, models, styles, and anything outside measured playback.
- Releasing or bumping the version.

## If blocked

Write what you have to `.handoff/report.md`, say what blocked you and at which step, and stop.
