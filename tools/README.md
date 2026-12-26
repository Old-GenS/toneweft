# Tools

Dev scripts for writing and checking Toneweft songs. They are not part of the library bundle.
`tools/audition/`, `tools/browser/`, `tools/copies.mjs`, `tools/check/analyze.ts` and
`tools/analysis/report.ts` ship in the package so its CLI can use them.

| Folder | What it does |
|---|---|
| `check/` | Parses every song and reports note clashes and off-chord notes |
| `analysis/` | Reports one song's density, register, dynamics and energy |
| `audition/` | Dev-only page that lists, plays and reviews a folder of songs |
| `measure/` | Measures recordings of struck and plucked instruments (piano, mallets, guitar, harp, bells, plucked strings) into model tables, with a listening page (see docs/measured-instruments.md) |
| `browser/` | Renders and checks songs and sounds in headless Chromium: balance, sfx API and levels, late notes, stalls, game API, audition page, patch levels and loudness, patch timbre |

A game project runs the installed package with `npx toneweft check <dir>`,
`npx toneweft report <song>`, `npx toneweft balance <song> [style|all] [bars]`,
`npx toneweft render <song> [--out <file.mp3|file.wav>] [--style <id>]`,
`npx toneweft bake <song|dir> [--out <dir>] [--check]`,
`npx toneweft sfx <file.sfx>`, `npx toneweft song-levels <dir> [--table <file>] [--write]` and
`npx toneweft audition <dir> [--host] [--https]`. The `npm run` commands
below are for working inside the Toneweft repo.

The song check and report run in Node. The browser checks start their own Vite server on a free port
and need no server running; each closes its server and browser when it finishes, fails, or is
stopped.

## Song check

```bash
npm run check:songs
```

It runs `toneweft check` on `examples/` and fails on any parse error; `npx toneweft check <song>`
checks one song. A bar-length parse error lists each token in that bar with the ticks it got. It also lists
each song's length and any long note in a pitched part (every track except the pad, bass, and
drums) a semitone away from the pad or bass under them. That count is a report, not a failure:
passing notes and a maj7 against its root are fine, but a new spike is worth a listen. Each clash
line names its track, and the summary breaks the count down by track. Add `--detail` to list
every clash with its time, the track, note, and its length, and the pad or bass note under it. A
deliberate clash or off-chord note can be explained in the song with a
`# ok @<bar> <track> <note>: <reason>` comment line on its own line: every note whose bar, track id
and pitch match one counts as explained (one line covers a held note that clashes with both the pad
and the bass), printed as `(+N explained)` on the song's line instead of as a problem, and listed
with its `ok: <reason>` in detail. With `--detail`, an `# ok` line that matches nothing is
listed as `unused ok @<bar> <track> <note>`. Explained and unused lines never fail the check. Songs
that declare their progression in `# chords:` comment lines (one symbol per bar, cycling;
`# chords @N:` changes from bar N, `-` is no chord) also get an off-chord count: long notes that
start on a beat with a pitch outside the bar's chord. The supported qualities are major, `m`,
`dim`, `aug`, `sus2`, `sus4`/`sus`, `7`, `maj7`, `m7`, `m7b5`, `dim7`, `6`, `m6`, `add9`, `madd9`,
`9`, `m9`, and `maj9`, with an optional `/` bass note. That count is a report too.
`npx toneweft check <dir> --siblings techno` lists each song in a style with its key, tempo, bars, length,
kit, bass, its lead instrument and every part it uses (`lead:` and the deduplicated `parts:` patch
names), so a new song can be kept from taking the same lineup.

## Song report

```bash
npm run report:song -- examples/demo.song
npm run report:song -- out/draft.song --verbose
```

It prints, per track, the note count, events per bar, the share of bars it plays in, its register,
mean velocity and spread, and how many bars are unique (a low number means a loop). For the lead it
adds the interval mix — repeats, steps, leaps — and how often the line rests. An 8-bar energy map
shows where the song opens up and where it thins out. The flags at the end are heuristics (busy,
flat velocity, never rests, high register), not failures; they point at something to listen for.

## Sound effects

```bash
npm run check:sfx
npm run sfx -- examples/demo.sfx
```

`check:sfx` is a browser check of the sound-effect player: names and lookup, audible output,
send, drop-not-steal limits, pitch and volume variation, disposal and bank replacement. It prints
one JSON line per sub-check and a final `{ "ok": true|false }`.

`sfx` parses one `.sfx` file and renders every sound offline once and again as eight rapid repeats.
It prints a row per sound with its audible length, peak and RMS loudness in dBFS, the repeat peak
and how many of the eight plays the limits accepted. A `clip` (single peak over −1 dBFS), a
`spam-clip` (repeat peak over −1 dBFS) or a `long` sound (over 3 s) is flagged; clipping exits
nonzero. Fix the levels in the `.sfx` file, then audition the sound with its `×8` button.

## Audition page

```bash
npm run audition -- examples
```

It starts a Vite dev server on port 5180 (a free port if that one is busy), prints
`Audition: <url>` and the folder, and runs until Ctrl+C. Add `--host`
(`npm run audition -- examples --host`) to listen on the LAN; it then also prints `Network: <url>`.
Add `--https` as well for a phone: without a secure page it gets no AudioWorklet and plays through
the slower oscillator fallback. The certificate is self-signed, so accept the browser's warning once
on each device. The page reads the `.song` and `.sfx` files and
`notes.md` directly from the folder on every request. Each song gets a cue card with its file name,
title, style, key, tempo, bars, duration and layers; the same clash and off-chord numbers as
`check:songs`; Play/Stop, a style selector, a bar loop with a **Seam** button, per-layer checkboxes,
a position display, **Run balance**, and a notes box that saves a `## <file name>` section to
`notes.md`. Each `.sfx` file gets a card with a button per sound and a `×8` repeat button that shows
`played k/8`. It watches the folder and reloads a changed card, keeping a playing song's position,
loop and layer volumes. It is a review tool, not an editor.

`npm run check:audition` copies `examples/demo.song` and `examples/demo.sfx` to a temp folder, starts
this server and drives the page in headless Chromium: the card list, playback, a layer checkbox,
saving a note, live reload after the song file changes, the sfx card, a sound click and its `×8`
status. It prints one JSON line per sub-check and a final `{ "ok": true|false }`.

## Patch loudness

```bash
npm run patch-levels
npm run patch-levels -- --write
npm run patch-levels -- ambient
```

It plays every bank instrument's audition phrase through the balance check and prints its playing
loudness at `vol=1`, loudest first within each family, with the styles that list it. The number is
measured before the style's effects, so it holds in every style. Use it to set a track's starting
`vol`: two patches that differ by d LU need volumes in the ratio 10^(d/20), so a patch 6 LU quieter
wants about twice the vol; past 1, raise the velocities or use `vol.<style>=` (up to 4).

With `--write` it regenerates `docs/patch-levels.md` and `src/audio/patch-levels.ts`, the library's
`PATCH_LOUDNESS` table. Rerun it after changing a patch's gain or the audition phrases in
`AUDITION_PHRASES` (`src/audio/catalog.ts`). The default style is Studio; name another style to measure there.

## Measured instruments

```bash
npm run measure -- notes
npm run measure -- analyze <dir> --name <id>
npm run measure -- thin <model-file> [--step 3] [--name <id>] [--out <file>]
npm run measure -- derive <model-file> --name <id> --as "<instrument>" [--tilt dB] [--decay x] ...
npm run measure -- compare <dir>
node tools/measure/fetch-standin.mjs <dir>
node tools/measure/fetch-github.mjs <steel-guitar|electric-piano|clean-electric|electric-bass|celesta> <dir>
node tools/measure/fetch-iowa-mallets.mjs <instrument> <dir>
node tools/measure/fetch-iowa-guitar.mjs <dir>
node tools/measure/fetch-salamander.mjs <dir>
node tools/measure/fetch-vcsl.mjs <concert-harp|tubular-bells> <dir>
node tools/measure/fetch-iowa-strings.mjs <pizzicato|double-bass> <dir>
```

`analyze` splits `soft.wav`, `medium.wav` and `hard.wav` in `<dir>` into notes at the strikes,
measures each note (tuning, string stiffness, per-partial two-stage decay, unison-string beating),
and writes the model to `src/audio/measured-models/<id>.ts` and split points, measurements and match
scores to `<dir>/analysis.json`. `compare` serves a page that plays each recording against its
rebuild. `fetch-standin.mjs` downloads the University of Iowa piano notes and joins them into the
same three takes. `fetch-iowa-mallets.mjs` does the same for one mallet instrument: marimba,
vibraphone, xylophone or glockenspiel. `fetch-iowa-guitar.mjs` downloads the University of Iowa
nylon-string guitar notes as the same three takes. `fetch-salamander.mjs` downloads the Salamander
Grand Piano V3 (about 742 MB, CC BY 3.0) and does the same. The fetch scripts share their
download, convert and join steps in `tools/measure/fetch.ts`, and note names in `notes.ts`. `thin` reduces a generated model to
every third measured note (keeping each velocity's range ends) for the models that measured every
semitone. These run in Node (24+, which runs the TypeScript directly) and do not ship in the
package. `analyze` writes its exact command into the first line of the generated model, so a
re-measure repeats it. `tests/measured-models.test.ts` fails on a lone partial more than 20 dB above
its neighbours, a measuring error: fix the tool and re-measure, never edit the model. After a
re-measure, run `npm run check:clicks` and `npm run patch-levels`, and set back the gain of any patch
whose loudness moved. The recording checklist is in [docs/measured-instruments.md](../docs/measured-instruments.md).

## Rendering a song to a file

```bash
npm run render -- examples/demo.song --out tmp/demo.mp3
npm run render -- examples/demo.song --out tmp/demo.wav --style lofi --target -16
```

Saves one song as an MP3 (through `ffmpeg`) or WAV, the same as `npx toneweft render`. It measures
the loudness on a half-rate render, sets the trim, renders the file, and corrects it once more if the
result is over 1 LU off.
The options and `ffmpeg` arguments are in `browser/render-options.mjs`, tested by
`tests/render.test.mjs`.

```bash
npm run bake -- examples --out tmp/baked
```

Saves a game's songs as audio files, the same as `npx toneweft bake` ([docs/games.md](../docs/games.md)):
it renders each song in a fresh page with `src/game/bake.ts`, encodes every part and layer, and writes the
manifest last. `browser/bake-options.mjs` holds its options, manifest and change check, tested by
`tests/bake-files.test.mjs`. `BAKE_TIMEOUT` sets the seconds one song may take (600).

## Song levels

```bash
npm run song-levels -- examples
npm run song-levels -- examples --table out/levels.json --write --styles lofi,home
```

Renders every song in a folder in every style through the real engine and default master, measures
its integrated loudness (BS.1770-4, `k-weighting.mjs` then `gated-loudness.mjs`) with its current trim applied, and prints
the trim that brings it to -14 LUFS, saving the table after every song with `--write`. It is
`npx toneweft song-levels` in a host app; options, the table formats, `--resume`, `--merge` and the
example GitHub Actions workflow are in [docs/song-levels.md](../docs/song-levels.md). The pure table
helpers are in `browser/song-levels-table.mjs`, tested by `tests/song-levels.test.mjs`.

## Browser checks

The browser is the first Chromium, Chrome or Edge found, including one Playwright downloaded on
Linux; `BROWSER_PATH` overrides it. As root, as in most containers, it runs with `--no-sandbox`.
The headless browser always runs muted. Each check runs the browser on a fresh profile in the temp
folder and deletes it when the check ends, crashes, or is stopped. Each check also first deletes any
profiles (`toneweft-browser-*`) that earlier runs left behind.

- **balance:** the standard balance check. `npm run balance -- demo` (a song name or path, then
  optionally a style, or `all` for every style in one run, and the bars per section, default 8)
  starts its own Vite server on a free port, renders the whole song offline in headless Chromium
  through the real engine with each track tapped separately, and prints every track's **playing
  loudness** per section: BS.1770-4 gated loudness over the K-weighted signal (the BS.1770 filters
  behind LUFS, a gentle high-pass that discounts deep bass and a +4 dB shelf above about 1.7 kHz,
  then 400 ms blocks starting every 100 ms with the −70 LUFS absolute gate and the 10 LU relative
  gate), so the silence between notes cannot bury a sparse part. Each cell is
  `<playing loudness>/<K-weighted peak>` (and the plain RMS level below 150 Hz in brackets for bass
  and drums); `—` means the track's playing loudness there is at or below −70. The lead of a section
  is the loudest present lead-role track by playing loudness, and every pad, chords, arp, counter
  and lead2 part with notes in the section is compared with it both ways: buried more than
  `UNDER[role]` LU under it while playing (counter 7, lead2 12, pad 18, chords 19, arp 25: one LU
  above the largest gap each role shows in an accepted mix, since a bright arp cuts through far
  under the lead while a counter-line in the lead's range is masked much sooner), or too loud more
  than `OVER` LU over it (4). Both were tuned with `BALANCE_GAPS=1` over the nine Drumline Radio
  reference songs whose mixes were accepted after balancing (starlight-drive, sunliner,
  velvet-freeway, signal-fire, dusk-over-dunmere, the-black-coach, the-gilded-hour, night-shift,
  save-point). It still flags a bass more than 3 LU louder than the lead while both play (a
  sparse lead's rests do not count against a held bass) and a bass low end more than 1 dB louder
  than the kick's, then stops the server and browser.
  A supporting part is checked in every section where it has notes, even when it is too quiet to
  count as playing. A deliberate exception belongs in the song:
  `# balance-ok @<from>-<to> <track>: <reason>` (or `@<bar>` for one bar, or no `@` for the whole
  song) prints that flag under `Explained (balance-ok):` with its reason instead of under `Flags:`,
  does not count against `BALANCE_STRICT`, and gets no volume suggestion. With `BALANCE_GAPS=1` it
  prints one `gap <role> <track> bars <a>-<b> under <LU>` line per supporting track per section
  where the supporting rule ran, which is how the numbers above were tuned. It skips the
  bass-over-lead check when the lead is effectively silent in a section, so a resting intro or
  bridge does not produce a false "bass over lead" flag. Under the flags it suggests a `vol=` for
  each flagged track that clears its worst flag with 2 dB to spare (in a remix it suggests
  `vol.<style>=`, which changes the track in that style only). When a track's flags are confined to
  fewer than half the sections it plays in, it names those bars and says to change its velocities
  there instead of its volume. About 45 seconds for a 4-minute song; no seeking, so held notes are
  measured too. Set `BALANCE_STRICT=1` to make any flag exit nonzero. Each render has a deadline
  (`BALANCE_TIMEOUT`, in seconds, default 180): if the browser hangs or fails, it is stopped and the
  render starts again in a fresh one, up to `BALANCE_TRIES` times in all (default 3), so a hung
  browser costs minutes instead of stalling the check.
- **late:** seeks and changes styles while playing and checks that every note is booked ahead of
  time (`late` 0, `min` above 0). A note booked for the past starts without its attack and clicks:
  `npm run check:late`.
- **stall:** blocks the main thread for 1.5 s while a song plays and counts sounds booked in the past
  afterwards. Only notes up to 0.3 s late may play late; the rest of the gap is skipped, so there is
  no burst: `npm run check:stall`.
- **game-api:** builds a short inline song and checks the game-facing engine API in headless
  Chromium: music reaches an injected destination with and without the master chain, a bar loop
  keeps playing without ending or booking notes late, a `vol@` loop does not cancel its scheduled
  volumes on every tick, a boss layer fades off and on, and `dispose()` silences the engine and
  ignores later calls. It prints one JSON line per sub-check and a final `{ "ok": true|false }`:
  `npm run check:game-api`.
- **game-audio:** runs a whole game's audio twice, on live songs and on baked files, and measures its buses:
  songs, crossfades, boss layer, mute, effects, ducking, dispose and the messages for mistakes:
  `npm run check:game-audio` (add `-- live` or `-- files` for one).
- **game-cpu:** renders `GameAudio` with a baked song and ten sounds a second next to the same job written by
  hand with plain Web Audio, and fails if it costs more: `npm run check:game-cpu`.
- **sfx-api:** loads the demo bank and checks names and lookup, audible output,
  repeat limits, variation, disposal and replacement on load. It prints one JSON line per
  sub-check and a final `{ "ok": true|false }`: `npm run check:sfx`.
- **clicks:** plays every measured patch alone and dry through the AudioWorklet, and fails on any
  sample-to-sample jump far above its neighbourhood: `npm run check:clicks` (every third semitone,
  soft and loud) or `npm run check:clicks -- --all [patch ...]` (every note from MIDI 28 to 100 at
  all six velocity steps, a minute or two per patch). Each patch prints as it finishes, with each
  hit's note and its time into the note. Bright, loud notes can show the waveform's own sharp peaks
  (they repeat at the pitch period): check where the jump falls before calling it a click.
- **cut:** plays a chord on eight patches (measured and synth), cuts it mid-note the way pause,
  seek, a style change or the oscillator budget does, and fails if the cut makes a jump larger than
  any in the playing chord, or if booking the cut changes the sound before it: `npm run check:cut`.
- **measured-cpu:** renders a dense measured-piano score offline through the AudioWorklet and
  through the oscillator fallback, and single notes of three measured patches both ways; fails
  unless the worklet is at least 3× faster, levels match within 0.5 dB and the difference is 30 dB
  down: `npm run check:measured-cpu`.
- **levels:** renders the same four-note phrase on each bank patch offline and prints its RMS and
  peak, to level-match a new patch to the one it replaces before a style swaps it in. Match RMS
  within about 1 dB; for a plucked or struck patch that rings out, split the difference with the
  peak. It also prints the energy split (low under 300 Hz, high above 3 kHz, and the mid between):
  a patch can match by RMS and still be masked if more of its energy sits under 300 Hz than the one
  it replaces, so compare that too:
  `npm run levels -- saw-lead:67,oboe:67` (bank ids, each with a MIDI note).
- **timbre:** renders one note per patch offline and counts its strong harmonics, to catch a lead
  that will sound like a flute (one to three harmonics is a near-sine):
  `npm run timbre -- synthwave saw-lead` (style, patches, optional MIDI note).
- **patch-levels:** plays every bank instrument's audition phrase through the balance check and
  prints its playing loudness at `vol=1`, or writes the docs table and the library's
  `PATCH_LOUDNESS` data with `--write`: `npm run patch-levels -- --write` (default style Studio;
  name another style to measure there). See [Patch loudness](#patch-loudness).

## Playback benchmarking

Three layers, documented in [docs/benchmarking.md](../docs/benchmarking.md):

- `npm run bench:playback` renders fixture songs offline (median of repeated runs) and reports
  ms/audio-second and a hardware-independent ratio against the `synth-5` control; `--json <file>`
  saves a baseline and `--compare <file>` fails on regressions above `--threshold` percent.
- `npm run bench:realtime` plays a fixture in a live `AudioContext` and reports browser process-tree
  CPU, worst main-thread rAF gap, audio-clock drift and callbacks jitter via CDP WebAudio metrics.
- `npm run bench:target` starts Vite and opens `tools/bench/target.html` for the machine that
  actually crackles: it plays the carol-like 5-measured-track fixture and shows
  `AudioContext.renderCapacity` (average/peak load and underrun ratio when the browser exposes it),
  clock drift, rAF jank and copyable JSON.

`browser/cdp.mjs` is the shared helper. It launches headless Edge, or on Linux and macOS the first
Chromium or Chrome it finds (set `BROWSER_PATH` to pick another), and talks to it over the DevTools
protocol with the built-in WebSocket of Node 22 or later. `browser/server.mjs` starts the Vite
server the checks use and returns its URL and a close function.
