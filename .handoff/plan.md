## Goal

Port Drumline Radio's song-quality tools into Toneweft so a song can be checked for technical
soundness without listening: parse/clash/off-chord check, per-track song report, per-track
BS.1770 balance check, late-note and stall scheduler checks, and patch level/timbre tools.

The original sources are copied into `.handoff/drumline-tools/` (read-only reference; do not move
or edit them). Toneweft's `src/music` and `src/audio` are the same code as Drumline Radio's, so
the tools' imports of `src/...` modules work unchanged once paths are adjusted. Every browser
tool must start its own Vite server on a free port (as `balance.mjs` already does) and import
Toneweft modules straight from `src/` in the page. No tool may depend on a radio UI, a running
preview server, `src/songs`, or station names.

## Files to touch

Create:

- `tools/check/songs.check.ts` — from `.handoff/drumline-tools/check/songs.check.ts`
- `tools/check/vitest.config.mjs` — from `.handoff/drumline-tools/check/vitest.config.mjs`
- `tools/analysis/report.check.ts` — from `.handoff/drumline-tools/analysis/report.check.ts`
- `tools/analysis/vitest.config.mjs` — from `.handoff/drumline-tools/analysis/vitest.config.mjs`
- `tools/browser/cdp.mjs` — from `.handoff/drumline-tools/browser/cdp.mjs`
- `tools/browser/server.mjs` — new: shared Vite-server helper
- `tools/browser/gated-loudness.mjs` — from `.handoff/drumline-tools/browser/gated-loudness.mjs`
- `tools/browser/balance.mjs` — from `.handoff/drumline-tools/browser/balance.mjs`
- `tools/browser/late.mjs` — rewritten from `.handoff/drumline-tools/browser/late.mjs`
- `tools/browser/stall.mjs` — rewritten from `.handoff/drumline-tools/browser/stall.mjs`
- `tools/browser/levels.mjs` — from `.handoff/drumline-tools/browser/levels.mjs`
- `tools/browser/timbre.mjs` — from `.handoff/drumline-tools/browser/timbre.mjs`
- `tools/README.md` — new, Toneweft-only version of `.handoff/drumline-tools/README.md`
- `tests/gated-loudness.test.mjs` — from `.handoff/drumline-tools/tests/gated-loudness.test.mjs`
- `tsconfig.node.json` — new

Modify:

- `package.json` — scripts only
- `AGENTS.md` — Commands and Layout sections
- `README.md` — Scripts table and Layout block
- `docs/song-format.md` — new section on check annotations
- `docs/plan.md` — new section and roadmap items

## Steps

1. Run `npm ci`.

2. **Song check.** Copy `songs.check.ts` and its `vitest.config.mjs` to `tools/check/`.
   - Default `DIR` becomes `examples` (was `src/songs`).
   - Replace every `src/songs` mention in comments/usage text with `examples` or a generic
     `path/to/song.song`.
   - Keep `CHECK_DIR`, `SONG`, `CHECK_DETAIL`, `SIBLINGS`, `# chords:`, `# ok` behaviour exactly.
   - Fix import paths only if they differ (they should be `../../src/...`, unchanged).

3. **Song report.** Copy `report.check.ts` and its `vitest.config.mjs` to `tools/analysis/`.
   Default `PATH` becomes `examples/demo.song`. Update the usage comment to Toneweft paths.

4. **Shared server helper.** Create `tools/browser/server.mjs` exporting
   `async function startServer()` that creates a Vite dev server exactly as `balance.mjs` does
   (`root` = repo root via `resolve(import.meta.dirname, '../..')`, `logLevel: 'error'`,
   `server: { port: 0, strictPort: false }`), calls `listen()`, and returns
   `{ url, close }` where `url` is the server's local URL ending in `/` and `close()` closes the
   server. Use the same URL resolution `balance.mjs` uses today.

5. **cdp.mjs.** Copy to `tools/browser/cdp.mjs`, then:
   - Add `'/usr/lib64/chromium-browser/chromium-browser'` to `BROWSERS` after
     `'/usr/bin/chromium-browser'`.
   - Rename env var `EDGE_PATH` → `BROWSER_PATH` (keep `EDGE_PATH` as a fallback:
     `process.env.BROWSER_PATH ?? process.env.EDGE_PATH ?? ...`).
   - Profile prefix `radio-edge-` → `toneweft-browser-`; owner file `radio-check.pid` →
     `toneweft-check.pid`.
   - Remove the `DEFAULT_URL` export and the `RADIO_URL` env var.
   - Keep the exported function name `openEdge` and everything else unchanged.

6. **gated-loudness.** Copy `gated-loudness.mjs` to `tools/browser/` unchanged. Copy
   `tests/gated-loudness.test.mjs` to `tests/` unchanged (its import is
   `../tools/browser/gated-loudness.mjs`).

7. **balance.mjs.** Copy to `tools/browser/balance.mjs`, then:
   - Replace the inline `createServer` block with `startServer()` from `./server.mjs`.
   - Song argument: if the path exists use it; otherwise look up
     `examples/<name>.song`. Default argument when none is given: `examples/demo.song`.
   - Update usage comments to Toneweft paths (`npm run balance -- examples/demo.song`).
   - Keep all measurement logic, thresholds (`UNDER`, `OVER`), `# balance-ok`, `BALANCE_STRICT`,
     `BALANCE_GAPS`, `BALANCE_TIMEOUT`, `BALANCE_TRIES` exactly as they are. Keep the reference
     song names in comments but note they are Drumline Radio songs.

8. **late.mjs.** Rewrite `tools/browser/late.mjs` with the same `AudioScheduledSourceNode.start`
   instrumentation (via `Page.addScriptToEvaluateOnNewDocument`) but no UI:
   - `startServer()`, `openEdge()`, `goto(url)`.
   - In the page: import `parseSong` from `src/music/song.ts`, `Engine` from
     `src/audio/engine.ts`, `STYLES` from `src/music/roles.ts`; load song text with
     `import(url + 'examples/demo.song?raw')` (and `tests/fixtures/features.song?raw`); create one
     `AudioContext`, `new Engine(ctx)`, `engine.load(song)`, `engine.play()`. Store engine and both
     parsed songs on `window.__tw`.
   - Wait 1500 ms, reset `window.__late`, then: seek to 30%, 60%, 47%, 80%, 20% of
     `engine.duration` with 600 ms between; then `engine.setStyle()` through four different
     styles from `STYLES` with 800 ms between; then `engine.load(featuresSong); engine.play()`,
     wait 800 ms; then load the demo song again and play, wait 800 ms.
   - Print `JSON.stringify(window.__late)` (`{ n, late, min }`). Exit code 0 if `late === 0` and
     `n > 0`, else exit code 1.
   - Always close the browser and the server, also on error.
   - The headless browser may keep the `AudioContext` suspended without a gesture: launch flags
     in `cdp.mjs` already include autoplay handling if present; if the context stays
     `suspended`, call `ctx.resume()` in the page before `play()`. If it still never runs, add
     `--autoplay-policy=no-user-gesture-required` to the launch args in `cdp.mjs`.

9. **stall.mjs.** Rewrite `tools/browser/stall.mjs` the same way as step 8: own server, page
   loads `examples/demo.song?raw`, plays it, waits 2000 ms, resets `window.__late`, blocks the
   main thread 1500 ms, waits 1000 ms, prints `JSON.stringify(window.__late)`. Exit code 0 if
   `min >= -0.3` and `n > 0`, else 1. Always close browser and server.

10. **levels.mjs / timbre.mjs.** Copy both to `tools/browser/`. Replace the `url` argument and
    its `localhost:5173/drumline-radio/` default with `startServer()`; drop the URL from the
    argument lists and usage text; close the server at the end. Keep all measurement logic.

11. **tsconfig.node.json.** Create:
    ```json
    {
      "extends": "./tsconfig.json",
      "compilerOptions": { "types": ["vite/client", "node"] },
      "include": ["tools/**/*.ts", "tests", "vite.config.ts"]
    }
    ```
    If `tools/**/*.ts` fails to typecheck because of code copied unchanged from Drumline Radio,
    fix the types in the tool file (not in `src/`).

12. **package.json scripts.** Set:
    - `"typecheck": "tsc --noEmit && tsc --noEmit -p tsconfig.node.json"`
    - `"check:songs": "vitest run --config tools/check/vitest.config.mjs"`
    - `"report:song": "vitest run --config tools/analysis/vitest.config.mjs"`
    - `"balance": "node tools/browser/balance.mjs"`
    - `"check:late": "node tools/browser/late.mjs"`
    - `"check:stall": "node tools/browser/stall.mjs"`
    - `"levels": "node tools/browser/levels.mjs"`
    - `"timbre": "node tools/browser/timbre.mjs"`
    Keep `dev`, `build`, `test`, `preview` as they are. Do not add dependencies.

13. **tools/README.md.** Write a Toneweft-only README covering: Song check, Song report, Browser
    checks (balance, late, stall, levels, timbre), and `cdp.mjs`/`server.mjs`. Base the text on
    the matching sections of `.handoff/drumline-tools/README.md`, with Toneweft paths and npm
    script names. Omit the arranger, generator check, drift test, MIDI tools, icons, layout,
    offline, shot, loudness and tracks sections. State that every browser tool starts its own
    Vite server and needs no running server.

14. **docs/song-format.md.** Add a section `## Check annotations (comments)` documenting
    `# chords:` / `# chords @N:`, `# ok @<bar> <track> <note>: <reason>` and
    `# balance-ok [@<from>-<to>|@<bar>] <track>: <reason>`: they are comments to the parser and
    are read only by `npm run check:songs` and `npm run balance`. Copy the exact rules from
    `.handoff/drumline-tools/README.md`.

15. **AGENTS.md / README.md.** Add the new npm scripts to the Commands block and Scripts table,
    add `tools/` to the Layout blocks (`tools/  song checks, report, browser balance/scheduler
    checks`). In AGENTS.md "Before committing", add: for a new or changed song run
    `npm run check:songs` and `npm run balance -- <song>`; for scheduler changes run
    `npm run check:late` and `npm run check:stall`.

16. **docs/plan.md.** Add a section `## 15. Song quality tools` listing each ported tool, its
    command, and that they were ported from Drumline Radio `tools/`. Add to section 13 (Next
    steps), after item 6, without renumbering existing text beyond what is needed:
    game-specific checks still to build — a loop-seam check (no gap, click or cut tail at the
    loop point), a layer-balance check (balance with the boss layer off and on), and a headroom
    check (music loudness under a target so host SFX sit on top). Update `Last updated` is not
    needed.

## Acceptance

Run from the repo root, in order:

1. `npm test` exits 0, and its output includes `gated-loudness.test.mjs`.
2. `npm run typecheck` exits 0.
3. `npm run build` exits 0.
4. `npm run check:songs` exits 0, and its output includes `demo`.
5. `CHECK_DIR=tests/fixtures npm run check:songs` exits 0.
6. `SONG=examples/demo.song npm run report:song` exits 0 and prints a per-track line for each of
   `lead`, `pad`, `bass`, `drums`.
7. `npm run balance -- examples/demo.song` exits 0 and prints the per-section table with columns
   for `lead`, `pad`, `bass`, `drums`.
8. `npm run check:late` exits 0 and prints JSON with `"late":0`.
9. `npm run check:stall` exits 0 and prints JSON whose `min` is `>= -0.3`.
10. `npm run levels -- lead-saw:67` (or any two bank ids that exist in
    `src/audio/instruments.ts`, picked by the executor and recorded in the report) exits 0 and
    prints an RMS line per patch.
11. `npm run timbre -- synthwave <a lead patch name from the synthwave style>` exits 0 and prints a
    harmonic count. Record the exact command in the report.
12. `grep -rnE "drumline-radio/|src/songs|radio-edge|RADIO_URL|localhost:(4173|5173)" tools tests package.json`
    prints nothing (exit 1).
13. `git status --porcelain` lists only files from **Files to touch** (plus `.handoff/`).

## Parallel work

None — do it sequentially.

## Constraints

- Do not commit, push, or switch branches.
- A step may touch a file outside **Files to touch** when it has to; list every such file in the
  report under "outside the plan", one line each saying why.
- Do not change anything in `src/` except if a tool cannot work without it; if so, stop and
  report instead.
- Do not add runtime or dev dependencies. Do not add Playwright or Puppeteer; use `cdp.mjs`.
- Run one browser at a time. The VM has headless Chromium at
  `/usr/lib64/chromium-browser/chromium-browser` (or `/usr/bin/chromium-browser`) and 2 GB RAM.
- Do not edit or move files under `.handoff/drumline-tools/`.
- The only checks to run are the **Acceptance** commands; don't write or run extra end-to-end
  tests, and don't run a script against a server the plan doesn't set up. If something outside
  Acceptance fails, note it in the report and finish.
- Keep the style of the source files (comments, naming). Toneweft is TypeScript strict.

## Out of scope

- `tools/arranger/`, `tools/check/generators.mjs`, the drift test, `tools/midi/`,
  `tools/analysis/reference.mjs`, `tools/icons/`, and browser `layout`, `offline`, `shot`,
  `loudness`, `tracks`.
- Building the loop-seam, layer-balance or headroom checks (only document them in the plan).
- Any engine API work (`MusicEngine`, `dispose`, loops, layers).
- Changing balance thresholds or check heuristics.
- Fixing any musical issue the checks report in `examples/demo.song`.

## If blocked

- If headless Chromium cannot produce audio timing (context never leaves `suspended` even after
  step 8's fixes), finish every other step, mark Acceptance 8–9 as blocked in the report with the
  exact error, and stop.
- If `balance.mjs` depends on an engine detail that Toneweft lacks, stop and report the exact
  detail and line instead of changing `src/`.
- If an Acceptance command fails for a reason outside this plan, record the output and finish.
