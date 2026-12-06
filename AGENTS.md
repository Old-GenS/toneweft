# AGENTS.md

Toneweft is a browser-first, text-score music engine for music apps, games and sound effects. It
started as Drumline Radio's engine and the radio now uses it, but it is **not** the radio app. The radio UI, song library, PWA,
playlist, jukebox and authoring tools are intentionally not part of this project.

Repository: https://github.com/Old-GenS/toneweft
Local checkout: `/home/sz/code/toneweft`

## Read before changing

1. [README.md](README.md) — what it is and how to run it.
2. [docs/plan.md](docs/plan.md) — the design decisions, Emberfall integration plan, current state,
   API roadmap and open questions.
3. [docs/song-format.md](docs/song-format.md) — the text score format.
4. [docs/workflow.md](docs/workflow.md) — composing, checking, auditioning and wiring songs.
5. The source files for the area you are changing.

## Commands

```bash
npm install
npm run dev        # browser demo
npm run preview    # preview a production build
npm test           # unit tests
npm run typecheck  # strict TypeScript check
npm run build      # typecheck + library bundle + .d.ts files + CLI bundle
npm run build:lib  # library bundle + .d.ts files
npm run build:cli  # Node CLI bundle at dist/cli.js
npx toneweft --help                 # installed CLI: check, report, balance, sfx, audition
npx toneweft check examples         # check songs and sfx from outside the repo too
npm run audition -- examples         # dev-only audition page for a song folder
npm run check:audition               # browser check of the audition page
npm run check:songs                  # parse every song, report clashes and off-chord notes
npm run report:song                  # per-track song report
npm run balance -- examples/demo.song  # per-track offline balance check
npm run check:sfx                    # browser check of the SFX player
npm run sfx -- examples/demo.sfx     # per-sound length, peak, loudness and repeat check
npm run check:late                   # scheduler late-note browser check
npm run check:stall                  # scheduler stall browser check
npm run check:game-api               # routing, loop, layer and dispose browser check
npm run check:bake                   # game mode: baked cue seams, ending, baked sfx vs live
npm run levels -- saw-lead:67        # patch level check
npm run patch-levels                 # playing loudness of every patch at vol=1
npm run patch-levels -- --write      # regenerate docs/patch-levels.md and the library table
npm run timbre -- synthwave saw-lead # patch timbre check
```

Releasing: bump `version` in `package.json` (semver; below 1.0 an API break is a minor bump), commit,
then `npm publish`; `prepublishOnly` runs the tests and typecheck and `prepare` builds. On a headless
box, log in with `npm login --auth-type=web` and open the printed link on another device; publishing
also prints a link to confirm with the security key, and npm needs a terminal attached to wait for it.
A new version shows as staged for about a minute before it is live. Hosts then move with
`npm install --save-exact toneweft@<version>`.

Before committing, run `npm test`, `npm run typecheck` and `npm run build`. For a new or changed
song, run `npm run check:songs` and `npm run balance -- <song>`; for scheduler changes, run
`npm run check:late` and `npm run check:stall`; for engine changes, run `npm run check:game-api`; for game mode (`bake.ts`, `baked-player.ts`,
`Sfx.bake()`, `bookOfflinePart`), run `npm run check:bake`.
For changes to audio scheduling, voices, style effects or `dispose()`, also run the browser demo and
listen to it. For changes to the audition page or server, run `npm run check:audition`. Vitest has
no Web Audio or DOM, so unit tests cannot prove that a change sounds or schedules correctly.

## Layout

```text
src/music/    parser, timing, pitch, roles, chords, cues
src/sfx/      sound-effect parser and types
src/audio/    engine, voices, instruments, patches, styles, curves, strings, wav, sfx player
src/index.ts  public exports
src/demo.ts   browser demo
bin/          `toneweft` command (plain ESM, loads dist/cli.js)
examples/     demo song and demonstration sounds
tests/        unit tests and fixture song
docs/         plan, song and sfx formats and workflow
skills/       agent skill (SKILL.md + references), shipped in the package
tools/        song and sfx checks, audition page, browser balance/scheduler checks, CLI bodies
tools/cli/    check and report command bodies used by the CLI bundle
```

## Product boundary

Toneweft owns:

- song parsing and timing
- synth voices, patches, instrument bank, styles
- live playback scheduling
- offline rendering and WAV encoding
- one-shot synthesized sound effects and the `.sfx` format
- game-facing features such as output routing, loops and layers

Toneweft does **not** own:

- a full app UI, dial, playlist, jukebox or PWA
- an editor or DAW; `tools/audition/` is a dev-only review page, not a product UI
- a song library
- song-generation/arranger scripts
- a full game SFX system beyond one-shot synthesized sounds: sample playback, spatial audio and
  music ducking stay in the host game

Do not copy the radio UI, `src/songs`, `src/pwa`, `src/music/library.ts` or `tools/arranger` into
this repo.

## Current state

The initial extraction is complete:

- core music/audio code copied from Drumline Radio
- radio UI, song library, PWA and radio tools omitted
- `src/index.ts` public exports
- browser demo and demo song
- unit tests and fixture song
- library build with type declarations
- game API: output routing, `dispose()`, bar loops and layer fades
- game mode: `loop:` header, cue checks, `bakeCue()`, `BakedPlayer` and `Sfx.bake()`
- sound effects: plain-text `.sfx` format, `Sfx` one-shot player, CLI check and levels tool
- dev-only audition page for listening, notes and balance runs
- docs coverage test for npm scripts, `Engine` members, track options, CLI commands and the skill
- published to npm as `toneweft` (0.1.0, then 0.1.1); a GitHub commit install still works, `prepare` builds `dist/`
- `toneweft` command: `check`, `report`, `balance`, `sfx`, `audition`
- agent skill in `skills/toneweft/`, shipped in the package
- used from npm by Drumline Radio, Tabweft, Emberfall (all 7 songs and its sound effects) and Emberswarm

Current known limitations, in priority order:

1. No custom style registration and no built-in dark-fantasy style.
2. `renderSong()` needs `OfflineAudioContext`, so it is browser-only.
3. Sound effects are one-shots only: no sample playback, spatial pan or music ducking.

## Next milestone

Extend the engine in [docs/plan.md](docs/plan.md):

- custom style registration, or a built-in dark-fantasy style
- optional radio metadata headers
- game checks for headroom and layer balance

Keep the public API small. Do not add radio/playlist/editing features.

## Architecture rules

- `src/music/` must stay pure TypeScript: no DOM, no audio, no Node APIs.
- `src/audio/` may use Web Audio types, but must not use `window`, `document`, `localStorage` or UI
  code.
- The library must not create an `AudioContext` at import time. The host app creates and resumes it.
- `Engine` must accept an existing `BaseAudioContext`.
- `renderSong()` must keep working with `OfflineAudioContext`; do not make the live path require
  browser-only globals outside `renderSong`.
- Keep `src/music` and `src/audio` paths stable so generic fixes can be compared or cherry-picked
  from Drumline Radio.
- Do not add runtime dependencies. The engine is intentionally dependency-free.
- No samples or external audio assets. Instruments are synthesized from patch data.
- New tracks attach to the engine's track channels, never directly to the master chain.
- Style effects (reverb, delay, crush, lowpass) are part of Toneweft's sound; the final
  compressor/limiter should become optional for host apps.
- New game-facing features belong in the engine only if they are generic. Game-specific behavior
  stays in the game.

## Song format rules

When changing the parser or format:

- update [docs/song-format.md](docs/song-format.md)
- add or update tests in `tests/song.test.ts` and `tests/timing.test.ts`
- keep `examples/demo.song` valid
- keep the error messages useful and line-numbered
- never silently accept a malformed bar, tie, bend or directive
- if you add a new header or directive, make the parser reject unknown keys unless it is intentionally
  extensible

The current format is documented in `docs/song-format.md`. Do not add a second format.

## Agent skill

`skills/toneweft/` ships in the package for agents that compose songs in other projects. When you
change the CLI, the song format, the composing workflow or the `Engine` API, update `SKILL.md` and
its `references/` in the same commit. Keep it short and point at `node_modules/toneweft/docs/` for
full syntax instead of copying it. `tests/docs.test.ts` checks that the skill names every CLI
command and that its example song parses.

## Instruments, styles and patches

- Every instrument lives once in `src/audio/instruments.ts` under a unique id.
- Styles in `src/audio/styles.ts` choose bank instruments by local role name.
- Add an instrument to the bank, not to one style only.
- Keep patch ids stable; songs and styles refer to them.
- After changing a patch's gain, rerun `npm run patch-levels -- --write` and commit both generated
  files with the change.
- If adding a game-specific style, prefer external style registration. If you add it to the core,
  document why it is generally useful.
- Test style role maps and instrument ids with `tests/styles.test.ts` and `tests/instruments.test.ts`.
- Do not make every song/style use the same favourite lead or kit.

## Audio changes

- Scheduling currently uses a 25 ms timer with 0.5 s lookahead; notes more than 0.3 s late are
  skipped. Preserve that behavior unless the change is deliberate and documented.
- Offline rendering uses 44.1 kHz and a tail after the song.
- Keep `Engine` usable with both `AudioContext` and `OfflineAudioContext`.
- `dispose()` must stop timers, voices, beds and owned nodes without closing the host context.
- Loops must not stop reverb tails or held voices at the seam; schedule the next pass ahead.
- `load()` applies a song's `loop:` header; `renderSong()` and `bookOffline()` ignore loops and
  render straight through. Cue measurements live in `src/music/cue.ts`, pure, so the CLI, the
  checks and hosts share them.
- Game mode bakes a cue's intro, loop and ending once per layer (`bakeCue()` in `src/audio/bake.ts`)
  and plays them with `BakedPlayer` (`src/audio/baked-player.ts`), which overlaps each loop pass's
  tail with the next pass. Both reuse `Engine` and `createMasterChain()`; do not give game mode a
  synth or mix of its own.
- Chorus patches share one chorus per track in `Engine`. `playSynth()` builds a per-voice chorus
  only when it is called without `chorusIn` (as `Sfx` does); do not bypass the shared graph.
- `EngineOptions.reverbMaxSeconds` caps the convolution impulse (default `Infinity`, no cap), and
  `EngineOptions.meters: false` skips the splitter and analysers, making `levels()` return `[0, 0]`.
- Layer fades must be smooth and must not leave hidden voices running forever.
- Browser autoplay requires a user gesture. Do not try to start audio before the host resumes the
  context.
- Avoid adding a second compressor/limiter by default when the host has its own master chain.

## Packaging rule

- Anything under `tools/audition/`, `tools/browser/`, `tools/check/analyze.ts` and
  `tools/analysis/report.ts` ships in the package. It must work from `node_modules/toneweft`:
  resolve the package root from the file, keep Vite `configFile: false`, and do not assume the
  consumer's cwd is the repo.
- `src/` and `dist/toneweft.js` stay runtime-dependency-free. `vite` is an optional peer dependency
  used only by `balance`, `sfx` and `audition`.
- The CLI entry is `bin/toneweft.mjs`; `dist/cli.js` is built from `tools/cli/index.ts` and must
  stay runnable with plain Node (no TypeScript at runtime).

## Testing

- Keep the existing pure tests passing.
- Add tests for every new parser rule and pure audio helper.
- Web Audio behavior needs a browser check; Vitest cannot test it.
- For the demo, `npm run dev` should work and `examples/demo.song` should parse.
- If you add a browser harness, start its server yourself on a free port, note the PID, and stop it
  when the check is done. Do not reuse or stop a server you did not start.
- Do not change a test just to make a broken song pass unless the test itself is wrong; fix the
  source or report the failure.

## Docs and history

- [docs/plan.md](docs/plan.md) is the record of decisions, research and the Emberfall integration
  plan. Update it when a decision changes.
- [docs/song-format.md](docs/song-format.md) must describe what the parser actually does.
- Keep the README's status and commands accurate.
- When a change affects the public API, update the README example and the plan.
- Credit Drumline Radio when copying generic engine code, and keep the MIT license notices.

## Git and repo

- Work on `main` unless the user asks for a branch.
- Commit messages should be imperative and focused.
- The remote is `origin` at `Old-GenS/toneweft`.
- Drumline Radio is a separate project. Do not modify it from this repo.
- If you need an engine fix that also applies to Drumline Radio, make it generic here and mention it
  in the commit/report; cherry-picking is optional, not automatic.

## What to do when unsure

- Prefer the smallest change that preserves the working radio extraction.
- Do not build a tool, editor, plugin system or public API beyond the current milestone.
- If a feature is only useful for one game, keep it in that game.
- If a decision is unclear, write the trade-off in `docs/plan.md` and ask the user.

## Useful context

- Drumline Radio: https://github.com/stansz/drumline-radio
- Emberfall: https://github.com/Old-GenS/Emberfall
- Emberfall's audio is `src/audio.ts`: Toneweft's `Engine` plays one song per theme with a boss
  layer, and `Sfx` plays `sfx/emberfall.sfx`, on separate music and SFX buses. It does not use game
  mode yet.
