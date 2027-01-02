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
npm run dev        # the listening page (site/)
npm run build:site # that page, into dist-site/
npm run check:site # browser check: everything on the built page plays
npm test           # unit tests
npm run typecheck  # strict TypeScript check
npm run build      # typecheck + library bundle + .d.ts files + CLI bundle
npm run build:lib  # library bundle + .d.ts files
npm run build:cli  # Node CLI bundle at dist/cli.js
npx toneweft --help                 # installed CLI: check, render, bake, sfx, audition, song-levels
npx toneweft check examples         # check songs and sfx from outside the repo too
npm run audition -- examples         # dev-only audition page for a song folder
npm run check:audition               # browser check of the audition page
npx toneweft check examples/demo.song  # one song: clashes, energy, levels and what to fix (build:cli first)
npm run check:songs                  # parse every example song, count clashes and off-chord notes
npm run render -- examples/demo.song --out tmp/demo.mp3  # save a song as MP3 or WAV
npm run bake -- examples --out tmp/baked  # save a game's songs as audio files (docs/games.md)
npm run check:sfx                    # browser check of the SFX player
npm run sfx -- examples/demo.sfx     # per-sound length, peak, loudness and repeat check
npm run song-levels -- examples      # per-song setTrim() table to -14 LUFS (docs/song-levels.md)
npm run check:late                   # scheduler late-note browser check
npm run check:clicks                 # every measured patch across its range: no clicks
npm run check:cut                    # cut/fade browser check
npm run check:measured-cpu           # measured voice-bank parity/CPU browser check
npm run song-cpu -- <song> --tracks   # CPU to play a song, per layer and track
npm run bench:playback -- --compare tools/bench/baseline.json  # offline fixture benchmark
npm run bench:realtime -- --fixture carol-5  # live browser CPU/rAF benchmark
npm run bench:target                 # page for benchmarking on a target machine
npm run check:stall                  # scheduler stall browser check
npm run check:game-api               # routing, loop, layer and dispose browser check
npm run check:game-audio             # GameAudio in a browser, on live songs and on baked files
npm run check:game-cpu               # what GameAudio costs beside basic hand-written Web Audio
npm run check:bake                   # baked songs: seams, frozen page, files and sounds vs what was rendered
npm run levels -- saw-lead:67        # patch level check
npm run patch-levels                 # playing loudness of every patch at vol=1
npm run patch-levels -- --write      # regenerate docs/patch-levels.md and the library table
npm run timbre -- synthwave saw-lead # patch timbre check
npm run measure -- analyze <dir> --name <id>  # measure instrument takes into a model (docs/measured-instruments.md)
npm run measure -- compare <dir>       # listen: recordings vs rebuilt notes
```

Releasing: bump `version` in `package.json` and `package-lock.json` (semver; below 1.0 an API break is
a minor bump), commit on a `release/<version>` branch, open a PR, wait for the `test` check and
merge it (`gh pr merge --merge --delete-branch`). Merging is the whole job: then run the **Publish to
npm** workflow on `main` (`gh workflow run publish.yml --ref main`, or the Actions tab). It publishes
to npm, then creates the `vX.Y.Z` tag at that commit and a GitHub release with generated notes — so
never tag or release by hand, and no step needs a tag push right of its own. Pushing a `vX.Y.Z` tag
also publishes and releases (the tag must match `package.json`). npm trusts that workflow (trusted
publishing), so no login, token or 2FA is involved. A new version shows as staged for about a minute
before it is live. Hosts then move with `npm install --save-exact toneweft@<version>`.

Before committing, run `npm test`, `npm run typecheck` and `npm run build`. For a new or changed
song, run `npx toneweft check <song>`; for scheduler changes, run
`npm run check:late` and `npm run check:stall`; for engine changes, run `npm run check:game-api`; for `src/game/` and `bookOfflinePart`, run
`npm run check:game-audio`, `check:game-cpu`, `check:bake` and `check:sfx`.
For changes to audio scheduling, voices, style effects or `dispose()`, also open the listening page (`npm run dev`) and
listen to it. For changes to the audition page or server, run `npm run check:audition`. Vitest has
no Web Audio or DOM, so unit tests cannot prove that a change sounds or schedules correctly.

## Layout

```text
src/music/    parser, timing, pitch, roles, chords, cues
src/sfx/      sound-effect parser and types
src/audio/    engine, voices, instruments, patches, styles, curves, strings, measured, measured-worklet, wav
src/audio/measured-models/  measured instrument models, generated by `npm run measure -- analyze`
src/drive.ts  distortion, shared by instruments and sound effects
src/game/     `toneweft/game`: GameAudio, baked and live songs, sound effects, the bake
src/index.ts  public exports of `toneweft`; src/game/index.ts has those of `toneweft/game`
starter.sfx   23 common game sounds to copy, shipped in the package
site/         the listening page, on Cloudflare Pages; not shipped in the package
bin/          `toneweft` command (plain ESM, loads dist/cli.js)
examples/     demo song and demonstration sounds
library/      trial music library: pieces, sounds, labels and sets (only the songs and sounds ship, to copy; read library/README.md first)
tests/        unit tests and fixture song
docs/         overview, plan, song and sfx formats, workflow, games, measured instruments, patch levels,
              song levels and its example CI workflow
skills/       agent skill (SKILL.md + references), shipped in the package
tools/compose/  `toneweft/compose`: the tools song scripts share, for music apps and games
tools/        song and sfx checks, audition page, browser level/scheduler checks, CLI bodies
tools/cli/    the check command's body, used by the CLI bundle
tools/measure/  measured-instrument recording analysis, take splitter and comparison page (dev-only, not shipped)
```

## Product boundary

Toneweft owns:

- song parsing and timing
- synth voices, patches, instrument bank, styles
- live playback scheduling
- offline rendering and WAV encoding
- one-shot synthesized sound effects and the `.sfx` format
- game-facing features such as output routing, loops and layers, and the `GameAudio` mixer games share
- writing score text: note spelling, durations, chord symbols, General MIDI drums
- the song, balance and loudness tools apps run through the `toneweft` command

Toneweft does **not** own:

- a full app UI, dial, playlist, jukebox or PWA
- an editor or DAW; `tools/audition/` is a dev-only review page, not a product UI
- a growing song library: `library/` is a trial. Its six songs ship as starter files to copy, one for each common job; more than that becomes its own
  package
- the scripts of single songs, each with its own melody, chords and grooves (the tools they share are `toneweft/compose`)
- a full game SFX system beyond one-shot synthesized sounds: sample playback and spatial audio stay in
  the host game (`GameAudio` ducks the music and crossfades themes)

Do not copy the radio UI, `src/songs`, `src/pwa` or `src/music/library.ts` into this repo.

## Every tool on both sides

Music apps and games are one engine with one set of tools, and both get all of them: writing a song
(`toneweft/compose`), checking it, and matching its loudness (`song-levels` for a music app, `bake` for a game). A tool
neither side ships to a player costs a game nothing, so "too heavy for games" is no reason to keep one from them.

Each tool has one copy, here. An app imports it and deletes its own. `toneweft/compose` runs while a song is made,
`toneweft/game` is all a game ships, and `toneweft` is the engine a music app plays with.

Before replacing or rewriting anything, list what the old one did, and check the new one against the list. What it no
longer does goes first in the pull request, in plain words, and so does every test that goes with it. Delete a test only
with the behaviour it checks, and only once the owner has agreed to lose that behaviour. A song that plays, at the right
volume, from its first second, always outranks speed and size.

## One way to do each thing

A new feature replaces or extends what is there; it never sits next to it. Before adding one, find what
already does part of the job, and change that. If the new way is better, delete the old one in the same
pull request, with its docs and tests. No second player, mixer, crossfade, option or command for a job that
has one, and no public export "in case": what an app can't use stays private.

If something turns out wrong, take it out and put the old one back. Never add a setting, limit or check to manage a
mistake. A new control is optional: simple files stay simple, and every existing one sounds exactly as before.

For checking a song that one way is `toneweft check <song>`: a new check adds an entry to its list, with the
edit to try, and never a command. Measure it on finished songs first; if good songs get it too, leave it out.

For games that one way is `GameAudio`:

- `toneweft/game` exports `GameAudio` and nothing else, without the `.sfx` parser or
  the sound maker, which `src/game/live-sounds.ts` loads while sounds are not baked. `tests/game-bundle.test.mjs`
  holds it to that.
- Only `src/game/live-song.ts`, loaded on demand, and `src/game/bake.ts`, run by the command, may import from
  `src/audio/`. Anything else would put the synth in every player's download.
- A song behaves the same live and baked. Both implement `GameSong` (`src/game/song.ts`), `GameAudio` knows
  nothing else about them, and `check:game-audio` runs every step on both.
- `check:game-cpu` and `check:game-audio` print what a shipped game costs and how loud it is.
- A baked song takes at most 50 MB of the player's memory unless its author raises `--max-mb`.
- A mistake in a game's code or files gives a message that says what to do, once, and never an exception.
- [docs/games.md](docs/games.md) is the only guide to it, and stays one page.
- New sounds match the game's own, and change one at a time. The owner hears each in the game before it goes live: no
  tool can say a sound is good.

## Two kinds of limit

Making a game and shipping it are two stages with two sets of numbers. While it is made, songs play live on the developer's machine:
`song-cpu` measures that, and only the live source cap applies. What ships is a file on a player's device: `check:game-cpu`, memory and
download measure that. Never judge one stage by the other's numbers.

A limit belongs to a mode. `bake --quality game` is light on the player's device and has limits for that; `--quality full` is for the
best sound and has none; a developer can tune each. Live playback keeps to 200 sources unless the app sets `maxSources`. Never
let one mode's limit reach the other. These modes existed from 2026-12-05 until the rewrite of 2026-12-26 dropped them, and every
limit then hit everything.

Some protect the player, on purpose, and stay, with their tests: at most 200 synth sources at once in live playback, at most 50 MB for
a baked song, the repeat limits on sounds, the check that a changed sound fits the game, and `check:game-cpu`. Without them
a phone lags or crackles, or a fight turns to mush. Changing one is the owner's call.

The rest are numbers to know, not walls: download size, a song's length, a tenth of a percent of CPU. Never cut a feature, or change
how anything sounds, to get under one. Ship what sounds right, say what it costs, and make it lighter later if it needs it.

## One copy of everything

Music and sound effects are one engine with one set of building blocks: oscillators, noise, envelope, filter, drive,
pitch movement and sends. Before adding anything to one side, look for it on the other, and share it; never write it a
second time. Code both need goes in a small file outside `src/audio/`, which `toneweft/game` can't import. The pull
request says what was found and reused, or why nothing could be.

Toneweft holds the only copy of anything an app needs for parsing, writing, playing, measuring or
checking music and sound. When an app needs something Toneweft lacks and a second app could use it,
add it here and import it; never paste code between the repos. `toneweft copies <dir...>` finds pasted
code, and each app runs it in its tests. It misses code that does the same job in different words, so
when reviewing an app, ask of each music or audio function whether it belongs here.

## Current state

The initial extraction is complete:

- core music/audio code copied from Drumline Radio
- radio UI, song library, PWA and radio tools omitted
- `src/index.ts` public exports
- a listening page (`site/`) with every song, sound and instrument, and a demo song for the checks
- unit tests and fixture song
- library build with type declarations
- game API: output routing, `dispose()`, bar loops and layer fades
- games: `GameAudio` in its own small entry, `toneweft/game`, playing songs live or from the files `toneweft bake` makes
- sound effects: plain-text `.sfx` format, CLI check and levels tool, `starter.sfx`
- dev-only audition page for listening, notes and song checks
- docs coverage test for npm scripts, `Engine` members, track options, CLI commands and the skill
- published to npm as `toneweft` (0.1.0, 0.1.1, 0.2.0 with the modelled piano, 0.3.0 with the measured instruments, 0.4.0 with measured plucked strings and the piano-to-measured rename, 0.5.0 with live measured playback, a celesta and comparison patches, 0.6.0 with measured guitars, electric bass, electric piano and music box as the defaults, then 0.6.1 with brighter guitars and pick bass and a softer music box, and 0.6.2 with every measured model re-measured after the stray-partial fix, plain guitars and the click fix, then 0.6.3 with the oscillator budget and 0.6.4 with measured notes through an AudioWorklet, then 0.6.5 with background booking and the overview docs, and 0.6.6 with background booking removed and check:clicks --all, then 0.6.7 with Studio's counter on the concert flute, and 0.6.8 with click-free note cuts, then 0.6.9 with a gentle master and Engine.setTrim, then 0.6.10 with the STARTER_SFX starter bank and the parked measured noise layer, then 0.6.11 with the game-mode getting-started section, the review fixes (instant baked trim, opt-in noise measurement, noise-playback fixes), CI and the starter-bank doc/packaging fixes, then 0.6.12 restoring the 0.6.10 noise-layer exports and fixing the game-mode master-chain example plus a baked-trim browser check, then 0.7.0 removing the parked measured noise layer (code, tests, docs and 0.6.10/0.6.12 exports), then 0.7.1 with the 808 kit, a cowbell (`cb`), the 909 snare's separate tone and noise decays, TR-808 metallic hats and cymbals on every kit and fuller pulse waves, then 0.7.2 with the `song-levels` command for per-song loudness-trim tables and an example CI workflow, then 0.8.0 with the playback benchmark harness, measured-cost visibility (`patch.source`, `isMeasured`, `patchLoad`, report load and `--budget`), the measured voice-bank and ticker optimizations, then 0.8.1 fixing recycled-voice partials, 0.8.2 adding worklet dispose, 0.8.3 with attack-aware partial gating, a shared booking helper and dispose-message tests, 0.9.0 with the `render` command, `audition --https` and the worklet fallback warning, 0.9.1 with the K-weighting fix in `song-levels` and `balance`, 0.9.2 with the patch levels measured again and the radio's song report rules, then 0.10.0, 0.11.0 with `toneweft/game`, `toneweft bake` and three starter songs, and 0.12.0 with one `toneweft check <song>` in place of `report` and `balance`, three more songs and the everyday sounds, then 0.12.1 with bells that start at their strike and the `hit` column and `late-strike` warning in `toneweft sfx`, then 0.13.0 with `wobble`, the sci-fi sounds, five more everyday ones and a measured muted guitar, then 0.14.0 with `toneweft sfx` refusing sounds that don't fit the game, then 0.15.0 with the measured sounds kept apart from the written ones, then 0.16.0 with `hold` and `lowpass` for sound effects, then 0.17.0 with `toneweft bake` for sound effects, then 0.18.0 with sound types, and `drive`, `fm`, `sweep`, `decay` and `sustain` for sound effects, then 0.18.1 fixing `toneweft sfx`, which crashed in 0.18.0, then 0.19.0 without the sounds rebuilt from recordings and their `band` layer, then 0.20.0 with `toneweft/compose`, songs matched in loudness by `bake`, and checks for silence, then 0.20.1 with games turned up to normal volume); a GitHub commit install still works, `prepare` builds `dist/`
- `toneweft` command: `check` (one song in full, or a folder at a glance), `render` (a song to MP3 or WAV), `bake` (game cues to audio files), `sfx`, `audition`, `song-levels` (the per-song
  loudness-trim table apps feed to `Engine.setTrim()`, with an example CI workflow in `docs/song-levels.yml`)
- agent skill in `skills/toneweft/`, shipped in the package
- used from npm by Drumline Radio, Tabweft, Emberfall (all 7 songs and its sound effects) and Emberswarm

Current known limitations, in priority order:

1. No custom style registration and no built-in dark-fantasy style.
2. `renderSong()` needs `OfflineAudioContext`, so it is browser-only.
3. Sound effects are one-shots only: no sample playback or spatial pan.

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
- Measured instruments (`grand-piano`, the mallets, `nylon-guitar`, `concert-harp`, `fm-bells`,
  `pizzicato`, `string-bass`, the steel, clean and distorted guitars, `pick-bass`, `fm-rhodes`,
  `music-box`, `celesta`; the `measured:` field in a patch, `src/audio/measured.ts`) are synthesized from tables of measured numbers,
  not samples. A measured patch replaces an existing one only after it wins a listening test. Measured models in `src/audio/measured-models/` are generated; do not
  edit them by hand, re-run `npm run measure -- analyze` (each generated model's first line holds
  the exact command that made it). `tests/measured-models.test.ts` fails on a lone partial far above
  its neighbours, a measuring error: fix the tool and re-measure, never loosen the test.
  When someone reports a specific note sounding wrong (a tick, a ring, a buzz), look at that note's
  numbers before any listening test: print its live partials with
  `measuredVoice(48000, midi, velocity, MODEL).oscillators` (from `src/audio/measured.ts`; note the
  patch's `octave`) and compare each partial's level with the recording at that note. A partial far
  louder than the recording has it is the bug; do not tune patches, filters or derived models around it. After a
  re-measure, run `check:clicks -- --all` (every note at every velocity step; the quick
  `check:clicks` skips most notes) and `patch-levels`, and set back the gain of any patch whose
  loudness moved. A new measured instrument ships only after `check:clicks -- --all <patch>` passes. Recordings and `analysis.json` never go in the repo. Workflow and recording checklist: [docs/measured-instruments.md](docs/measured-instruments.md).
- Patches carry a stored `source` field (`'measured'` when the patch has a `measured` part,
  `'synth'` for ordinary oscillator patches; drum kits use `'drums'`). `isMeasured(patch)` and
  `patchLoad(patch, midi, velocity)` read it, and `toneweft check <song> --detail` shows it. Keep `source` stored
  on the patch — do not remove it or compute it from `measuredPart()`: the explicit value is what
  lets reports and future models identify a patch's kind directly.

## Audio changes

- Scheduling uses the `toneweft-ticker` AudioWorklet clock (a tick about every 25 ms from the audio
  thread; a 25 ms `setInterval` fallback until the worklet loads) with 0.5 s lookahead; notes more
  than 0.3 s late are skipped. Preserve that behavior unless the change is deliberate and documented.
- Offline rendering uses 44.1 kHz and a tail after the song.
- Synth notes share an oscillator budget (`OSCILLATOR_BUDGET` in `src/audio/voices.ts`, 200 sources):
  past it the quietest older notes fade out, so a dense or pedalled piece stays within what a phone renders.
  Measured notes play through the `toneweft-measured-bank` AudioWorklet (one node per measured
  track; driven patches still use the single-note `toneweft-measured-note` worklet), with the
  oscillator path only as the fallback; `npm run check:measured-cpu` must pass after changes to
  measured playback.
- A cut note (pause, seek, style change, the oscillator budget) fades through its own `cut` gain
  after the envelope, pinned at the stop time and ramped to zero over `STOP_FADE`; never
  cancel-and-hold the envelope, which could hold at 0 and click. `npm run check:cut` must pass
  after changes to voices or stopping.
- The master chain is gentle on purpose: a glue compressor (2:1 above -14 dBFS, 20 ms attack), unity
  makeup (DynamicsCompressorNode adds its own) and a limiter at -1 dBFS, then the soft clip. Hosts
  match loudness between songs with `Engine.setTrim(db)` before the master, from a measured table
  (Drumline Radio's `npm run song-levels`), not by compressing harder.
- Any tool or job that runs longer than a few minutes (renders over many songs or notes, scans,
  measuring runs) saves and prints its result after every item, can restart where it stopped, and
  is first run on two items, including the step from one item to the next, before the full run.
  Start a new long tool from one that already does this (`tools/browser/clicks.mjs`), not from scratch: a job that
  keeps its results until the end loses them all when it is stopped.
- Keep `Engine` usable with both `AudioContext` and `OfflineAudioContext`.
- `dispose()` must stop timers, voices, beds and owned nodes without closing the host context.
- Loops must not stop reverb tails or held voices at the seam; schedule the next pass ahead.
- `load()` applies a song's `loop:` header; `renderSong()` and `bookOffline()` ignore loops and
  render straight through. Cue measurements live in `src/music/cue.ts`, pure, so the CLI, the
  checks and hosts share them.
- Songs stay text while a game is made and ship as audio files, made by `toneweft bake`, and so do sound
  effects: nothing is rendered on the player's device. `src/game/song-files.ts` plays the files
  while their manifest's hash matches the `.song`, else the song itself; `src/game/sound-files.ts` does the same for a `.sfx` file. A change to the manifest needs a new
  `version`, and `readBakedManifest()` must refuse one it can't read.
- A baked loop starts each pass exactly one loop length after the last, over the last pass's ringing tail
  (`src/game/baked-song.ts`). The bake uses `Engine`; do not give it a synth or mix of its own.
- Sound effects are rendered with their reverb in the buffer. A live reverb cost more CPU than everything else
  in a game together.
- Chorus patches share one chorus per track in `Engine`. `playSynth()` builds a per-voice chorus
  only when it is called without `chorusIn`; do not bypass the shared graph.
- `EngineOptions.reverbMaxSeconds` caps the convolution impulse (default `Infinity`, no cap), and
  `EngineOptions.meters: false` skips the splitter and analysers, making `levels()` return `[0, 0]`.
- Layer fades must be smooth and must not leave hidden voices running forever.
- Measured instruments play live through the per-track voice bank (`toneweft-measured-bank`, one
  node per measured track; driven or mixed-patch notes use the single-note worklet; the oscillator
  path in `measuredVoice` is the fallback); never render their notes to buffers in JavaScript at
  playback time, which made notes late and grew memory. Offline renders put the whole bank schedule
  in the node's `processorOptions`, because offline port messages are not reliably delivered before
  rendering starts. `load()` and `setStyle()` still prepare each note's small oscillator plan in
  the background (8 ms slices); `dispose()` must stop that timer. The bank and ticker processors
  handle a dispose/stop message (clearing state and returning false from `process()`), posted by
  `retireBank`, `Engine.dispose` and offline-bank cleanup, so a disconnected worklet stops running.
  Partial/knock gating waits until the voice attack has finished, so a quiet overtone is not
  dropped while the envelope is still rising.
- Playback starts `START_LEAD` (0.3 s) after `play()`, a seek or a station change, so the first notes
  are booked ahead even when the page or the audio device is slow to start. `npm run check:late`
  must report 0 late; it watches oscillators and buffer sources.
- After changing measured voices or a measured patch, run `npm run check:clicks`; it must pass.
- Browser autoplay requires a user gesture. Do not try to start audio before the host resumes the
  context.
- Avoid adding a second compressor/limiter by default when the host has its own master chain.

## Packaging rule

- Anything under `tools/audition/`, `tools/browser/` and `tools/check/analyze.ts` ships in the package. It must work from `node_modules/toneweft`:
  resolve the package root from the file, keep Vite `configFile: false`, and do not assume the
  consumer's cwd is the repo.
- `src/` and `dist/toneweft.js` stay runtime-dependency-free. `vite` is an optional peer dependency
  used only by `check <song>`, `render`, `bake`, `sfx`, `song-levels` and `audition`.
- The CLI entry is `bin/toneweft.mjs`; `dist/cli.js` is built from `tools/cli/index.ts` and must
  stay runnable with plain Node (no TypeScript at runtime).

## Testing

- CI (`.github/workflows/ci.yml`) runs `npm ci`, `npm test`, `npm run typecheck` and `npm run build` on every push to `main` and every pull request, and beside them the browser checks `check:sfx`, `check:game-api`, `check:game-audio`, `check:game-cpu`, `check:bake` and `check:site`, one job each. The other browser checks are run by hand. The publish workflow runs by hand on `main`, or on a version tag (Releasing, above).
- Keep the existing pure tests passing.
- Add tests for every new parser rule and pure audio helper.
- Web Audio behavior needs a browser check; Vitest cannot test it.
- For a change to the listening page (`site/`), run `npm run check:site` and look at it on a phone-sized and a wide
  screen, light and dark. It lists what the package ships by reading the files, so never add a song or sound to it by hand.
  To let someone listen before a merge, give them the branch's link, `https://<branch>-toneweft.stansz.workers.dev` with
  `/` as `-`, after opening it yourself. Cloudflare's comment on a pull request links one fixed version instead.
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

- Work on a feature branch off `origin/main` and open a PR; remote `main` is PR-only (direct pushes
  are rejected). Wait for the `test` check and merge with `gh pr merge --merge --delete-branch`
  (squash merges are not allowed).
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

- Drumline Radio: https://github.com/Old-GenS/drumline-radio
- Emberfall: https://github.com/Old-GenS/Emberfall
- Emberfall and Emberswarm play all their audio through `GameAudio`; the radio and Tabweft use `Engine`.
