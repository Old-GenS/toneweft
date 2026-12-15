# Measured noise layer (work in progress)

Branch `wip/noise-layer`. Not released, not on `main`.

## Goal

Measured instruments get a measured noise layer (hammer thump, mallet tap, pluck noise) in place
of the hand-set knock, which today is the same for every instrument (it comes from the
`DEFAULT_PIANO` model). A comparison with sms-tools (Spectral Modeling Synthesis) on 13 notes
showed our partial measurements agree within about 2–4 dB, and that the recordings' noise differs
a lot per instrument: piano a strong low thump (about 0.2–1.2 kHz, 10–16 dB under the note,
about 100 ms), guitar bright pluck noise (1.2–5 kHz), marimba a mallet tap (1.5–3.4 kHz, gone in
50 ms). The noise layer costs well under 1% extra CPU (a few filters for the first 100 ms of a note).

## What is on this branch

Built by two dsh runs and type-checked; the existing tests (383) pass. Nothing uses it yet: no
model has `noise` data, so every instrument still plays the hand-set knock.

- `src/audio/noise-layer.ts`: `NoiseLayer` (seven octave-band levels from 125 Hz to 8 kHz, attack,
  decay), `noiseBands` (RBJ band-pass, Q √2), `noiseLayerSamples`, `noiseLayerPeak`, `seededNoise`.
- `src/audio/measured.ts`: optional `noise` on anchors (interpolated, packed as
  `[attack, decay, ...levels]`), played by `measuredSamples` and `measuredVoice` instead of the
  hammer when present.
- `src/audio/measured-worklet.ts`, `src/audio/voices.ts`: the noise in the worklet (one LCG stream
  per band, the same as `noiseLayerSamples`, so it plays the same samples as the offline render) and
  the oscillator fallback (the short noise layer is rendered once into a small buffer, one source
  node, the same samples and level as `measuredSamples`).
- `tools/measure/analyze.ts`: `noiseCalibration` and `measureNoise` (does not work yet, see below);
  `tools/measure/model.ts`: `smoothNoise`, and `--hammer` in derive scales noise;
  `tools/measure/cli.ts`: analyze smooths noise before thinning.

Playback is sample-consistent across the three generators: band levels are normalised by the
filter's exact digital noise gain (not the closed-form ENBW, which was 2 dB off at 8 kHz), and
`measuredVoice` renders the noise's real peak for the note's level.

## What does not work: measuring

The round-trip test (render a note with known noise, analyze it, get the noise back within 3 dB)
failed with both designs tried:

1. Hann 2048 window, bins near partials masked, analytic level conversion: 8–34 dB off. The long
   window averages an 80 ms burst down, the band-edge conversion does not match the synth's
   filters, and masking leaves partial leakage in the low bands.
2. Hann 512 window, per-frame least-squares fit and subtraction of the partials, calibration
   against the synth's own bands with non-negative least squares: still 1–27 dB off. Subtracting
   per frame also removes the noise near each partial; decaying partials leave residues that read
   as a long noise tail (0.5 s instead of 0.08 s on a piano note); and an 11 ms window cannot
   resolve the 125 Hz band (about one bin).

## Proposed next design (not tried)

- Measure with the synth's own seven band filters (a filterbank on the recording), so calibration
  matches by construction.
- Subtract the partials' expected energy per band from the fitted model (amp, decays, frequency,
  and the band filter's gain at that frequency); phases do not matter for energy.
- Take each band's level from its total energy over the whole burst rather than one short frame
  (level = √(2E / ∫env²)), and the decay from the summed bands' envelope. That keeps single-noise
  realisations stable, including at 125 Hz.
- Then: round-trip tests (modal and piano anchors, and a noise-only note), re-measure marimba and
  Salamander with the commands in their model headers, update the golden values in
  `tests/piano.test.ts`, render old/new A/B WAVs, and run `check:clicks -- --all`, `check:cut`
  and `check:measured-cpu` on the two patches.

The full handoff plan, with its amendment, is in `.handoff/plan.md` on this branch.
