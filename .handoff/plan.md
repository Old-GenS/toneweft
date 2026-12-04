## Goal

Toneweft (browser-first text-score music engine, extracted from Drumline Radio on 2026-11-28) is
missing two loudness tools that Drumline Radio gained afterwards in its commit `1205bf8`
("Composing tools: patch levels, compose:check, playing-loudness bass rule", 2026-12-03). Port
them, and also ship the measured table in the library so host apps (Tabweft, the games) can
level-match instruments at runtime:

1. `npm run patch-levels [-- --write] [style]`: every bank instrument's playing loudness (BS.1770
   gated, LU) at `vol=1`, measured through the balance check, written to `docs/patch-levels.md`
   and to a generated library module `src/audio/patch-levels.ts`.
2. `PATCH_LOUDNESS` and `volumeForLoudness()` exported from `src/index.ts`.
3. The balance check's bass rule compares the bass with the lead by playing loudness, as every
   other part already is.
4. A read-only `Engine.volume` getter returning the master volume last set with `setVolume()`.

Read `AGENTS.md`, `README.md`, `docs/plan.md`, `docs/workflow.md`, `tools/README.md`,
`tools/browser/balance.mjs`, `tools/browser/levels.mjs`, `src/audio/instruments.ts`,
`src/index.ts`, `tests/docs.test.ts` and `skills/toneweft/SKILL.md` first. AGENTS.md's rules apply.

The Drumline Radio source to port from is copied into `.handoff/ref/` (not tracked by git; do
not move it into the repo): `patch-levels.mjs` (its tool), `audition.ts` (its `src/ui/audition.ts`,
for the `PHRASES` table), `balance-1205bf8.diff` (the `tools/browser/balance.mjs` change in commit
`1205bf8`) and `patch-levels.md` (its generated table, for comparison). Same author and licence
(MIT): copying is allowed, with credit to Drumline Radio in the file headers and the report.

## Files to touch

- `tools/browser/patch-levels.mjs` (new): the measuring tool
- `tools/browser/patch-phrases.mjs` (new): the audition phrase per family (plain ESM data)
- `src/audio/patch-levels.ts` (new, generated): `PATCH_LOUDNESS` data
- `src/audio/loudness.ts` (new): `volumeForLoudness()` (pure)
- `src/index.ts`: export both
- `src/audio/engine.ts`: the `volume` getter only
- `docs/patch-levels.md` (new, generated)
- `tools/browser/balance.mjs`: the playing-loudness bass rule
- `package.json`: script `"patch-levels": "node tools/browser/patch-levels.mjs"` only
- `tests/loudness.test.ts` (new)
- `README.md`, `AGENTS.md` (commands list), `docs/workflow.md`, `docs/plan.md`,
  `tools/README.md`, `skills/toneweft/SKILL.md` (and its `references/` if they list tools):
  document the tool, the table and the export

## Steps

1. Run `npm ci`.
2. `tools/browser/patch-phrases.mjs`: export `PHRASES`, keyed by the families in `FAMILIES`
   (`leads`, `keys`, `pads`, `basses`, `kits`), each `{ role, bars }`, with the same phrases as
   Drumline's `src/ui/audition.ts`. Header comment crediting Drumline Radio.
3. `tools/browser/patch-levels.mjs`, following Drumline's tool:
   - It runs from the repo (a maintainer tool, like `levels`): resolve the root from the file,
     list every instrument from `FAMILIES` (load `src/audio/instruments.ts` through a Vite server
     with `configFile: false`, as other tools do), write temporary songs (outside the repo, in
     `os.tmpdir()`) with one track per instrument in its own 6-bar slot (4 bars of its family's
     phrase, then rests; 20 instruments per song), and run `tools/browser/balance.mjs` on each
     with one section covering the whole song, reading each track's playing loudness from the
     section row, exactly as Drumline's tool does.
   - Song headers must be ones Toneweft's parser accepts (Drumline's radio-only headers such as
     `category:` and `hidden:` are not Toneweft headers; drop them).
   - Without `--write`: print the markdown table. With `--write`: write `docs/patch-levels.md`
     (header text adapted from Drumline's, naming this tool and `npm run patch-levels`) and
     `src/audio/patch-levels.ts`: a header comment (generated, do not edit, how to regenerate,
     measured in which style, credit), then
     `export const PATCH_LOUDNESS: Readonly<Record<string, number>> = { ... }` with every bank id
     -> LU at `vol=1`, one decimal (use the unrounded balance value if available; otherwise the
     integer it prints), in bank order.
   - Exit nonzero if any instrument could not be measured, naming it.
4. `src/audio/loudness.ts`: `export function volumeForLoudness(id: string, targetLu: number):
   number | null` returns the `vol` that brings instrument `id` to `targetLu` playing loudness:
   `10 ** ((targetLu - PATCH_LOUDNESS[id]) / 20)` (check in `src/audio/engine.ts` that `vol` is a
   linear gain on the track; if it is not, invert the real law and say so in the report), or null
   for an unknown id. No clamping (callers clamp). Doc comment says the numbers are measured
   before the style's effects, so they hold in every style, and that `vol` above 1 needs
   `vol.<style>=` per the song format.
5. `src/index.ts`: export `PATCH_LOUDNESS` and `volumeForLoudness`.
6. `tools/browser/balance.mjs`: apply Drumline's `1205bf8` change: the bass-over-lead rule uses
   playing loudness (`play`) for both parts, the "lead effectively silent" guard uses the lead's
   playing loudness, the flag text says `LU over <lead> while playing`, and the header and inline
   comments are updated as in Drumline. Do not change the other rules or thresholds.
6b. `src/audio/engine.ts`: add `get volume(): number`, returning the master volume last set with
   `setVolume()` (1 before any call), next to the other getters, with a doc comment. Document it
   wherever `tests/docs.test.ts` requires `Engine` members to be documented (README/plan), and add
   a unit test if the existing engine tests can construct an `Engine` without Web Audio; if not, say
   so in the report.
7. Run `npm run patch-levels -- --write` to generate `docs/patch-levels.md` and
   `src/audio/patch-levels.ts`.
8. `tests/loudness.test.ts`: every key of `INSTRUMENTS` has a finite `PATCH_LOUDNESS` entry and
   no extra keys exist; `volumeForLoudness('x-unknown', -20)` is null; for a real id,
   `volumeForLoudness(id, PATCH_LOUDNESS[id])` is 1 and 6 LU louder gives about 1.995; both
   exports are reachable from `src/index.ts`.
9. Docs: README (commands and a short "Level-matching instruments" note with the export), AGENTS.md
   commands list (`npm run patch-levels`, and that `npm run patch-levels -- --write` must be rerun
   and committed after changing a patch's gain), `docs/workflow.md` (use the table to set starting
   `vol`), `docs/plan.md` (current state: tools ported from Drumline `1205bf8`; library exports the
   table), `tools/README.md`, `skills/toneweft/SKILL.md` (point composers at
   `node_modules/toneweft/docs/patch-levels.md` for starting volumes). `tests/docs.test.ts` must
   pass (it checks npm scripts are documented).
10. Run the Acceptance commands and write the report, including the generated table and the
    balance output.

## Acceptance

- `npm run patch-levels -- --write` exits 0; `docs/patch-levels.md` and `src/audio/patch-levels.ts`
  exist and list every bank instrument.
- `npm test` exits 0, including `tests/loudness.test.ts` and `tests/docs.test.ts`.
- `npm run typecheck` exits 0.
- `npm run build` exits 0, and `grep -c PATCH_LOUDNESS dist/toneweft.js` prints a number above 0.
- `npm run balance -- examples/demo.song` runs to the end; put its output in the report.
- `npm run check:songs` exits 0.
- `git diff --stat -- src/music` prints nothing (no change under `src/music/`).

## Parallel work

None — do it sequentially.

## Constraints

- Do not commit, push, or switch branches.
- A step may touch a file outside **Files to touch** when it has to, but list every such file in
  the report under "outside the plan", one line each saying why.
- No runtime dependencies; `src/` stays dependency-free and `src/audio/loudness.ts` and
  `src/audio/patch-levels.ts` are pure (no Web Audio, no DOM).
- Don't change any instrument, style, the engine's sound (the `volume` getter is the only engine
  change), or any threshold in the balance check
  other than the bass rule's switch to playing loudness.
- Don't commit, move or edit `.handoff/ref/`; it is only read.
- Don't add Drumline's `compose:check` or song-report changes; they are out of scope.
- Code style as the repo: TypeScript strict, LF, UTF-8, 2-space indents, prose at 100 columns.
- The only checks to run are the Acceptance commands; don't write or run extra end-to-end tests,
  and don't run a script against a server or service the plan doesn't set up for it. If something
  outside Acceptance fails, note it in the report and finish.

## Out of scope

- `compose:check`, the song report's flat-velocity and phrase-shape changes from `1205bf8`.
- Changing patch gains to even out loudness.
- A CLI command for patch levels.

## If blocked

If `balance.mjs` cannot measure a chunk (deadline, timeout), lower the chunk size and retry; if it
still fails, report which instruments are missing and finish everything else. The **Reference**
below summarises the files in `.handoff/ref/`.

## Reference

Drumline Radio `src/ui/audition.ts` phrases (family: role, bars):

- leads: lead, `| v=96 C5/8 D5/8 E5/8 G5/8 A5/4 G5/8 E5/8 | D5/4. E5/8 C5/2 |`
- keys: chords, `| v=92 C4/8 E4/8 G4/8 C5/8 v=70 E5/8 C5/8 G4/8 E4/8 | v=100 [C4 E4 G4]/2 [F4 A4 C5]/2 |`
- pads: pad, `| v=90 [C4 E4 G4]/1 | [A3 C4 E4]/1 |`
- basses: bass, `| v=100 C2/4. C2/8 G2/4 C3/4 | F2/4. F2/8 G2/2 |`
- kits: drums, `| v=100 [k h]/8 h/8 [s h]/8 h/8 [k h]/8 [k h]/8 [s h]/8 oh/8 | [k cr]/4 tm/8 tm/8 tl/8 tl/8 s/4 |`

Each audition song plays the phrase twice (4 bars). Drumline's tool: SLOT = 6 bars per patch,
CHUNK = 20 patches per render, runs `node tools/browser/balance.mjs <song> <style> <totalBars>`,
finds the row matching `/^\s*1-\d+\s/`, strips bracketed low-band cells `(-NN)`, and reads the
cells after the first two columns in track order, taking the number before `/`.

Drumline's balance.mjs change in `1205bf8`: the bass rule compares `x.l.play - lead.l.play`
(was `.loud`), guards with `lead.l.play > -45` (was `.loud`), and flags
`${where}: ${x.t.id} (bass) is ${Math.round(over)} LU over ${lead.t.id} while playing`.
