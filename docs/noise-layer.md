# Measured noise layer (parked)

In the tree, unreleased; no model uses it yet.

## Goal

Measured instruments get a measured noise layer (hammer thump, mallet tap, pluck noise) in place
of the hand-set knock, which today is the same for every instrument (it comes from the
`DEFAULT_PIANO` model). The starting point is the established sines-plus-noise decomposition of
Spectral Modeling Synthesis (Serra & Smith 1990): a deterministic partial model plus a residual
that is modelled as white noise through a time-varying filter; the ear hears the residual's
spectral envelope, not its phase. Published descriptions of the attack noise it should carry:

- Piano: the action's thump/knock in the first few milliseconds, with a dominant low peak around
  90 Hz (the soundboard's fundamental mode; Cella, AES 2010), on top of a broadband hammer-contact
  noise; hammer-string contact lasts 0.5–5 ms.
- Marimba: a broadband mallet "thwack" across the spectrum at the strike before the bar's modes
  dominate (Haaheim & Merkle 1999).
- Guitar: bright, short broadband pick/pluck noise.

The layer costs little CPU: a few band filters for the first tens of ms of a note.

## What is in the tree

Playback, analysis and measurement are built and tested; nothing uses it yet: no model has
`noise` data, so every instrument still plays the hand-set knock.

- `src/audio/noise-layer.ts`: `NoiseLayer` (seven octave bands, 125 Hz to 8 kHz, each with its own
  `level`, `attack` and `decay` — a mallet tap dies fast in the high bands while a low thump rings
  longer), `noiseBands` (RBJ band-pass, Q √2, exact digital noise-gain normalisation),
  `noiseLayerSamples`, `noiseLayerPeak`, `noiseLayerSeconds`, `seededNoise`.
- `src/audio/measured.ts`: optional per-band `noise` on anchors, interpolated per band (levels
  linear, attack/decay log) and packed as `[attack, decay, level] x 7`; old 9-number layers are
  read as a shared attack/decay. Played by `measuredSamples` and `measuredVoice` instead of the
  hammer knock when present.
- `src/audio/measured-worklet.ts`, `src/audio/voices.ts`: the noise in the worklet (per-band
  envelope, one LCG stream per band, sample-identical to `noiseLayerSamples`) and the oscillator
  fallback (the short layer is rendered once into a buffer, the same samples and level as
  `measuredSamples`).
- `tools/measure/analyze.ts`: `measureNoise`. `analyzeNote` only calls it with the opt-in
  `--noise` flag (off by default, because the measurement is not accurate on real recordings yet)
  and attaches the result to the anchor as its `noise` layer. It finds the strike in the segment, tracks each
  partial's complex amplitude in short frames (frame length adapts to the partial spacing), refines
  each partial's frequency from its track's phase slope, smooths the track and subtracts the
  partial in the time domain; the residual goes through the synth's own band filters. Attack and
  decay per band are fitted by alternating fits on the measured band powers (mapped through the
  calibrated band coupling matrix), with the per-band decay constrained to 2.5× the shared fit;
  bands too quiet to fit take their level from neighbouring bands.
- `tools/measure/model.ts`: `smoothNoise` (per-band median over neighbouring notes of the same
  take), and `--hammer` in derive scales noise.
- `tools/measure/cli.ts`: analyze smooths noise before thinning.

Playback is sample-consistent across the three generators. `measuredVoice` renders the noise's real
peak for the note's level.

## Accuracy and limits of the measurement

Tested on rendered notes (`tests/noise-layer.test.ts`):

- Envelope: the shared fit recovers decay within about 10–15 % on clean bursts; per-band decays
  are constrained around it.
- Total noise energy: within ~1.5–4 dB for a rendered note, ~5 dB on a dense piano note.
- Individual quiet bands are the documented single-burst limit: a short burst holds few
  independent samples per band and the Q-√2 octave bands overlap, so a single note's per-band level
  can be off by 10–15 dB where the band is quiet. `smoothNoise` over neighbouring notes is what
  stabilises a finished model.

Known open items (harmless until a model carries noise): the oscillator fallback re-renders the
noise samples for every note instead of caching them per note and velocity, and a note blended
between an anchor with a noise layer and one without uses the hammer knock rather than blending
the noise to zero.

Real recordings: partial subtraction is not accurate enough yet to measure their noise. On the
marimba takes the residual after subtracting the analyzer's partials is ~20 % of the note's
amplitude (the anchor's modal list doubles up a mode or misses modes), and a spectral-peak list
detected from the note fixes clean notes but blows up on the bar's coupled-resonator doublets
(peaks 3–6 Hz apart, needing a ~0.5 s analysis frame that smears the onset). So no measured model
has been regenerated; a proper adaptive sinusoidal tracker (SMS aHM/eaQHM-style AM/FM partials)
is what this needs before the re-measure can proceed.

## Next

Parked here. To finish:

- Rework residual extraction in `tools/measure/analyze.ts` (adaptive per-partial AM/FM tracking,
  or Cella-style peaking-filter separation with f0 tracking) so it works on real recordings.
- Then re-measure marimba and Salamander, run `check:clicks -- --all`, `check:cut` and
  `check:measured-cpu`, listen, update the golden values in `tests/piano.test.ts`, render old/new
  A/B WAVs and update `docs/measured-instruments.md`.
