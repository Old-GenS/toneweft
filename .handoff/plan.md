## Goal

Add two measured instruments to Toneweft's bank, for comparison with the patches they may replace,
built from the Versilian Community Sample Library (VCSL, public domain: CC0 1.0) with the existing
piano tools:

- `concert-harp-measured`: VCSL "Concert Harp", to compare with `concert-harp`.
- `tubular-bells-measured`: VCSL "Tubular Bells 2", to compare with `fm-bells`.

Tubular bells have almost no energy at the written note's own frequency (their partials sit near
2×, 3×, 4× and 5.3× it), so the modal analysis learns to measure partials against the written
note when there is no clear fundamental. Existing patches stay unchanged. Recordings go in
`recordings/` (git-ignored) and are never committed.

## Files to touch

- `tools/piano/analyze.ts`
- `tools/piano/fetch-vcsl.mjs` (new)
- `src/audio/piano-models/concert-harp.ts`, `src/audio/piano-models/tubular-bells.ts` (new, generated)
- `src/audio/instruments.ts`
- `src/index.ts`
- `tests/piano.test.ts`, `tests/instruments.test.ts`
- `src/audio/patch-levels.ts`, `docs/patch-levels.md` (regenerated)
- `examples/listen/harp.song`, `examples/listen/harp-old.song`, `examples/listen/bells.song`,
  `examples/listen/bells-old.song` (new)
- `docs/piano.md`, `docs/plan.md`, `tools/README.md`

## Steps

1. Run `npm ci`. Run `command -v ffmpeg || dnf install -y ffmpeg-free`.

2. `tools/piano/analyze.ts`, modal mode only (piano and string modes must not change):
   - Give `findModes` a fifth parameter `includeF0 = true`. When `false`, candidates start at
     `0.9 · f0` instead of `1.15 · f0`, the strongest `MODAL_PARTIALS` (12) candidates are kept, f0
     is not added, and the result is sorted ascending.
   - In `analyzeNote`'s modal branch: after finding the f0 peak within ±60 cents of the written note,
     if its magnitude is below `loudest · 10^(−30/20)` (loudest = the largest magnitude in the 30 ms
     spectrum), treat the note as having no fundamental: `f0` is the written note's frequency
     (`noteHz(midi)`), `cents` is `0`, the modes come from `findModes(steady, binHz, f0, maxHz, false)`,
     and no `no clear fundamental` warning is pushed. Everything after (tracking, fits, `ratios` as
     each mode's frequency ÷ f0) is unchanged. Comment why: struck tubes and bells sound a virtual
     pitch made by their upper partials.

3. Write `tools/piano/fetch-vcsl.mjs`, modelled on `tools/piano/fetch-standin.mjs` (one file per
   note, each converted to mono 48 kHz float with the lead-in trimmed at 20 dB under the file's own
   peak and cut to 7 s with a 0.3 s fade, joined per take in note order into 24-bit `<take>.wav`,
   `takes.json` with flat note names, a `download-` temp dir always removed, a missing file skipped
   with a warning). Usage: `node tools/piano/fetch-vcsl.mjs <concert-harp|tubular-bells> <out-dir>`.
   Header comment: VCSL is CC0 (public domain); nothing here ships in the package.
   Base URL: `https://raw.githubusercontent.com/sgossner/VCSL/master/`. Files, in note order (MIDI
   ascending), percent-encode spaces in the folder:

   **concert-harp**, folder `Chordophones/Composite Chordophones/Concert Harp/`, no high-pass:
   - take `hard`: `KSHarp_<note>_f1.wav` for E1 G1 B1 D2 F2 A2 E3 G3 B3 D4 F4 A4 C5 E5 G5 B5 D6 F6 A6
     B6 D7 F7, and `KSHarp_C3_f2.wav` for C3 (in its place between A2 and E3).
   - take `medium`: `KSHarp_<note>_mf1.wav` for A2 B1 B3 B5 B6 A4 A6 C5 D2 D4 D6 E3 E5 F2 F4 F6 G3 G5
     (sorted into note order), plus `KSHarp_C3_mf3.wav`, `KSHarp_G1_mp1.wav`, `KSHarp_D7_p1.wav`
     and `KSHarp_F7_p1.wav`. E1 has no medium file. (22 notes.)
   - no `soft` take.

   **tubular-bells**, folder `Idiophones/Struck Idiophones/Tubular Bells 2/`, high-pass 100 Hz:
   - take `medium`: `TB_hit_C4_v2_1`, `TB_hit_D4_v2_1`, `TB_hit_E4_v2_1`, `TB_hit_F4_v2_2`,
     `TB_hit_G4_v2_1`, `TB_hit_A4_v2_1`, `TB_hit_B4_v2_1`, `TB_hit_C5_v2_1`, `TB_hit_D5_v2_2`,
     `TB_hit_E5_v2_1`, `TB_hit_F5_v2_2` (each `.wav`).
   - take `hard`: `TB_hit_C4_v4_1`, `TB_hit_D4_v4_2`, `TB_hit_E4_v4_1`, `TB_hit_F4_v4_1`,
     `TB_hit_G4_v4_1`, `TB_hit_A4_v4_1`, `TB_hit_B4_v4_1`, `TB_hit_C5_v4_1`, `TB_hit_D5_v4_1`,
     `TB_hit_E5_v4_2`, `TB_hit_F5_v4_1` (each `.wav`).
   - no `soft` take.

4. Run, saving outputs to `.handoff/results/<name>-fetch.txt` and `<name>-analyze.txt`:
   - `node tools/piano/fetch-vcsl.mjs concert-harp recordings/concert-harp`, then
     `npm run piano -- analyze recordings/concert-harp --name concert-harp --mode string --source "VCSL Concert Harp (Versilian Community Sample Library, CC0)"`
   - `node tools/piano/fetch-vcsl.mjs tubular-bells recordings/tubular-bells`, then
     `npm run piano -- analyze recordings/tubular-bells --name tubular-bells --mode modal --source "VCSL Tubular Bells 2 (Versilian Community Sample Library, CC0)"`
   Record each median match, left-out list and count of `sounds like` / `no clear fundamental`
   warnings.

5. `src/audio/instruments.ts`: import `CONCERT_HARP_PIANO` and `TUBULAR_BELLS_PIANO`, and add in
   `KEYS`:
   - right after `concert-harp`:
     `'concert-harp-measured': synth({ name: 'Concert harp (measured)', oscs: [], piano: { level: 1, model: CONCERT_HARP_PIANO }, env: env(0.001, 0.1, 1, 0.8), gain: <tuned>, sends: { reverb: 1, delay: 0.3 } })`
     with a comment: measured from the VCSL concert harp (CC0), at the written pitch, to compare with
     `concert-harp`.
   - right after `fm-bells`:
     `'tubular-bells-measured': synth({ name: 'Tubular bells (measured)', oscs: [], piano: { level: 1, model: TUBULAR_BELLS_PIANO }, env: env(0.001, 0.1, 1, 2), gain: <tuned> })`
     with a comment: measured from the VCSL tubular bells (CC0), partials measured against the written
     note, to compare with `fm-bells`.
   - Gains (start 0.4, at most 1): tune so that in
     `npm run levels -- concert-harp-measured:60,concert-harp:60,tubular-bells-measured:67,fm-bells:67`
     each measured patch's RMS is within 1.5 dB of its partner. Save the final output to
     `.handoff/results/levels-final.txt`.

6. `src/index.ts`: export `CONCERT_HARP_PIANO` and `TUBULAR_BELLS_PIANO` next to the other models.

7. Tests:
   - `tests/instruments.test.ts`: bank total 80 (78 now, plus the two new patches).
   - `tests/piano.test.ts`:
     - `measures a struck tube against its written note`: a model
       `{ name: 'tube', source: 'test', unison: false, anchors: [anchor] }` where `anchor` is
       `pianoAnchorAt(DEFAULT_PIANO, 60, 80)` with `cents: 0`, `beat: 0`,
       `ratios: [2, 2.96, 4.09, 5.36]` and `partials` cut to its first 4 entries. Render 3 s at 48000
       Hz; `analyzeNote(samples, 48000, 60, 80, 'modal')` returns `cents === 0`, `report.warnings`
       equal to `[]`, and among its `ratios` one within 1% of each of 2, 2.96, 4.09 and 5.36.
     - `plays the harp and tubular bell models`: `CONCERT_HARP_PIANO.unison === false` with no
       `ratios`; `TUBULAR_BELLS_PIANO.unison === false` with `ratios` on every anchor (same length as
       `partials`); `pianoSamples(44100, 60, 80, model, 1)` for each has 44100 samples and a peak of 1
       within 1e-6.
   - Every existing test keeps passing unchanged (the piano-mode and string-mode analysis is
     untouched).

8. Run `npm run patch-levels -- --write`.

9. Listening songs (header like `examples/listen/piano.song`, style `studio`, 4/4, 8 bars, every bar
   exactly 4 beats, `v=55` in bars 1–4 and `v=100` in bars 5–8; each must pass
   `npm run check:songs`):
   - `examples/listen/harp.song`, title `Harp Check (measured)`, key E-flat major, tempo 76:
     `track harp role=chords inst=bank:concert-harp-measured` with rolling arpeggios in eighth notes
     over Eb, Cm, Ab, Bb, Eb, Fm, Bb, Eb, spanning Eb2 to Eb6, ending on a held chord.
   - `examples/listen/harp-old.song`: the same with `inst=bank:concert-harp`, title
     `Harp Check (current)`.
   - `examples/listen/bells.song`, title `Bells Check (measured)`, key C major, tempo 60:
     `track bells role=lead2 inst=bank:tubular-bells-measured`, a slow chime melody in half and whole
     notes between C4 and F5 (a Westminster-style four-note phrase and its variations).
   - `examples/listen/bells-old.song`: the same with `inst=bank:fm-bells`, title
     `Bells Check (current)`.

10. Docs:
    - `docs/piano.md`: add `CONCERT_HARP_PIANO` and `TUBULAR_BELLS_PIANO` to the Models table (used by
      the `-measured` ids, for comparison); a short paragraph naming them, their source (VCSL, CC0),
      median matches, the fetch script, and the no-fundamental rule in modal mode; add VCSL to the
      Credits section (CC0, credit not required but given); add
      `node tools/piano/fetch-vcsl.mjs <concert-harp|tubular-bells> <dir>` to the Workflow block.
    - `docs/plan.md`, section 18 "Decisions": one bullet for the harp and tubular bells (VCSL, CC0,
      `-measured` ids for comparison) and the no-fundamental rule.
    - `tools/README.md`: add the VCSL fetch script to the "Modelled piano" block.

## Acceptance

- `npm test` exits 0.
- `npx vitest run tests/piano.test.ts --reporter=verbose` exits 0 and its output includes
  `measures a struck tube against its written note` and `plays the harp and tubular bell models`.
- `npm run typecheck` exits 0.
- `npm run build` exits 0.
- `ls src/audio/piano-models/concert-harp.ts src/audio/piano-models/tubular-bells.ts` lists both.
- `CHECK_DIR=examples/listen npm run check:songs` exits 0.
- `npm run levels -- concert-harp-measured:60,concert-harp:60,tubular-bells-measured:67,fm-bells:67`
  prints four rows, each measured patch within 1.5 dB of its partner.
- `git status --short recordings` prints nothing.
- `git diff --stat -- src/audio/piano.ts src/audio/voices.ts tools/piano/split.ts tools/piano/cli.ts src/audio/piano-models/salamander.ts` prints nothing.

## Parallel work

None — do it sequentially.

## Constraints

- Do not commit, push, or switch branches.
- A step may touch a file outside **Files to touch** when it has to, but list every such file in
  the report under "outside the plan", one line each saying why.
- The only checks to run are the **Acceptance** commands and the commands the steps name; don't
  write or run extra end-to-end tests, and don't run a script against a server or service the plan
  doesn't set up. If something outside Acceptance fails, note it in the report and finish.
- Write every output the report or a later step needs under `.handoff/results/` in the repo clone,
  never under `/tmp`. Append each step's outcome to `.handoff/report.md` as soon as the step
  finishes, not only at the end.
- Do not change any existing patch or model file, `src/audio/piano.ts`, `src/audio/voices.ts`,
  `tools/piano/split.ts` or `tools/piano/cli.ts`; in `analyze.ts` change only the modal branch and
  `findModes` as step 2 says. Do not edit generated model files by hand.
- Do not add runtime dependencies.
- Browser checks (`levels`, `patch-levels`) run one at a time.
- If a step's instructions conflict with what you find, stop and report instead of improvising.

## Out of scope

- Replacing `concert-harp` or `fm-bells`, or changing which styles use what.
- Releasing a new version.

## If blocked

- If one instrument's takes do not split, or its analysis has more than 3 warnings, save the output,
  leave that instrument out (no model, no bank entry, no songs, bank total one less), finish the
  other, and report.
- If raw.githubusercontent.com is unreachable, stop and report.
- For any other step that is wrong or impossible, stop and write what you found in
  `.handoff/report.md`.
