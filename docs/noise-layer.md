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

Playback, analysis and measurement are built and tested; nothing uses it yet: no model has
`noise` data, so every instrument still plays the hand-set knock.

- `src/audio/noise-layer.ts`: `NoiseLayer` (seven octave-band levels from 125 Hz to 8 kHz, attack,
  decay), `noiseBands` (RBJ band-pass, Q √2, level norm from the filter's exact digital noise gain),
  `noiseLayerSamples`, `noiseLayerPeak`, `seededNoise`.
- `src/audio/measured.ts`: optional `noise` on anchors (interpolated, packed as
  `[attack, decay, ...levels]`), played by `measuredSamples` and `measuredVoice` instead of the
  hammer when present.
- `src/audio/measured-worklet.ts`, `src/audio/voices.ts`: the noise in the worklet (one LCG stream
  per band, the same as `noiseLayerSamples`, so it plays the same samples as the offline render) and
  the oscillator fallback (the short noise layer is rendered once into a small buffer, one source
  node, the same samples and level as `measuredSamples`).
- `tools/measure/analyze.ts`: `measureNoise`. Each partial is tracked in short frames, its complex
  amplitude smoothed with a local cubic and rebuilt with Hermite interpolation and subtracted from
  the recording (tracking the partials from the recording, not the anchor's fitted decays, keeps
  the subtraction error far below the noise — the anchor's decay fits are a few % off, tens of dB
  above a quiet noise layer). The residual is run through the synth's own band filters; the
  envelope (attack, decay) is fitted to the burst, and the band levels come from one pooled NNLS
  solve against the calibrated band coupling matrix.
- `tools/measure/model.ts`: `smoothNoise`, and `--hammer` in derive scales noise;
  `tools/measure/cli.ts`: analyze smooths noise before thinning.

Playback is sample-consistent across the three generators. `measuredVoice` renders the noise's real
peak for the note's level.

## Accuracy and limits of the measurement

Measured on rendered notes (see the `measureNoise` tests in `tests/noise-layer.test.ts`):

- Decay: within about 5–15 % on clean noise bursts, within our ±30 % target in the modal round
  trip; the envelope fit is the robust part.
- Total noise energy: within 1.5–4 dB over the whole layer.
- Individual band levels: **noisy on a single note**. A burst with a 0.08 s decay holds an
  effective ~6 ms of energy, and the seven Q-√2 octave bands overlap, so a single realization only
  supports a per-band estimate with several dB of spread (sometimes a small band clips to zero in
  the NNLS solve and is filled from its neighbours). This is a sampling limit, not a bias: the
  pooled estimate is unbiased (checked over 20 seeds with longer decays: mean error ≈ 0 dB, sd
  1–4 dB). `smoothNoise` (median of neighbouring notes) is what keeps a finished model's band
  levels stable; per-note tests hold to the accuracy a single burst supports.

## Next

- Re-measure marimba and Salamander with the commands in their model headers, run
  `check:clicks -- --all`, `check:cut` and `check:measured-cpu`, listen, then update the golden
  values in `tests/piano.test.ts` and render old/new A/B WAVs.
- Update `docs/measured-instruments.md` (knock descriptions).

The full handoff plan, with its amendment, is in `.handoff/plan.md` on this branch.
