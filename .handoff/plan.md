## Goal

An independent code review of Toneweft's measured-instrument code: the synthesis in
`src/audio/measured.ts` and how patches use it, and the dev-only measuring tools in `tools/measure/`.
Write the findings to `.handoff/results/review.md`. Change no file outside `.handoff/`.

## Files to touch

- `.handoff/results/review.md` (new: the review)
- `.handoff/results/*` (optional: small scripts or outputs that back a finding)
- `.handoff/report.md`

Files to review (read every one in full; do not edit them):

- `src/audio/measured.ts`, `src/audio/patches.ts` (the `measured` / `piano` fields and `measuredPart`),
  `src/audio/voices.ts` (`measuredBuffer`, `warmMeasuredNote` and the measured part of `playSynth`),
  `src/audio/engine.ts` (`warmMeasured`, `warmStep`), `src/index.ts` (measured exports and the
  deprecated aliases)
- `tools/measure/cli.ts`, `analyze.ts`, `split.ts`, `match.ts`, `model.ts`, `dsp.ts`, `notes.ts`,
  `wav.ts`, `fetch.ts`, `compare.ts`, `compare-server.ts`, `compare.html`, and the six
  `tools/measure/fetch-*.mjs` scripts
- `tests/piano.test.ts`, `tests/measure-tools.test.ts`
- Context only: `docs/measured-instruments.md`, `AGENTS.md`, `tools/README.md`

## Steps

1. Run `npm ci`. Append the outcome to `.handoff/report.md`.
2. Run `npm test`. Append the result (pass/fail counts) to `.handoff/report.md`.
3. Read every file under "Files to review" in full.
4. Look for, in this order of importance:
   1. Correctness bugs: wrong conditions, off-by-one, wrong units (samples vs seconds, cents vs
      ratios, dB vs linear), NaN/Infinity paths, division by zero, empty-array cases, state that
      leaks between calls, cache keys that miss an input, mismatches between `packMeasuredModel`
      and `unpackMeasuredModel`, a doc comment that says something the code does not do.
   2. Naming: names that say "piano" for something generic, or names that mislead about what a
      function does or returns. (`DEFAULT_PIANO`, `pianoStrings`, the `piano` analysis mode and the
      deprecated `piano` patch field and aliases are intentional; do not report those.)
   3. Modularity: code duplicated across files, functions doing several unrelated jobs, a helper
      in the wrong module, dead code (exported or internal, never used: check with `grep -rn`).
   4. Test gaps for behaviour that a plausible change could break without any test failing.
5. For each correctness finding, try to prove it: write a small script under `.handoff/results/`
   (run with `node`; Node 24 runs `.ts` directly, e.g. `node .handoff/results/check-1.ts`) that
   shows the wrong output, and quote its output in the review. If it cannot be shown, mark the
   finding "unproven" and say why.
6. Write `.handoff/results/review.md`: one section per finding, most severe first, at most 20
   findings. Each finding has: `file:line`, category (correctness, naming, modularity,
   test-gap), severity (high, medium, low), what is wrong, a concrete failure (input → wrong
   result), the evidence (script output or the exact lines), and the smallest fix in one or two
   sentences. End with a short "Looked at and fine" list of the areas checked that had no
   findings. Do not pad: if there are few real findings, write few.
7. Append a one-line summary (finding counts by severity) to `.handoff/report.md`.

## Acceptance

- `test -s .handoff/results/review.md && echo ok` prints `ok`.
- `git status --porcelain -- . ':(exclude).handoff'` prints nothing.
- `npm test` exits 0.

## Parallel work

None — do it sequentially.

## Constraints

- Do not commit, push, or switch branches.
- Review only: do not edit, format, rename or delete any file outside `.handoff/`. Fixes are
  described in the review, never applied.
- The audio recordings (`recordings/`) are git-ignored and not in the clone; do not try to
  download them or run `npm run measure -- analyze`. Use synthetic signals in scripts instead.
- The only checks to run are the Acceptance commands and your own small scripts under
  `.handoff/results/`. Don't write or run extra end-to-end tests, browsers or servers.
- Write every output the report needs under `.handoff/results/` in the repo clone, never under
  `/tmp`. Append each step's outcome to `.handoff/report.md` as soon as the step finishes.
- If a file outside the plan has to be touched, list it in the report under "outside the plan"
  with the reason.

## Out of scope

- Song, style, sfx, CLI (`src/cli/`) and other engine code not listed above.
- Performance tuning, formatting and style preferences.
- Changing any code.

## If blocked

Write what you have to `.handoff/results/review.md`, note in `.handoff/report.md` what blocked
you, and stop.
