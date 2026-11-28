## Goal

Add Toneweft's game-facing engine API to the existing `Engine` class (no separate facade):
injected output node, optional master chain, `dispose()`, bar-based loop points, and track
layers with volume fades. Extend the demo to exercise loop + layer fade, add unit tests for the
pure parts, and add one headless-browser check for routing, loop, layers and dispose.

Custom style registration, a dark-fantasy style, a `loop:` song header and making the radio
metadata headers optional are NOT part of this task.

## Files to touch

- `src/audio/engine.ts`
- `src/music/song.ts` — `layer=` track option
- `src/music/timing.ts` — pure loop helpers
- `src/index.ts` — export new types/functions
- `src/demo.ts`, `index.html` — demo controls
- `examples/demo.song` — add a boss-layer track
- `tests/song.test.ts`, `tests/timing.test.ts` — new tests
- `tools/browser/game-api.mjs` — new browser check
- `package.json` — one script
- `docs/song-format.md`, `docs/plan.md`, `README.md`, `AGENTS.md`, `tools/README.md`

## Steps

1. Run `npm ci`.

2. **`layer=` track option** (`src/music/song.ts`):
   - Add `layer: string` to `interface Track`, default `'base'` for every track.
   - In the track-header option loop add `key === 'layer'`: value must match
     `/^[a-z][a-z0-9-]*$/`, else `err(lineNumber, \`invalid layer '${value}'\`)`.
   - Tests in `tests/song.test.ts`: default is `'base'`; `layer=boss` parses; `layer=Boss` and
     `layer=` produce a line-numbered `invalid layer` error.

3. **Pure loop helpers** (`src/music/timing.ts`):
   ```ts
   export interface LoopRegion { fromBar: number; toBar: number; start: number; end: number }
   export function loopRegion(song: Song, fromBar: number, toBar: number): LoopRegion
   export interface PlaySegment { songFrom: number; songTo: number; offset: number }
   export function playSegments(from: number, to: number, startPos: number,
     region: LoopRegion | null, duration: number): PlaySegment[]
   ```
   - `fromBar`/`toBar` are `BarInfo.number` values (a pickup is bar 0), both inclusive.
     `start` = seconds at `fromBar`'s `startTick`; `end` = seconds at `toBar`'s
     `startTick + ticks`. Throw `RangeError` unless both are integers present in `song.bars`
     and `fromBar <= toBar`.
   - Playback runs on a *virtual* clock `v` (seconds since playback start, plus `startPos`).
     `playSegments` maps the virtual window `[from, to)` onto song time: returns segments in
     order, each meaning "song time `[songFrom, songTo)` sounds at virtual time `songTime +
     offset`". Rules: with `region === null`, or `startPos >= region.end`, it is one segment
     `{ songFrom: from, songTo: min(to, duration), offset: 0 }` (empty array if
     `from >= duration`). Otherwise virtual time runs straight up to `region.end`, then wraps:
     virtual `region.end + k*L + x` (L = `end - start`, `0 <= x < L`) is song time
     `region.start + x`, with `offset = region.end - region.start + k*L`. A window crossing a
     wrap returns one segment per pass. Never returns a zero-length segment.
   - Also export `loopedPosition(v: number, startPos: number, region: LoopRegion | null): number`
     returning the song position for virtual time `v` with the same rules.
   - Tests in `tests/timing.test.ts`: `loopRegion` start/end on a 4/4 120 BPM song (bar = 2 s)
     and with a pickup; `RangeError` cases; `playSegments` with no loop, a window inside one
     pass, a window crossing one wrap (two segments with correct offsets), a window spanning
     more than two passes, and `startPos >= region.end`; `loopedPosition` before, at, and after
     several wraps.

4. **Engine options** (`src/audio/engine.ts`):
   ```ts
   export interface EngineOptions { destination?: AudioNode; masterChain?: boolean }
   constructor(ctx: BaseAudioContext, options: EngineOptions = {})
   ```
   - `destination` defaults to `ctx.destination`; `this.volume` connects to it instead of
     `ctx.destination`.
   - `masterChain` defaults to `true` (current behaviour, unchanged). With `false`:
     `lowpass → volume` directly (compressor, makeup, limiter and clip are not created or not
     connected), the crackle/air bed gains connect to `volume` instead of `clip`, and the
     analyser splitter is fed from the node that feeds `volume`.
   - `renderSong()` keeps its signature and calls `new Engine(ctx)` (defaults).

5. **`dispose()`** (`src/audio/engine.ts`):
   - Track every `setTimeout` the engine starts (the `buildChannels` grace timer) and clear them.
   - `dispose()`: `stopAll()`, clear pending timeouts, disconnect every track channel node and
     every node the engine created (mix, dry/wet, crush, lowpass, master-chain nodes, volume,
     splitter, analysers, reverb, delay, feedback, bed gains), set `onEnded = null`, set a
     private `disposed` flag. Never close the `AudioContext`.
   - Idempotent. After dispose, `load`, `play`, `pause`, `seek`, `setStyle`, `setVolume`,
     `setLoop`, `setLayerVolume` return immediately without touching nodes; getters still work.
   - Public getter `disposed: boolean`.

6. **Loop points** (`src/audio/engine.ts`):
   - `setLoop(loop: { fromBar: number; toBar: number } | null): void` and getter
     `loop: LoopRegion | null`. Builds the region with `loopRegion` (lets its `RangeError`
     through). Throws `Error('no song loaded')` if no song. `load()` clears the loop.
   - The scheduler uses the virtual clock: `v = ctx.currentTime - startCtx + startPos`. `tick()`
     books the virtual window `[max(scheduledUntil, v - LATE_OK), v + LOOKAHEAD)` by calling
     `playSegments(...)` and, for each segment, `notesBetween(timeline, songFrom, songTo)`;
     each note's context time is `startCtx + (note.start + offset - startPos)`. `scheduledUntil`
     is now virtual time. `scheduleNote` takes the context time (or the offset) instead of
     computing it from `note.start` alone.
   - `position` returns `loopedPosition(v, startPos, loop)` while playing.
   - While a loop is active (and `startPos < loop.end`) the end-of-song check in `tick()` never
     fires and `onEnded` is not called.
   - Notes that started before `loop.end` ring out normally across the seam; voices are never
     stopped at the seam.
   - `vol@` automation: when booking crosses a wrap, book that pass's curve: at the context time
     of the wrap, set each channel's fader to its value at `loop.start` and add the curve points
     inside `(loop.start, loop.end)` for that pass (same formula as `scheduleTrackVolumes`).
   - `setLoop` while playing must not stop sounding voices: cancel voices booked to start after
     now (as `rebook()` does), set `startPos` to the current song position, `startCtx` to now,
     `scheduledUntil` to `startPos`, re-apply track volumes from that position, and book again.
     Generalise `rebook()` so `setStyle` and `setLoop` share this path.
   - `seek()` keeps its current behaviour; the loop then applies from the new position by the
     rules above (a seek past `loop.end` plays to the end without looping).

7. **Layers** (`src/audio/engine.ts`):
   - Per track channel add a `layerGain: GainNode` between `channel.gain` and its outputs:
     `gain → layerGain → pan`, `layerGain → reverbSend`, `layerGain → delaySend`.
   - Private `layerVolumes = new Map<string, number>()` (unset layer = 1). Survives `load()`.
   - `setLayerVolume(layer: string, value: number, fadeSeconds = 0): void`: clamp value to
     `[0, 1]`, store it, and for every channel whose `track.layer === layer`: cancel-and-hold at
     now (same fallback as `scheduleTrackVolumes`), then `linearRampToValueAtTime(value, now +
     max(fadeSeconds, VOLUME_GLIDE))`. Unknown layer names are stored without error.
   - `getLayerVolume(layer: string): number` and getter `layers: string[]` (distinct layer names
     of the loaded song in track order; `[]` with no song).
   - New channels from `buildChannels` start `layerGain` at the stored value for their layer.

8. **Exports** (`src/index.ts`): export type `EngineOptions`; `LoopRegion`, `PlaySegment`,
   `loopRegion`, `playSegments`, `loopedPosition` come through `export * from './music/timing'`
   already — verify.

9. **Demo song** (`examples/demo.song`): add a track after `drums`:
   `track boss role=lead2 layer=boss` — 8 bars, a sustained higher counter-melody in A minor
   (half and whole notes, A4–E5 range, diatonic to the existing chords). Then run
   `npm run check:songs`; it must report 0 clashes for `demo.song` (adjust notes until it does).

10. **Demo page** (`index.html`, `src/demo.ts`):
    - Keep existing controls. Replace the `onEnded` seek/play loop: the Loop checkbox calls
      `engine.setLoop({ fromBar: 1, toBar: 8 })` when checked and `engine.setLoop(null)` when
      unchecked (call once after `load` with the initial checkbox state).
    - Add a `Boss layer` checkbox (id `boss`, unchecked by default). On start call
      `engine.setLayerVolume('boss', 0)`. On change: `setLayerVolume('boss', checked ? 1 : 0, 1.5)`.
    - `onEnded` only sets the status text `Ended.`.

11. **Browser check** `tools/browser/game-api.mjs` (pattern of `tools/browser/late.mjs`:
    `startServer()`, `openEdge()`, page imports from `src/`, same `AudioScheduledSourceNode.start`
    instrumentation, always closes browser and server). The page builds an inline song string at
    `tempo: 240`, `time: 4/4` (bar = 1 s), 4 bars, with headers copied from
    `tests/fixtures/features.song` style (title, composer, year, source, category, style, key,
    tempo, time), two tracks: `track base role=pad` playing whole-note chords in all 4 bars and
    `track boss role=lead layer=boss` playing quarter notes in all 4 bars. Each sub-check uses a
    fresh `AudioContext` (resume it) and fresh `Engine`, with
    `destination` = a `GainNode` connected to an `AnalyserNode` (fftSize 2048) that is also
    connected to `ctx.destination`. RMS = root mean square of `getFloatTimeDomainData`, sampled
    every 50 ms; use the max over a window. Sub-checks, each printed as one JSON line
    `{ check, pass, ...numbers }`:
    - `routing`: `masterChain: true`, play 1 s → RMS > 0.001. Repeat with `masterChain: false`
      → RMS > 0.001.
    - `loop`: `setLoop({ fromBar: 2, toBar: 3 })`, play, wait 5.5 s. Pass if `engine.playing`,
      `onEnded` never fired, `1 <= engine.position < 3`, and instrumentation `late === 0`.
    - `layers`: song with every base-track bar replaced by a whole rest (`r/1`); `setLayerVolume('boss',
      0)`, play, wait 1 s, RMS over the next 0.5 s < 0.0005; then `setLayerVolume('boss', 1, 0.3)`,
      wait 0.6 s, RMS over the next 0.5 s > 0.001.
    - `dispose`: play 1 s, `dispose()`, wait 0.3 s; pass if RMS over the next 0.5 s < 0.0005,
      instrumentation `n` does not increase over that 0.5 s, `engine.disposed === true`,
      and calling `engine.play()` again does not throw and does not increase `n`.
    - Exit 0 only if every sub-check passes; print a final `{ "ok": true|false }` line.
    - If the song format needs different rest syntax, read `docs/song-format.md` and use it.

12. **package.json**: add `"check:game-api": "node tools/browser/game-api.mjs"`.

13. **Docs**:
    - `docs/song-format.md`: document `layer=` in the track options table/section (name rules,
      default `base`, what the engine does with it).
    - `README.md`: Library API section — show `new Engine(ctx, { destination: musicBus,
      masterChain: false })`, `setLoop`, `setLayerVolume`, `dispose`. Update Status and Roadmap
      (remove the items done; keep custom styles and a `loop:` header as next).
    - `AGENTS.md`: update "Current known limitations" (remove items 1–4; keep custom styles,
      browser-only `renderSong`, not published, no SFX, renumbered) and "Next milestone"
      (custom style registration or a dark-fantasy style; game checks for headroom and
      layer balance). Add `npm run check:game-api` to Commands and to "Before committing" for
      engine changes.
    - `docs/plan.md`: set Status line to "game API (routing, dispose, loops, layers) done; custom
      styles next"; in §6 "Current limitations" remove the done items; in §10 mark Phase 1 done
      and Phase 2 done except custom styles; in §13 mark items 1–4 and 6 done.
    - `tools/README.md`: add `game-api` to the Browser checks list.

## Acceptance

Run from the repo root, in order:

1. `npm test` exits 0, and the output shows the new tests in `tests/song.test.ts` and
   `tests/timing.test.ts` passing.
2. `npm run typecheck` exits 0.
3. `npm run build` exits 0.
4. `npm run check:songs` exits 0 and prints `demo.song` with `0 clashes`.
5. `npm run check:late` exits 0 and prints JSON with `"late":0`.
6. `npm run check:stall` exits 0.
7. `npm run check:game-api` exits 0 and its last line is `{"ok":true}` (whitespace may differ).
8. `npm run balance -- examples/demo.song` exits 0 (flags are allowed; record them in the report).
9. `grep -n "ctx.destination" src/audio/engine.ts` shows it only as the default for
   `destination` (no direct `.connect(ctx.destination)` / `.connect(this.ctx.destination)`).
10. `git status --porcelain` lists only files from **Files to touch** (plus `.handoff/`).

## Parallel work

None — do it sequentially.

## Constraints

- Do not commit, push, or switch branches.
- A step may touch a file outside **Files to touch** when it has to; list every such file in the
  report under "outside the plan", one line each saying why.
- Follow `AGENTS.md` architecture rules: `src/music` stays pure (no DOM/audio/Node APIs);
  `src/audio` uses no `window`/`document`; no `AudioContext` at import time; no runtime
  dependencies; `renderSong()` must keep working with `OfflineAudioContext`.
- Keep `masterChain` default `true` and `destination` default `ctx.destination`, so existing
  callers and the balance/levels/timbre tools behave exactly as before.
- Do not change balance thresholds or any tool other than adding `game-api.mjs`.
- Run one browser at a time. Headless Chromium is at
  `/usr/lib64/chromium-browser/chromium-browser` or `/usr/bin/chromium-browser`; `cdp.mjs` finds it.
- The only checks to run are the **Acceptance** commands; don't write or run extra end-to-end
  tests, and don't run a script against a server the plan doesn't set up. If something outside
  Acceptance fails, note it in the report and finish.
- Keep the existing code style: explanatory comments on non-obvious timing logic, strict TS.

## Out of scope

- Custom style registration, `StyleId` changes, a dark-fantasy style.
- A `loop:` song header or any other new header/directive.
- Making `composer`/`year`/`source`/`category` optional.
- Loop or layer support in `renderSong()` / `bookOffline()`.
- Crossfades between songs, section markers, `jumpTo`, stems/mute/solo, SFX.
- Headroom or layer-balance checks.
- Fixing balance flags in `examples/demo.song`.

## If blocked

- If the virtual-clock scheduler cannot pass Acceptance 5–7 after a reasonable attempt, stop and
  report the failing check output and the scheduler code path involved; do not weaken the checks.
- If headless Chromium cannot produce analyser signal (RMS always 0 for `routing`), report the
  exact numbers, mark Acceptance 7 blocked, and finish everything else.
- If an Acceptance command fails for a reason outside this plan, record the output and finish.
