## Goal

Make Toneweft usable the way a game developer would use it: installed from GitHub
(`npm install github:Old-GenS/toneweft#<commit>`) into another project, with a `toneweft` command
that runs the song tools against that project's own files:

```bash
npx toneweft check <dir|song>
npx toneweft report <song>
npx toneweft balance <song> [style|all] [bars]
npx toneweft audition <dir> [--host]
npx toneweft --help
```

Today `dist/` is git-ignored with no `prepare` step (a git install gets no built code), the
package ships only `dist/`, and the tools only run from inside this repo.

## Files to touch

- `package.json` — `bin`, `files`, `scripts` (`prepare`, `build:*`), `peerDependencies`,
  `peerDependenciesMeta`
- `bin/toneweft.mjs` — new, CLI entry (plain ESM, no build needed)
- `tools/cli/check.ts` — new, `check` command body
- `tools/cli/report.ts` — new, `report` command body
- `tools/analysis/report.ts` — new, pure report builder extracted from `report.check.ts`
- `tools/analysis/report.check.ts` — use `report.ts`, same output
- `tools/check/songs.check.ts` — only if needed to share code with `tools/cli/check.ts`; output
  must stay identical
- `vite.cli.config.ts` — new, builds the Node CLI bundle
- `tsconfig.node.json` — include `vite.cli.config.ts` if needed
- `tools/browser/balance.mjs`, `tools/audition/server.mjs` — only what is needed to run from an
  installed package (see steps 6–7)
- `tests/cli.test.ts` — new
- `tests/docs.test.ts` — extend for CLI commands
- `README.md`, `AGENTS.md`, `tools/README.md`, `docs/workflow.md`, `docs/plan.md`

## Steps

1. Run `npm ci`. Save baselines outside the repo:
   `SONG=examples/demo.song npm run report:song > /tmp/report.before.txt 2>&1` and
   `CHECK_DETAIL=1 npm run check:songs > /tmp/check.before.txt 2>&1`.

2. **Extract the report** into `tools/analysis/report.ts` (pure TS: imports from `src/` only, no
   `node:` modules, no vitest): `export function reportSong(text: string, options?: { verbose?:
   boolean }): string` returning exactly the text `report.check.ts` prints today (throw an
   `Error` with the parse errors if the song does not parse). `report.check.ts` keeps env
   handling, reads the file and prints `reportSong(...)`. Output must match the baseline (ignore
   vitest timing lines).

3. **CLI command bodies** (pure TS, `node:fs`/`node:path` allowed, no vitest):
   - `tools/cli/check.ts`: `export function runCheck(target: string, options: { detail?:
     boolean }): { code: number; output: string }`. `target` is a folder (every `*.song` directly
     in it, sorted) or one `.song` file. Uses `analyzeSong` from `tools/check/analyze.ts`. Prints
     one line per song in the same format as `npm run check:songs` (name, length, clash summary,
     `(+N explained)`, off-chord count), the detail lines when `detail`, and a final summary line
     `N songs, M parse errors`. `code` is 1 if any song fails to parse or the target has no songs,
     else 0.
   - `tools/cli/report.ts`: `export function runReport(file: string, options: { verbose?: boolean
     }): { code: number; output: string }` using `reportSong`.

4. **CLI bundle** `vite.cli.config.ts`: Vite library build, entry `tools/cli/index.ts` (create it:
   re-exports `runCheck` and `runReport`), `formats: ['es']`, output `dist/cli.js`, target
   `node22`, `ssr: true` (or `build.ssr`), externalize every `node:` builtin and `vite`. It must
   not empty `dist/` (`emptyOutDir: false`). The bundle inlines `src/` and `tools/check/analyze.ts`
   so Node can run it without TypeScript.

5. **`bin/toneweft.mjs`** (`#!/usr/bin/env node`, plain ESM):
   - `toneweft --help` / no args: prints usage listing the four commands and their arguments,
     exit 0. Unknown command: usage to stderr, exit 2.
   - `check <dir|song> [--detail]` → `runCheck` from `../dist/cli.js`; print output; exit code.
   - `report <song> [--verbose]` → `runReport`.
   - `balance <song> [style|all] [bars]` → spawn `process.execPath` with
     `<package root>/tools/browser/balance.mjs` and the args (song resolved to an absolute path
     from the caller's cwd), stdio inherited, exit with its code. `BALANCE_*` env vars pass
     through.
   - `audition <dir> [--host]` → import `<package root>/tools/audition/server.mjs` and run its CLI
     path: export a `main(argv)` function from `server.mjs` that does what the
     `if (import.meta.url === ...)` block does today, and call it; keep the block calling
     `main(process.argv.slice(2))`. Resolve `<dir>` from the caller's cwd.
   - If `vite` cannot be imported for `balance`/`audition`, print
     `toneweft balance/audition need vite: npm install -D vite` and exit 1.
   - Package root = `new URL('..', import.meta.url)`.

6. **Run from an installed package.** `balance.mjs`, `server.mjs` and the browser pages import
   Toneweft modules from `src/` through a Vite server rooted at the package directory. Make sure
   this works when the package sits in a consumer's `node_modules/toneweft/`:
   - Vite `root` stays the package root (already `resolve(import.meta.dirname, '../..')`).
   - Set `configFile: false` in both `createServer` calls so a consumer's or the package's
     `vite.config.ts` is never loaded (and the repo's own `vite.config.ts` test settings never
     matter). Keep `logLevel: 'error'`.
   - Set `server.fs.allow` to `[packageRoot, songFolder]` where needed so files outside the
     package root (the consumer's songs) are allowed; songs are read by Node and sent as text or
     JSON anyway, so this is a safeguard.
   - Do not change measurement logic, thresholds or page behaviour.

7. **package.json**:
   - `"bin": { "toneweft": "./bin/toneweft.mjs" }`
   - `"files": ["dist", "bin", "src", "tools/audition", "tools/browser", "tools/check/analyze.ts",
     "tools/analysis/report.ts", "README.md", "LICENSE", "docs"]` — `tools/check/songs.check.ts`,
     vitest configs and tests are not shipped.
   - scripts: `"build:lib": "vite build && tsc -p tsconfig.types.json"`,
     `"build:cli": "vite build -c vite.cli.config.ts"`,
     `"build": "npm run typecheck && npm run build:lib && npm run build:cli"`,
     `"prepare": "npm run build:lib && npm run build:cli"` (no typecheck, so a git install builds
     fast).
   - `"peerDependencies": { "vite": ">=6" }`, `"peerDependenciesMeta": { "vite": { "optional":
     true } }`. No new `dependencies`.
   - Keep every existing script working.

8. **`tests/cli.test.ts`** (Vitest, imports the TS sources, not `dist/`): `runCheck` on
   `examples` (code 0, output contains `demo.song` and `1 songs, 0 parse errors` or the exact
   summary format you chose), on `examples/demo.song`, on an empty temp folder (code 1), and on a
   temp folder with a broken song (code 1, output contains `PARSE ERROR`); `runReport` on
   `examples/demo.song` (code 0, output contains each track id).

9. **Docs**:
   - `README.md`: new section **Install** (`npm install github:Old-GenS/toneweft#<commit>`; add
     `vite` as a dev dependency to use `balance`/`audition`; a git install builds on install via
     `prepare`), and a **Command line** section documenting all four commands with examples run
     from a game repo (`npx toneweft check music`, `npx toneweft audition music --host`). Keep the
     Scripts table (it is for working on Toneweft itself) and say so.
   - `docs/workflow.md`: use the `npx toneweft …` commands for a game project; mention the
     `npm run …` equivalents only for working inside the Toneweft repo.
   - `tools/README.md`: note which tools ship in the package and are reachable through the CLI.
   - `AGENTS.md`: Commands (add `build:lib`, `build:cli`, the CLI), Layout (`bin/`, `tools/cli/`),
     and a rule: anything under `tools/audition`, `tools/browser`, `tools/check/analyze.ts` and
     `tools/analysis/report.ts` ships in the package and must work from `node_modules/toneweft`.
   - `docs/plan.md`: record the GitHub-install decision (publish to npm later), the CLI, and mark
     "validate the package against a fresh consumer" done.
   - `tests/docs.test.ts`: also require each CLI command (`check`, `report`, `balance`,
     `audition`) to appear as `npx toneweft <command>` in `README.md`.

## Acceptance

Run from the repo root unless stated, in bash, in order:

1. `npm test` exits 0 and includes `tests/cli.test.ts`.
2. `npm run typecheck` exits 0.
3. `npm run build` exits 0; `test -f dist/toneweft.js && test -f dist/cli.js && test -f dist/index.d.ts` succeeds.
4. `SONG=examples/demo.song npm run report:song > /tmp/report.after.txt 2>&1; diff <(grep -v -E 'Start at|Duration|[0-9]ms' /tmp/report.before.txt) <(grep -v -E 'Start at|Duration|[0-9]ms' /tmp/report.after.txt)` prints nothing.
5. `CHECK_DETAIL=1 npm run check:songs > /tmp/check.after.txt 2>&1; diff <(grep -v -E 'Start at|Duration|[0-9]ms' /tmp/check.before.txt) <(grep -v -E 'Start at|Duration|[0-9]ms' /tmp/check.after.txt)` prints nothing.
6. `npm run check:game-api` and `npm run check:audition` each exit 0 with last line `{"ok":true}`.
7. **Consumer install** (simulates a git install; `npm pack` runs `prepare`):
   ```bash
   rm -rf /tmp/consumer && mkdir -p /tmp/consumer/music && cd /tmp/consumer
   TARBALL=$(cd <repo> && npm pack --pack-destination /tmp | tail -1)
   npm init -y >/dev/null && npm install /tmp/$TARBALL vite@8.3.5
   cp <repo>/examples/demo.song music/theme.song
   ```
   then, in `/tmp/consumer`:
   - `npx toneweft --help` exits 0 and lists `check`, `report`, `balance`, `audition`.
   - `npx toneweft check music` exits 0 and prints `theme.song`.
   - `npx toneweft report music/theme.song` exits 0 and prints the `lead` track line.
   - `npx toneweft balance music/theme.song` exits 0 and prints the per-section table.
   - `timeout 10 npx toneweft audition music --host; test $? -eq 124` succeeds and the output
     contains `Audition: http` and `Network: http`.
   - `node -e "import('toneweft').then(m => { if (typeof m.Engine !== 'function' || typeof m.parseSong !== 'function') process.exit(1); })"` exits 0.
   - `test ! -e node_modules/toneweft/tests && test ! -e node_modules/toneweft/tools/check/songs.check.ts` succeeds.
8. `git status --porcelain` lists only files from **Files to touch** (plus `.handoff/`).

## Parallel work

None — do it sequentially.

## Constraints

- Do not commit, push, or switch branches.
- A step may touch a file outside **Files to touch** when it has to; list every such file in the
  report under "outside the plan", one line each saying why.
- The library (`src/`, `dist/toneweft.js`) keeps zero runtime dependencies and its public API
  unchanged. `vite` is an optional peer dependency used only by `balance` and `audition`.
- Follow `AGENTS.md` architecture rules; `src/` must not change.
- Do not change balance thresholds, check heuristics, or audition page behaviour.
- Run one browser at a time. Headless Chromium is at
  `/usr/lib64/chromium-browser/chromium-browser` or `/usr/bin/chromium-browser`.
- The only checks to run are the **Acceptance** commands; don't write or run extra end-to-end
  tests, and don't run a script against a server the plan doesn't set up. If something outside
  Acceptance fails, note it in the report and finish.
- Clean up `/tmp/consumer` and the packed tarball at the end.

## Out of scope

- Publishing to npm.
- Any change to Emberfall.
- `levels`, `timbre`, `check:late`, `check:stall`, `check:game-api` as CLI commands (they stay
  repo-only `npm run` scripts).
- New engine features, custom styles, new song-format features.

## If blocked

- If Vite cannot serve `src/` TypeScript from inside `node_modules/toneweft`, try
  `server.fs.strict: false` and `optimizeDeps.noDiscovery: true`; if it still fails, stop and
  report the exact error and which command failed.
- If `npm pack` fails in `prepare`, report the build error and stop.
- If an Acceptance command fails for a reason outside this plan, record the output and finish.
