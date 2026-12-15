## Goal

Measured instruments get a measured noise layer (the hammer thump, mallet tap or pluck noise) in
place of the hand-set knock. Add a shared `NoiseLayer` type (octave-band levels plus attack and
decay), make the analyzer measure it from each recorded note, play it in all three note generators
(offline render, AudioWorklet, oscillator fallback), re-measure the marimba and Salamander piano
models with it, and render old/new A/B WAV files.

## Files to touch

- `src/audio/noise-layer.ts` (new)
- `src/audio/measured.ts`
- `src/audio/measured-worklet.ts`
- `src/audio/voices.ts`
- `src/index.ts`
- `tools/measure/analyze.ts`
- `tools/measure/model.ts`
- `tools/measure/cli.ts`
- `src/audio/measured-models/marimba.ts` (regenerated only, never hand-edited)
- `src/audio/measured-models/salamander.ts` (regenerated only, never hand-edited)
- `tests/noise-layer.test.ts` (new)
- `tests/piano.test.ts`
- `tests/measured-worklet.test.ts`
- `docs/measured-instruments.md`
- `.handoff/ab.ts` (new; the A/B render script, stays in .handoff)

## Steps

1. `npm ci`. Then copy the recordings in: `mkdir -p recordings && cp -a .handoff/ref/recordings/marimba .handoff/ref/recordings/salamander recordings/`
   (`recordings/` is git-ignored).

2. Create `src/audio/noise-layer.ts`:
   - `export const NOISE_BANDS_HZ = [125, 250, 500, 1000, 2000, 4000, 8000] as const;` (octave bands).
   - `export const NOISE_BAND_Q = Math.SQRT2;`
   - `export interface NoiseLayer { levels: number[]; attack: number; decay: number }`:
     `levels` has one linear level per band in `NOISE_BANDS_HZ`, defined as the amplitude of a sine
     with the same power as that band's noise, relative to the note's loudest partial's starting
     amplitude (the partial with `amp` 1); `attack` is seconds from the strike to the noise's peak
     (at least 0.0015); `decay` is seconds to fall 60 dB after the peak.
   - `export interface NoiseBand { b0: number; b1: number; b2: number; a1: number; a2: number; gain: number }`
     and `export function noiseBands(layer: NoiseLayer, sampleRate: number): NoiseBand[]`: one RBJ
     band-pass biquad per band (constant 0 dB peak gain, Q = `NOISE_BAND_Q`, coefficients
     normalised by a0), skipping bands whose centre is at or above 0.45 × sampleRate and bands with
     level 0. `gain` = `level × norm`, where `norm` makes uniform white noise in [-1, 1] through that
     filter have the power of a sine of amplitude 1 (power 0.5). Compute `norm` analytically: noise
     power in = 1/3; the filter's equivalent noise bandwidth is π/2 × fc/Q Hz; power out =
     (1/3) × ENBW / (sampleRate/2); `norm = sqrt(0.5 / powerOut)`.
   - `export function noiseLayerSamples(layer: NoiseLayer, sampleRate: number, seed: number, length: number): Float32Array`:
     seeded white noise from `seededNoise(seed)` in `src/audio/measured.ts` (move `seededNoise`
     into `noise-layer.ts` if the import would be circular, and re-export it from `measured.ts`),
     summed through each band's biquad times its gain, times an envelope: linear rise from 0 to 1
     over `attack`, then ×10^(−3t/decay); the output stops at `min(length, ceil((attack + decay × 1.2) × sampleRate))`.
   - `export function noiseLayerPeak(layer: NoiseLayer): number` = `3 × sqrt(0.5 × Σ levels²)`
     (an expected peak, used for level scaling).

3. `src/audio/measured.ts`:
   - `MeasuredAnchor` gets `noise?: NoiseLayer`. When present it replaces the hammer knock in every
     generator; `hammer` stays in the type and in the data and is used only when `noise` is absent.
   - `measuredAnchorAt` interpolation: when both neighbouring anchors have `noise`, interpolate each
     level linearly and `attack` and `decay` with `logLerp`; otherwise the result has no `noise`.
   - `PackedMeasuredAnchor` gets `noise?: number[]` packed as `[attack, decay, ...levels]` with the
     same 3-significant-figure rounding as `r()`; `unpackMeasuredModel`/`packMeasuredModel` read and
     write it only when present.
   - `measuredSamples`: when `anchor.noise` is present, add `noiseLayerSamples(anchor.noise, sampleRate, <the same seed the knock uses now>, length)` instead of the knock loop.
   - `MeasuredVoice` gets `noise: { bands: NoiseBand[]; attack: number; decay: number } | null`.
     `measuredVoice`: when `anchor.noise` is present, `peak = max(peak, 1e-9) + 0.5 × noiseLayerPeak(noise)`,
     the bands' `gain` are multiplied by `scale`, the hammer's level is set to 0, and `noise` is
     filled; otherwise `noise` is null and the hammer is handled exactly as now.

4. `src/audio/measured-worklet.ts`: `processorOptions` takes an optional
   `noise: { bands: NoiseBand[]; attack: number; decay: number; seed: number } | null`. When
   present, the processor runs the same LCG as the knock for white noise, one direct-form-1 biquad
   per band with the given coefficients, sums `y × gain`, and multiplies by the envelope (linear
   rise over `attack`, then a per-sample decay factor `exp(−ln(1000) / (decay × rate))`), stopping
   the noise once the envelope is below 1e-5. The knock path is unchanged.

5. `src/audio/voices.ts`:
   - Worklet path (around the `knock:` option, line ~496): pass `noise: plan.noise ? { ...plan.noise, seed: midi } : null`.
   - Oscillator fallback (around line ~534): when `plan.noise` is set, build it from the existing
     noise buffer source: per band a `BiquadFilterNode` `type 'bandpass'`, `frequency` the band
     centre, `Q` = `NOISE_BAND_Q`, into a `GainNode` with the band's gain, all into one envelope
     `GainNode` (0 at `time`, `linearRampToValueAtTime(1, time + attack)`, then
     `setTargetAtTime(0, time + attack, decay / Math.log(1000))`), into `sum`; push every node into
     `collected.nodes`. Otherwise the knock as now.
   - Export `NOISE_BANDS_HZ` and the `NoiseLayer` type from `src/index.ts`.

6. `tools/measure/analyze.ts`: add `export function measureNoise(samples: Float32Array, sampleRate: number, strike: number, partialHz: number[], loudestAmp: number): NoiseLayer | null`
   and call it at the end of `analyzeNote`:
   - `strike` is the sample index `analyzeNote` already uses as t = 0 for the partial curves;
     `partialHz` the frequencies of every fitted partial (ratios × f0 for modal, `partialHz()` otherwise).
   - STFT: Hann window of 2048 samples, hop 256, frames from 10 ms before the strike to 400 ms after.
   - In each frame, mask the bins within ±4 bins of every partial frequency and of its measured
     bin peak. For each octave band (edges fc/√2 to fc·√2), noise power = mean power of the
     unmasked bins in the band × the band's total bin count; a band with fewer than 3 unmasked bins
     takes the mean of its neighbours' power density.
   - Convert band power to the sine-equivalent amplitude defined in step 2 using the Hann window's
     coherent and noise gains, and divide by `loudestAmp` measured in the same STFT (the loudest
     partial's sine-equivalent amplitude, max over the frames in the first 100 ms after the strike).
   - Floor: the per-band median over the frames from 300 to 400 ms; subtract the floor's power from
     every frame's power (clamped at 0).
   - Envelope: total noise power per frame in dB. `attack` = time from the strike to the loudest
     frame (min 0.0015). `decay` = −60 / slope of a least-squares line on dB from the loudest frame
     to the first frame 30 dB below it (or the last frame), clamped to 0.005–1 s.
   - `levels` = the per-band amplitudes at the loudest frame.
   - Return null (and push the warning `noise not measured`) when the loudest frame's total noise
     is less than 6 dB above the floor or the total noise level is below −70 dB.
   - In `analyzeNote`, set `anchor.noise` to the result when non-null, and keep the existing
     hand-set `anchor.hammer` line as it is. Replace the comment above it with one saying the knock
     is the fallback when the noise cannot be measured.

7. `tools/measure/model.ts`:
   - `export function smoothNoise(anchors: MeasuredAnchor[], semitones: number): MeasuredAnchor[]`:
     each anchor's noise becomes, per band, the median in dB of the same-velocity anchors within
     `semitones` that have noise, and `attack`/`decay` their medians; anchors without noise are
     unchanged.
   - `deriveModel`: `--hammer` also multiplies every noise level.
   - `tools/measure/cli.ts` analyze: always apply `smoothNoise(anchors, 2)` before thinning, and
     document it in the usage comment at the top.

8. Tests in `tests/noise-layer.test.ts`:
   - `noiseBands` normalisation: for each band at 48 kHz, `noiseLayerSamples` with only that band at
     level 1, attack 0.0015 and decay 60, over 2 s, has power within ±1 dB of 0.5 in the
     steady part (0.2–2 s).
   - Round trip: build a modal anchor (ratios [1, 4, 10], amps [1, 0.1, 0.05], decays 1–2 s) with
     `noise` levels [0.002, 0.01, 0.03, 0.02, 0.01, 0.005, 0.002], attack 0.003 and decay 0.08; render
     it with `measuredSamples(48000, 60, 80, model, 2)`; run `analyzeNote(samples, 48000, 60, 80, 'modal')`.
     Every recovered band level that is ≥ −40 dB relative to the loudest partial is within ±3 dB of
     the input; decay within ±30 %. Repeat with a piano-mode anchor (from `DEFAULT_PIANO` at midi 48,
     with the same noise added) and `'piano'` mode.
   - Pack/unpack keeps `noise`; `measuredAnchorAt` between two anchors with noise interpolates it,
     and between one with and one without gives no `noise`.
   - `tests/measured-worklet.test.ts`: add a case that the worklet with `noise` set produces
     non-silent output in the first 20 ms and is silent (|x| < 1e-4 from the noise) after
     attack + decay × 1.5 for a note whose partials are all 0.

9. Re-measure, running exactly the commands in the model headers:
   - `npm run measure -- analyze recordings/marimba --name marimba --mode modal --step 3`
   - `npm run measure -- analyze recordings/salamander --name salamander`
   Keep each generated header's command line as the analyzer writes it. Save each command's full
   console output to `.handoff/results/analyze-marimba.log` and `.handoff/results/analyze-salamander.log`.
   Write to `.handoff/results/noise-summary.md` a table per model: for each anchor, midi, velocity,
   noise levels in dB, attack and decay, or "not measured".
   Then run `git diff --stat -- src/audio/measured-models/` and confirm only those two files changed.

10. `tests/piano.test.ts`: the golden-value case (around lines 95–102) changes for the salamander
    and marimba models only. Update just those expected numbers to the new values and list each old
    and new value in the report. Do not change expectations for other models.

11. Write `.handoff/ab.ts` and run it with `node .handoff/ab.ts`. It writes 48 kHz mono 16-bit WAVs
    to `.handoff/results/ab/`. For each model (`MARIMBA_MODEL`, `SALAMANDER_MODEL`), "new" is the
    model as is; "old" is the same model with `noise` deleted from every anchor.
    - `<model>-phrase-old.wav` / `-new.wav`: notes [48, 52, 55, 60, 64, 67, 72, 76, 79, 84], each
      started 0.35 s after the last, at velocity 60 for the first five and 110 for the rest,
      each rendered with `measuredSamples(48000, midi, velocity, model, 1.6)` times velocity/127,
      then a chord [48, 55, 64, 72] at velocity 90 at 4.0 s, rendered 2.5 s.
    - `<model>-c4-old.wav` / `-new.wav`: midi 60 at velocities 40, 80 and 115, 1.5 s apart.
    - The old and new files of a pair share one gain, set so the louder of the two peaks at −1 dBFS.
    Print each file's peak and RMS to `.handoff/results/ab.txt`.

12. `docs/measured-instruments.md`: update the knock descriptions (lines ~63, ~91, ~109, ~120, ~353)
    to say that measured anchors carry a measured noise layer (octave-band levels, attack, decay,
    measured by masking the partials in the spectrum; `measureNoise` in `tools/measure/analyze.ts`),
    played in all three generators, with the hand-set knock as the fallback where it is not
    measured; that marimba and salamander are re-measured with it; and that `--hammer` in derive
    also scales the noise.

## Acceptance

- `npm run typecheck` exits 0.
- `npx vitest run tests/noise-layer.test.ts tests/measured-worklet.test.ts tests/piano.test.ts tests/measured-models.test.ts` exits 0.
- `npm test` exits 0.
- `grep -c '"noise":\[' src/audio/measured-models/marimba.ts src/audio/measured-models/salamander.ts` prints a count of 1 for each file (one line each; the JSON is on one line).
- `git diff --stat -- src/audio/measured-models/` lists only `marimba.ts` and `salamander.ts`.
- `ls .handoff/results/ab/*.wav | wc -l` prints `8`.
- `npm run build` exits 0; then `rm -rf dist`.

## Parallel work

None — do it sequentially.

## Constraints

- Do not commit, push, or switch branches.
- A step may touch a file outside **Files to touch** when it has to, but list every such file in
  the report under "outside the plan", one line each saying why.
- The only checks to run are the **Acceptance** commands and the commands named in **Steps**;
  don't write or run extra end-to-end tests, browser checks, or scripts against a server.
  If something outside Acceptance fails, note it in the report and finish.
- Write every output the report or a later step needs under `.handoff/results/`, never under
  `/tmp`. Append each step's outcome to `.handoff/report.md` as soon as the step finishes.
- Never hand-edit `src/audio/measured-models/*.ts`; they change only by the analyze commands in step 9.
- Do not change any other measured model, the hand-set `DEFAULT_PIANO` knock, any patch in
  `src/audio/instruments.ts`, the master chain, or the `breath` noise.
- Do not copy recordings or WAVs into tracked paths.

## Out of scope

- Moving `breath` (flute, pads) onto `NoiseLayer`, and named noise presets for patches.
- Re-measuring any model other than marimba and salamander.
- The effects-chain API (drive, cabinet).
- Version bumps, release notes, `AGENTS.md`, `README.md`, `docs/plan.md`.

## If blocked

Stop and write in `.handoff/report.md` what failed, the exact command and its output (last 40
lines), and what you would change. If the round-trip test in step 8 cannot reach ±3 dB, report the
measured errors per band and stop before step 9.

## Amendments

1. **Step 6 (`measureNoise`) is replaced by this design.** Signature unchanged.
   - Frames: Hann window of `N = 512` samples at 48 kHz (`N = 2^round(log2(0.0107 × sampleRate))`
     at other rates), hop `N/4`, from 5 ms before the strike to 300 ms after.
   - Partials are removed per frame before the FFT, not masked: in each windowed frame, fit by
     linear least squares (normal equations with a 1e-9 ridge) a windowed cosine and sine at every
     partial frequency whose fitted `amp` ≥ 0.001; for the 6 strongest partials, refine each
     frequency per frame by trying 9 values across ±0.5 % and keeping the one with the smallest
     residual. Subtract the fit; the residual frame is the noise.
   - Band power per frame: the residual frame's power spectrum summed over each octave band
     (edges fc/√2 to fc·√2, bins above 0.45 × sampleRate dropped).
   - Calibration, replacing the analytic conversion: `export function noiseCalibration(sampleRate: number): number[][]`,
     cached per rate. For each band j, render `noiseLayerSamples` with only band j at level 1,
     attack 0.0015, decay 1e6, length 1 s, seed `1 + j`; run the same band-power estimator over
     frames from 0.2 to 1 s and average: column j of a 7×7 matrix M. A frame's measured band
     power vector p is converted to band levels by non-negative least squares, min ‖M·x − p‖ with
     x ≥ 0 (projected gradient or active set, 7 unknowns); levels = √x.
   - Reference: `loudestAmp` is the loudest fitted partial's amplitude √(a² + b²) from the same
     per-frame fit (the max over frames in the first 30 ms after the strike), so levels are
     relative to it in the same units as the synth (partial amp 1 = a sine of amplitude 1).
   - Floor: per band, the median of x over frames from 250 to 300 ms after the strike;
     subtract it from every frame's x (clamped at 0).
   - `attack` = time from the strike to the frame with the largest Σx (min 0.0015); `levels` = √x
     at that frame; `decay` = −60 / slope of a least-squares line on 10·log10(Σx) from that frame
     to the first frame 30 dB below it or 150 ms after it, clamped to 0.005–1 s.
   - Null and the `noise not measured` warning: as in step 6.
2. **Step 8, normalisation test:** use decay 1e6 instead of 60. Tolerance stays ±1 dB.
3. **Step 8, add a test:** a note with all partial amps 0 and the step 8 noise recovers every band
   level within ±1.5 dB and decay within ±20 %.
4. **This run starts from a clean clone:** do every step from 1 again; the earlier attempt's code
   is not in the repo.
