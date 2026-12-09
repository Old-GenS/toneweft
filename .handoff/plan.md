## Goal

Toneweft's modelled piano (`src/audio/piano.ts`) builds each note from partials whose frequencies
follow the stiff-string formula `n · f0 · √(1 + B·n²)`, on one to three detuned unison strings.
Generalise it so a model can instead store each partial's **measured frequency ratio** and play on
a **single body** (no unison strings), which is what struck bars (marimba, vibraphone, xylophone,
glockenspiel) need. Extend the analysis tools with a matching `modal` mode that finds partials by
peak-picking instead of assuming the string formula. The shipped piano models must render exactly
as before. No mallet instruments are added in this run.

## Files to touch

- `src/audio/piano.ts`
- `src/index.ts`
- `tools/piano/analyze.ts`
- `tools/piano/match.ts`
- `tools/piano/cli.ts`
- `tests/piano.test.ts`
- `docs/piano.md`

## Steps

1. Run `npm ci`.

2. `src/audio/piano.ts`:
   - Add to `PianoAnchor` an optional field `ratios?: number[]`: partial n (1-based) sounds at
     `f0 · ratios[n − 1]`. When present it replaces the `inharmonicity` formula for that anchor.
     Document it with a `/** */` comment like the other fields.
   - Add to `PianoModel` an optional field `unison?: boolean` (default `true`). When `false`, every
     note plays on one body: one string, no beating (`beat` is ignored), the whole partial level on
     that one oscillator.
   - Add an exported function `partialRatio(anchor: PianoAnchor, n: number): number` returning
     `anchor.ratios?.[n - 1]` when it is a finite number, else `partialHz(1, n, anchor.inharmonicity)`.
   - In `blendAnchors`: when either anchor has `ratios`, the result gets
     `ratios` of length `count`, where entry i is `logLerp(partialRatio(a, i + 1), partialRatio(b, i + 1), t)`.
     When neither has `ratios`, the result has no `ratios` field (exactly as today).
   - In `pianoSamples`: compute each partial's base frequency as `f0 * partialRatio(anchor, n)`
     instead of `partialHz(f0, n, anchor.inharmonicity)`. Use `const strings = model.unison === false ? 1 : pianoStrings(midi);`.
     Keep every other line of the synthesis, including the order of random-number calls, so
     models without `ratios` and without `unison` render bit-for-bit as before.
   - `PackedPianoAnchor` gets optional `ratios?: number[]`; `PackedPianoModel` gets optional
     `unison?: boolean`. `packPianoModel` writes `ratios` (each `Number(x.toPrecision(4))`) only when
     the anchor has them, and writes `unison: false` only when the model has `unison === false`.
     `packPianoModel` writes `inharmonicity` as `0` when it is not finite. `unpackPianoModel`
     copies `ratios` and `unison` back only when present.

3. `src/index.ts`: add `partialRatio` to the existing export list from `./audio/piano`.

4. `tools/piano/match.ts`: `partialLevels` and `matchError` get an optional last parameter
   `ratios?: number[]`. When given, partial n's frequency is `f0 * ratios[n - 1]` and the partial
   count is `Math.min(count, ratios.length)` (for `partialLevels`) or `ratios.length` (for
   `matchError`, which passes it through). Without it, behaviour is unchanged.

5. `tools/piano/analyze.ts`:
   - `analyzeNote` gets an optional fifth parameter `mode: 'piano' | 'modal' = 'piano'`. In
     `'piano'` mode nothing changes.
   - In `'modal'` mode:
     a. f0: the peak of the 30 ms spectrum (`steady`, as now) within `noteHz(midi) · 2^(±60/1200)`,
        via `peakIn`. `cents` is computed from it as now. No stiffness fit; the anchor's
        `inharmonicity` is `0`.
     b. Partial frequencies: an exported function
        `findModes(mags: Float64Array, binHz: number, f0: number, maxHz: number): number[]`
        returning up to `MODAL_PARTIALS = 12` frequencies, sorted ascending, always starting with
        `f0`. Candidates are local maxima (bin k greater than bins k−1 and k+1) between
        `1.15 · f0` and `maxHz`, with magnitude at least `loudest · 10^(−50/20)` (loudest = max of
        `mags`) and at least 4 × the median of the bins within ±0.25 · f0 of the peak. Refine each
        with `peakIn(mags, k − 1, k + 1)`. Drop a candidate within `0.2 · f0` of a stronger kept one.
        Keep the strongest 11 candidates, add f0, sort by frequency. `maxHz` is
        `Math.min(TOP_HZ, sampleRate * 0.45)`.
     c. Tracking and decay fitting: the same frame loop, quiet-frame rule, `smoothCurve` and
        `fitDecay` as piano mode, but for each found frequency `hz` the search window is
        `hz ± Math.max(2 * binHz, 0.03 * hz)`. No beat estimate and no beat-corrected pass: `beat`
        is `0`.
     d. The anchor gets `ratios: freqs.map((hz) => hz / f0)`, and `partials` in the same order. Do
        not trim trailing quiet partials in modal mode (ratios and partials must stay the same
        length).
     e. The hammer comes from `DEFAULT_PIANO` as in piano mode.
     f. Warnings: "only N partials measured" as now; no "sounds like" check beyond f0 being found
        (if no clear peak is within ±60 cents, push `no clear fundamental near <note>`).
   - Report lines and `NoteReport` stay the same shape; in modal mode `inharmonicity` is `NaN`.

6. `tools/piano/cli.ts`:
   - `analyze` accepts `--mode piano|modal` (default `piano`) and passes it to `analyzeNote`.
   - In modal mode: skip the stiffness and beat smoothing (keep the tuning offset removal and the
     cents smoothing); build the model with `unison: false`; score each note with `matchError`
     passing the anchor's `ratios`.
   - Update the usage comment at the top of the file to mention `--mode`.

7. `tests/piano.test.ts`: add, without changing existing tests:
   - `renders the shipped models unchanged`: with `pianoSamples(44100, midi, 80, model, 1)`, the sum of
     absolute sample values and two samples equal these values (`toBeCloseTo(sum, 3)`,
     `toBeCloseTo(sample, 6)`), using `DEFAULT_PIANO` and `IOWA_PIANO` (import from
     `../src/audio/piano-models/iowa`):

     | model | midi | sum of abs | sample[1000] | sample[30000] |
     |---|---|---|---|---|
     | DEFAULT_PIANO | 30 | 8973.460608 | 0.21935667 | -0.00568887 |
     | DEFAULT_PIANO | 60 | 8702.590347 | 0.68514013 | 0.10862201 |
     | DEFAULT_PIANO | 90 | 3155.339789 | 0.22422853 | 0.00077887 |
     | IOWA_PIANO | 30 | 7134.803433 | -0.01637166 | 0.10830095 |
     | IOWA_PIANO | 60 | 6123.610328 | 0.80655956 | 0.00513356 |
     | IOWA_PIANO | 90 | 10732.403288 | -0.11348626 | 0.19293553 |

   - `plays a single-body model at measured ratios`: a model `{ name: 'bar', source: 'test',
     unison: false, anchors: [anchor] }` where `anchor` is `pianoAnchorAt(DEFAULT_PIANO, 60, 80)`
     with `ratios: [1, 3.93, 9.2, 15.4]`, `partials` cut to its first 4 entries, and `beat: 1.5`.
     Render 2 s at 48000 Hz; its spectrum (use `spectrum` and `peakIn` from `tools/piano/dsp`,
     16384-point window starting at 0.05 s) has peaks within 0.5% of `f0·3.93` and `f0·9.2` where
     `f0 = 440·2^((60−69)/12)·2^(anchor.cents/1200)`.
   - `recovers a modal note`: render that same model 3 s at 48000 Hz, `analyzeNote(samples, 48000,
     60, 80, 'modal')`; the first four returned `ratios` are within 1% of `[1, 3.93, 9.2, 15.4]`,
     `report.warnings` is `[]`, and `matchError(samples, rebuilt, 48000, f0, 0, anchor.ratios)` is
     under 2 dB, where `rebuilt` renders `{ name: 'r', source: 'test', unison: false, anchors: [returned anchor] }`.
   - `packs ratios and unison`: `unpackPianoModel(packPianoModel(model))` keeps `unison === false`
     and `ratios` within 4 significant figures.

8. `docs/piano.md`: add a section `## Measured ratios (struck bars)` after "How the sound is made":
   two short paragraphs saying an anchor may carry measured `ratios` (replacing the stiff-string
   formula), a model with `unison: false` plays one body per note, and `analyze --mode modal` finds
   partials by peak-picking for such instruments. Add `npm run piano -- analyze <dir> --name <id> --mode modal`
   to the Workflow command block.

## Acceptance

- `npm test` exits 0, and its output includes the four new test names from step 7.
- `npm run typecheck` exits 0.
- `npm run build` exits 0.
- `git diff --stat -- src/audio/piano-models` prints nothing (the shipped model file is unchanged).

## Parallel work

None — do it sequentially.

## Constraints

- Do not commit, push, or switch branches.
- A step may touch a file outside **Files to touch** when it has to, but list every such file in
  the report under "outside the plan", one line each saying why.
- The only checks to run are the **Acceptance** commands; don't write or run extra end-to-end
  tests, and don't run a script against a server or service the plan doesn't set up.
  If something outside Acceptance fails, note it in the report and finish.
- Write every output the report or a later step needs under `.handoff/results/` in the repo clone,
  never under `/tmp`. Append each step's outcome to `.handoff/report.md` as soon as the step
  finishes, not only at the end.
- Do not add runtime dependencies. `src/` stays free of Node APIs, DOM and `window`.
- Do not change the existing tests' expectations, the piano-mode analysis results, or
  `src/audio/piano-models/iowa.ts`.
- Do not download recordings or run `npm run piano -- analyze` on real data in this run.
- Comments in the code follow the existing style: plain sentences explaining why.

## Out of scope

- Mallet instruments, recordings, fetch scripts and new bank instruments (a later run).
- The comparison page (`tools/piano/compare.ts`, `compare.html`).
- Changing `src/audio/voices.ts`, `engine.ts` or `instruments.ts`.

## If blocked

If the bit-for-bit test in step 7 fails after your changes, find the synthesis change that alters
the old path and restore the old order of operations; do not change the expected values. If it
still fails, stop and report the actual values next to the expected ones. For any other step that
is wrong or impossible, stop and write what you found in `.handoff/report.md`.
