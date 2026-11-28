## Goal

Three pieces of work in one run:

1. Fix a loop bug in `src/audio/engine.ts`: `scheduleLoopVolumes` runs on every scheduler tick
   after the first wrap instead of once per loop pass.
2. Add a dev-only **audition page**: `npm run audition -- <songs dir>` lists every `.song` in a
   folder with playback, loop-seam, layer and style controls, live reload when a file changes,
   per-song check results, an on-demand balance run, and a per-song notes box that saves to
   `<songs dir>/notes.md`. It is a review/listening tool, not an editor. It never ships in the
   library bundle.
3. A full **documentation pass** so every doc matches the code, plus a test that fails when npm
   scripts, `Engine` public members or track options are missing from the docs.

## Files to touch

- `src/audio/engine.ts` — loop-volume fix only
- `tools/check/analyze.ts` — new, pure song analysis extracted from `songs.check.ts`
- `tools/check/songs.check.ts` — use `analyze.ts`, same output
- `tools/audition/server.mjs` — new
- `tools/audition/index.html` — new
- `tools/audition/audition.ts` — new
- `tools/audition/notes.mjs` — new, pure notes.md read/merge helpers
- `tools/browser/audition.mjs` — new browser check
- `tools/browser/game-api.mjs` — add a `loop-volumes` sub-check
- `tests/notes.test.ts` — new
- `tests/docs.test.ts` — new
- `tsconfig.node.json` — include `tools/**/*.ts` already; add nothing unless needed
- `package.json` — scripts
- `README.md`, `AGENTS.md`, `docs/plan.md`, `docs/song-format.md`, `docs/workflow.md` (new),
  `tools/README.md`

## Steps

1. Run `npm ci`. Then save baselines (outside the repo):
   `CHECK_DETAIL=1 npm run check:songs > /tmp/check-examples.before.txt 2>&1` and
   `CHECK_DIR=tests/fixtures CHECK_DETAIL=1 npm run check:songs > /tmp/check-fixtures.before.txt 2>&1`.

2. **Loop-volume fix** (`src/audio/engine.ts`, `tick()`): call
   `this.scheduleLoopVolumes(segment, this.loopValue)` only when `segment.offset > 0`,
   `this.loopValue` is set, and `segment.songFrom === this.loopValue.start` (the first segment of
   a new pass). Change nothing else in the scheduler.

3. **`loop-volumes` sub-check** (`tools/browser/game-api.mjs`): add a fifth sub-check using the
   existing inline 240 BPM 4-bar song with the base track given `vol@2-3=0.3..1` (check
   `docs/song-format.md` for exact ramp syntax). Before playing, wrap
   `AudioParam.prototype.cancelScheduledValues` in the page to count calls. `setLoop({ fromBar: 2,
   toBar: 3 })`, play, wait 1 s, reset the counter, wait 4 s (about two wraps), read it. Pass if
   the count is `<= 3 * (number of tracks) * 3` (at most three wraps' worth) and the existing late
   instrumentation shows `late === 0`. Print it as a JSON line like the others; include it in the
   final `ok`.

4. **Extract song analysis** to `tools/check/analyze.ts` (pure TS: imports only from `src/`,
   no `node:` modules, no vitest), so the browser page can use it:
   ```ts
   export interface SongAnalysis {
     ok: boolean; errors: string[];        // parse errors (first 3) when !ok
     seconds: number; bars: number;
     clashes: number; explained: number; offChord: number | null;  // null: no `# chords:`
     clashByTrack: Record<string, number>;
     details: string[];                     // the CHECK_DETAIL lines
     unusedOk: string[];
   }
   export function analyzeSong(text: string): SongAnalysis
   ```
   Move `parseOkLines`, the clash counting, `# chords:` off-chord counting and detail-line
   building out of `songs.check.ts` into it. `songs.check.ts` keeps file discovery, env vars,
   `SIBLINGS`, printing and pass/fail, and calls `analyzeSong`. Its printed output must be
   byte-identical to the step 1 baselines.

5. **Notes helpers** `tools/audition/notes.mjs` (pure ESM, no I/O):
   - `parseNotes(markdown) → Map<string, string>`: sections are `## <song file name>` headings;
     text under each heading up to the next `## ` is that song's note (trimmed). Text before the
     first heading is ignored on read.
   - `mergeNote(markdown, song, text) → string`: replaces that song's section (or appends
     `## <song>\n\n<text>\n` at the end), keeps every other section and any preamble unchanged;
     empty `text` removes the section. A new file starts with `# Audition notes\n\n`.
   - `tests/notes.test.ts`: parse empty/one/two sections; merge add, replace, remove, preamble
     kept, other sections byte-identical.

6. **Audition server** `tools/audition/server.mjs`:
   - `export async function startAudition(dir, { port = 0 } = {}) → { url, close }`; when run
     directly (`node tools/audition/server.mjs [dir]`, default `examples`), starts it on port
     5180 (fall back to a free port), prints `Audition: <url>` and the folder, and runs until
     Ctrl+C.
   - Creates a Vite dev server with `root` = repo root, `logLevel: 'error'`, and a plugin that
     serves `tools/audition/index.html` at `/` (via `configureServer` middleware or by setting
     the page path; the URL printed must open the audition page) and these JSON endpoints, all
     reading from the absolute `dir` on every request:
     - `GET /__audition/songs` → `[{ file, text }]` for every `*.song` directly in `dir`, sorted.
     - `GET /__audition/notes` → `{ notes: { [file]: text } }` from `dir/notes.md` (empty if absent).
     - `POST /__audition/notes` body `{ file, text }` → writes `dir/notes.md` with `mergeNote`;
       reject a `file` that is not an existing `*.song` in `dir` (400).
     - `POST /__audition/balance` body `{ file }` → runs
       `node tools/browser/balance.mjs <abs path> [style]` as a child process (one at a time; 409
       if one is running), returns `{ code, output }` with stdout+stderr.
   - Watches `dir` with `server.watcher.add(dir)`; on add/change/unlink of a `*.song` sends
     `server.ws.send({ type: 'custom', event: 'audition:changed', data: { file } })`.
   - `close()` closes the Vite server.

7. **Audition page** `tools/audition/index.html` + `tools/audition/audition.ts`:
   - Same visual language as the repo's `index.html` (dark, monospace), layout works at 360 px
     wide. One shared `AudioContext` created on first click; one `Engine`.
   - Fetches songs and notes; renders one **cue card** per song: file name, title, style, key,
     tempo, bars, duration, layers; check line from `analyzeSong` (`parse error: …` in red, else
     `N clashes (+E explained) · off-chord N|–`).
   - Card controls: Play/Stop (playing one card stops the other), style `<select>`
     (`STYLES`), Loop checkbox with `from`/`to` bar number inputs (default whole song: first
     numbered bar to last), **Seam** button (sets the loop if off, seeks to
     `max(loop.start, loop.end - 2 bars' seconds)` and plays), one checkbox per layer other than
     `base` (unchecked = `setLayerVolume(layer, 0, 1.5)`, checked = `1`, default checked),
     position display `bar N · m:ss`, **Run balance** button showing the returned output in a
     `<pre>`, and a notes `<textarea>` with **Save note** (POSTs, shows `Saved`).
   - Invalid loop input (the engine throws `RangeError`) shows the message on the card, never
     throws out of the handler.
   - Live reload: `import.meta.hot.on('audition:changed', …)` re-fetches songs and re-renders
     the changed card, keeping its notes textarea contents if unsaved. If the changed song is
     playing: remember position, loop and layer volumes, `load` the new song, restore loop (clear
     it if now invalid) and layer volumes, `seek` to the old position (clamped) and play.
   - Exposes `window.__audition = { engine, cards }` (cards: array of `{ file, title }`) for the
     browser check.

8. **Browser check** `tools/browser/audition.mjs` (`npm run check:audition`): copy
   `examples/demo.song` into a fresh `mkdtemp` folder, `startAudition(tmp)`, `openEdge()`,
   open the URL. Check, printing one JSON line each and a final `{ "ok": … }`, exit 0 only if all
   pass, always closing browser, server and deleting the temp folder:
   - `cards`: `window.__audition.cards` has one entry with file `demo.song`; the card text
     contains `clashes`.
   - `play`: click the card's Play; after 1 s `engine.playing === true`.
   - `layer`: uncheck the `boss` layer checkbox; after 2 s `engine.getLayerVolume('boss') === 0`.
   - `notes`: type `too bright` in the notes box, click Save note; after 0.5 s
     `<tmp>/notes.md` contains `## demo.song` and `too bright`.
   - `reload`: rewrite `<tmp>/demo.song` with its `title:` changed to `Reloaded Demo`; within
     3 s the card text contains `Reloaded Demo` and `engine.playing === true`.
   Do not run Run balance in this check.

9. **package.json**: add `"audition": "node tools/audition/server.mjs"` and
   `"check:audition": "node tools/browser/audition.mjs"`. Confirm `npm run build` does not bundle
   anything from `tools/audition` (library entry is `src/index.ts`).

10. **Documentation pass.** Read the current code first; every statement must match it.
    - `README.md` — rewrite with these sections: what Toneweft is (one paragraph); Status (what
      works now); Quick start (`npm install`, `npm run dev`, `npm run audition`); Library API with
      runnable snippets for `parseSong`, `new Engine(ctx, { destination, masterChain })`, `load`,
      `play`/`pause`/`seek`, `setStyle`, `setVolume`, `setLoop`, `setLayerVolume`,
      `getLayerVolume`, `layers`, `loop`, `position`, `duration`, `playing`, `onEnded`,
      `levels`, `dispose`, `renderSong` + `encodeWav`; a short Game integration example (host
      `AudioContext` + music bus, `masterChain: false`, resume on first gesture, boss layer
      fade, dispose on teardown); Writing songs (link to `docs/song-format.md` and
      `docs/workflow.md`); Scripts table listing **every** `package.json` script; Layout;
      Roadmap (custom styles / dark-fantasy style, `loop:` header, optional radio metadata
      headers, headroom and layer-balance checks, publish); License.
    - `docs/workflow.md` (new) — the composing workflow for a game developer or an agent: write
      a cue sheet (include a copyable template: cue name, game state, mood, tempo, key/mode,
      bars, loop bars, layers and what each adds, style, notes); write the `.song` files;
      `npm run check:songs` / `report:song` / `balance`; `npm run audition -- <dir>` to listen;
      write notes in the page; the agent reads `notes.md` and revises; hand-editing tips; wiring
      the songs into a game with `setLoop` and `setLayerVolume`.
    - `docs/song-format.md` — make sure every track option the parser accepts is documented
      (`role`, `inst`, `vol`, `vol@…`, `vol.<style>`, `inst.<style>`, `pan`, `layer`) and that
      the header table matches `REQUIRED_HEADER_KEYS` and the optional keys in
      `src/music/song.ts`.
    - `tools/README.md` — add `audition` and `check:audition`; make sure every tool script is
      described.
    - `AGENTS.md` — update Read-before-changing (add `docs/workflow.md`), Commands (every npm
      script), Layout (add `tools/audition/`), Current state, Current known limitations, and Next
      milestone (custom style registration or a dark-fantasy style; `loop:` header; optional
      radio metadata headers; headroom and layer-balance checks). Add `check:audition` to the
      before-committing list for audition changes. Product boundary: state that the audition page
      is a dev-only review tool and that an editor/DAW is still out of scope.
    - `docs/plan.md` — Status line: "game API and audition page done; custom styles next";
      §5.3 Current state and §6 current limitations updated; §10 phases marked; §11 Testing lists
      every check; §13 Next steps renumbered with done items marked done; add the audition page
      to §15 (rename to "Song quality and audition tools"). Keep every other section's text.

11. **Docs coverage test** `tests/docs.test.ts` (Vitest, `node:fs` reads):
    - every key of `package.json` `scripts` appears as `` `npm run <key>` `` or `` `npm <key>` ``
      (for `test`) in `README.md` or `tools/README.md`;
    - every public `Engine` member — names found in `src/audio/engine.ts` with
      `/^  (?:get )?([a-z]\w*)\(/gm`, excluding `constructor` and `bookOffline` (internal) and any
      line starting with `  private` — appears in `README.md`;
    - every track option key handled in `src/music/song.ts` (the fixed list `role`, `inst`,
      `vol`, `vol@`, `vol.`, `inst.`, `pan`, `layer`) appears in `docs/song-format.md`;
    - `docs/workflow.md` exists and mentions `npm run audition`.
    Include `tests/docs.test.ts` in `tsconfig.node.json` (it already includes `tests`).

## Acceptance

Run from the repo root, in order:

1. `npm test` exits 0, and the output includes `tests/notes.test.ts` and `tests/docs.test.ts`.
2. `npm run typecheck` exits 0.
3. `npm run build` exits 0, and `grep -c audition dist/toneweft.js` prints `0`.
4. `CHECK_DETAIL=1 npm run check:songs > /tmp/check-examples.after.txt 2>&1; diff <(grep -v -E 'Start at|Duration|[0-9]ms' /tmp/check-examples.before.txt) <(grep -v -E 'Start at|Duration|[0-9]ms' /tmp/check-examples.after.txt)` prints nothing (run in bash).
5. Same for `CHECK_DIR=tests/fixtures` with the fixtures baseline: no diff.
6. `npm run check:late` exits 0 with `"late":0`.
7. `npm run check:stall` exits 0.
8. `npm run check:game-api` exits 0; output includes a `loop-volumes` line with `"pass":true`
   and the last line is `{"ok":true}`.
9. `npm run check:audition` exits 0 and its last line is `{"ok":true}`.
10. `timeout 8 npm run audition -- examples; test $? -eq 124` succeeds (server stays up until
    killed) and the output contains `Audition: http`.
11. `git status --porcelain` lists only files from **Files to touch** (plus `.handoff/`).

## Parallel work

None — do it sequentially.

## Constraints

- Do not commit, push, or switch branches.
- A step may touch a file outside **Files to touch** when it has to; list every such file in the
  report under "outside the plan", one line each saying why.
- Follow `AGENTS.md` architecture rules. `src/` changes are limited to step 2. The audition page
  may import from `src/` and `tools/check/analyze.ts`; nothing in `src/` may import from
  `tools/`.
- No new dependencies (runtime or dev). Use Vite, Node built-ins and `tools/browser/cdp.mjs`.
- Do not change balance thresholds or the behaviour of existing tools other than the
  `songs.check.ts` refactor (identical output) and the added `game-api` sub-check.
- Run one browser at a time. Headless Chromium is at
  `/usr/lib64/chromium-browser/chromium-browser` or `/usr/bin/chromium-browser`.
- The only checks to run are the **Acceptance** commands; don't write or run extra end-to-end
  tests, and don't run a script against a server the plan doesn't set up. If something outside
  Acceptance fails, note it in the report and finish.
- Docs: plain, specific sentences; no marketing language; every command shown must work.

## Out of scope

- Editing songs in the page (no editor, piano roll or score editing).
- A read-only score view or level meters in the page.
- Custom styles, a `loop:` header, optional metadata headers, headroom/layer-balance checks.
- Loop/layer support in `renderSong()`.
- Publishing the package.

## If blocked

- If the `songs.check.ts` output cannot be kept identical, stop after step 4 and report the diff.
- If Vite cannot serve `tools/audition/index.html` at `/`, serve it at `/tools/audition/` and
  print that URL instead; record it in the report.
- If headless Chromium cannot run the audition check, finish everything else, mark Acceptance 9
  blocked with the exact error, and finish.
- If an Acceptance command fails for a reason outside this plan, record the output and finish.
