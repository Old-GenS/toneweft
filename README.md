# Toneweft

A small browser-first Web Audio music engine for music apps, games and sound effects. A song is a
plain-text score: Toneweft parses it, builds a timeline and plays it through a synthesized instrument bank and a style, either
live or offline to an `AudioBuffer`. It has no runtime dependencies and no audio assets.

**Making a game?** [docs/games.md](docs/games.md) is all you need.

**New here?** [docs/overview.md](docs/overview.md) is a one-page map of how it works: the path of a
song, the ways to play it, where each instrument's sound comes from, and where the detail lives.

Toneweft started as the engine inside [Drumline Radio](https://github.com/Old-GenS/drumline-radio),
without the radio UI or song library. It now powers Drumline Radio, Tabweft (Guitar Pro playback),
Emberfall and Emberswarm.

## Status

The engine, the game class, sound effects, the audition page, the command line and the agent skill work,
and are on npm. The audition page is a dev-only review tool; it is not part of the library bundle.
Measured instruments (piano, guitars, basses, mallets, harp, bells, celesta and others) are
synthesized from numbers measured off free recordings and play through an AudioWorklet.

## Install

```bash
npm install toneweft
```

The library has no runtime dependencies. The `check <song>`, `render`, `sfx`, `song-levels` and
`audition` commands need Vite, which is an optional peer dependency; add it to the project that uses them:

```bash
npm install -D vite
```

An unreleased commit can still be installed from GitHub with
`npm install github:Old-GenS/toneweft#<commit>`; a git install runs the package's `prepare` script,
so it builds `dist/` and the CLI bundle before the package lands in `node_modules`.

## Command line

The `toneweft` command runs the song tools against a game project's own files. Paths are resolved
from the current directory, so these examples work from a game repository:

```bash
npx toneweft check music/theme.song
npx toneweft check music/theme.song --style lofi
npx toneweft check music
npx toneweft check music --detail
npx toneweft check music --siblings techno
npx toneweft check music --max-loop-seconds=45
npx toneweft render music/theme.song --out theme.mp3
npx toneweft sfx music/hit.sfx
npx toneweft audition music
npx toneweft audition music --host --https
npx toneweft bake public/music
npx toneweft song-levels music --table src/song-levels.ts --write
npx toneweft patch-levels
npx toneweft levels saw-lead:67,oboe:67
npx toneweft timbre synthwave saw-lead
npx toneweft compose tools/songs/title.mjs public/music --watch  # build a song from its script and check it
npx toneweft midi tune.mid --time 3/4 --json tune.json           # a MIDI file as bars for a script
npx toneweft groove beat.mid                                     # swing, hits and velocities of a beat
npx toneweft scripts tools/songs                                 # song scripts that copy a shared tool
npx toneweft copies src tools
```

- `check <song>` tells you everything about one song. It prints the length and note clashes, how much
  plays and how loud in each section with and without each layer, how loud every part plays, and then one
  list of what to fix, each with the edit to try. It renders the song in headless Chromium (about 15 seconds
  for a game song), so it needs `vite`. `--style <id|all>` checks it in another style, and `--detail` adds
  each part's density, range, velocities, different bars and load, how the lead moves, and every clash and off-chord note.
- `check <dir|sfx>` is the quick look at a folder: a line for every `.song` and `.sfx` directly in it, or one
  sfx file, with each song's length, clashes and off-chord count and each sfx file's sound count. `--detail`
  lists the notes, and `--siblings <style>` lists each song in that style with its key, tempo, length and
  instruments, so a new song can avoid the same lineup.
- Both forms fail only on a parse error, a chord line they can't read, or a folder with nothing in it: the rest is advice. A song with a
  `loop:` header also gets a `cue:` line (intro, loop and ending seconds, layers, and the memory it takes in a
  game once baked) and a warning for each length limit it breaks. The limits default to a 60 s loop, a 15 s
  intro and ending and a 90 s song, and `--max-loop-seconds=N`, `--max-intro-seconds=N`,
  `--max-ending-seconds=N` and `--max-song-seconds=N` change them.
- `render <song> [--out <file>] [--style <id>] [--target <lufs>]` saves a song as an audio file, for
  sharing or using outside a Toneweft app. It renders in headless Chromium at 44.1 kHz stereo through
  the default master, sets the level to -14 LUFS (or `--target`), and writes a tagged 192 kbit/s
  `.mp3` or a 16-bit `.wav`, by the ending of `--out` (default: `<song>.mp3` in the current folder).
  MP3 needs `ffmpeg`; without it a `.wav` is saved instead and a message says so. A `loop:` header is
  ignored. It replaces an existing file of the same name, and needs `vite`. A long song can take a few
  minutes on a small machine; it prints its progress, and `RENDER_TIMEOUT` sets the seconds one render
  may take (600).
- `bake <song|sfx|dir> [--check]` saves a game's songs and sounds as audio files beside them, for a song one per part and layer,
  which `GameAudio` plays instead of running the synth. MP3 at 96 kbps by default, which needs `ffmpeg`;
  `--format wav` doesn't. Unchanged songs are skipped, and `--check` fails when a song needs baking again.
  A song that would take over 50 MB of the player's memory is refused; `--max-mb` changes that.
  It needs `vite`. Options and costs: [docs/games.md](docs/games.md).
- `sfx <file.sfx>` renders every sound in the file offline in headless Chromium and prints its
  length, peak, RMS loudness, the peak of eight rapid repeats and how many repeats a `limit`
  accepted. It flags clipping and long sounds, and needs `vite`.
- `audition <dir> [--host] [--https]` starts the dev-only audition page for a folder of songs. It
  needs `vite`; `--host` also listens on the LAN. To test on a phone, add `--https` too: browsers
  offer AudioWorklet only on a secure page. It needs `@vitejs/plugin-basic-ssl`
  (`npm install -D @vitejs/plugin-basic-ssl`) and uses a self-signed certificate, so accept the
  browser's warning once on each device.
- `song-levels <dir> [--table <file>] [--write]` renders every song in the folder in every style
  (or `--styles a,b`, or `home` for each song's own style) through the default master and prints
  the `setTrim()` dB that brings it to -14 LUFS. With `--table` it starts from the trims already
  there; `--write` saves them (a `.json` table, or a `.ts` module with `SONG_TRIMS` and `trimFor()`)
  after every song, and `--resume` finishes a stopped run. `--merge <dir>` combines per-style tables,
  one per CI job. It needs `vite`. Usage, timeouts and an example GitHub Actions workflow:
  [docs/song-levels.md](docs/song-levels.md).
- `patch-levels [style]`, `levels <id:note,...>` and `timbre <style> <instrument,...> [note]` compare
  instruments: playing loudness at `vol=1`, level and energy split, and harmonics. They need `vite`.
- `copies <dir...>` exits 1 when an app holds code pasted from Toneweft (six or more matching lines),
  naming the file to import instead. Run it in the app's tests. It can't find code that does the same
  job in different words.
- `toneweft --help` lists the commands. Unknown commands exit with status 2.

## Quick start (working on Toneweft itself)

```bash
npm install
npm run dev
```

Open the printed URL: it is the listening page, with every song, sound and instrument in the package. Edit one of
their files and it reloads.

To listen to a folder of songs with the audition page:

```bash
npm run audition -- examples
```

Open the printed `Audition:` URL. It reads `.song` files and `notes.md` from that folder on every
request. Add `--host --https` to open it from another device on the same network. The page is for review
only: it is not an editor, and it is not part of the library bundle.

## Library API

```ts
import { Engine, parseSong } from 'toneweft';

const parsed = parseSong(songText);
if (!parsed.ok) throw new Error(parsed.errors.join('; '));

// The host creates and resumes the AudioContext. Toneweft never creates one at import time.
const ctx = new AudioContext();
const musicBus = ctx.createGain();
musicBus.connect(ctx.destination);

// masterChain: false skips Toneweft's compressor, limiter and soft clip because the game
// already has a master chain after musicBus.
const engine = new Engine(ctx, { destination: musicBus, masterChain: false });
engine.load(parsed.song);
engine.setStyle('cinematic');
engine.setLoop({ fromBar: 1, toBar: 8 });
engine.setLayerVolume('boss', 1, 1.5);
await engine.ready(); // measured instruments' AudioWorklet (see Instruments)
engine.play();
```

### Engine

`new Engine(ctx, options?)` takes any `BaseAudioContext`, so it also works with
`OfflineAudioContext`. `options.destination` is the output node (default `ctx.destination`) and
`options.masterChain` includes Toneweft's final compressor and limiter (default `true`).
`options.reverbMaxSeconds` caps the convolution reverb impulse (default: no cap, so the style's
full reverb tail plays). `options.meters: false` skips the splitter and analysers behind
`engine.levels()`, which then returns `[0, 0]`; use it when a host does not display levels.
Chorus patches share one chorus per track in the engine, so a held chord costs one chorus graph
instead of one per note.

| Member | What it does |
| --- | --- |
| `load(song)` | Stops playback and loads a parsed `Song`. A `loop:` header sets the loop; otherwise the loop is cleared. |
| `play()` | Starts or resumes playback. |
| `pause()` | Stops playback and keeps the position. |
| `seek(seconds)` | Moves to a song position, clamped to `duration`; keeps playing if it was. |
| `ready()` | Resolves once the measured-note AudioWorklet has loaded, or once it is known this context cannot use it; `renderSong()` awaits it. |
| `setStyle(id)` | Switches to a style id and rebooks upcoming notes. |
| `setVolume(value)` | Sets the engine output volume from 0 to 1. |
| `setTrim(db, immediate?)` | Sets the song's level trim in dB (±24), before the master chain: hosts match loudness between songs with it, from a measured table (`npx toneweft song-levels`). It glides over 50 ms unless `immediate` is true (what an offline render needs). |
| `trim` | The level trim last set with `setTrim()`, in dB; 0 before any call. |
| `volume` | The master volume last set with `setVolume()`, from 0 to 1; 1 before any call. |
| `setLoop({ fromBar, toBar })` | Loops the numbered bars, inclusive; `null` clears it. Throws `RangeError` for an invalid range. |
| `setLayerVolume(layer, value, fadeSeconds?)` | Fades one layer to a volume from 0 to 1. |
| `getLayerVolume(layer)` | Returns the layer's current volume. |
| `dispose()` | Stops timers, voices and beds, disconnects owned nodes and leaves the host context open. |
| `bookOfflinePart(ctx, fromBar, toBar, preroll, layer?)` | Books the notes written in those bars (only `layer`'s tracks when given) into an `OfflineAudioContext`, the part's first bar at `preroll` seconds; `toneweft bake` uses it. Await the promise it returns along with `ctx.startRendering()`: it rejects if some notes could not be booked. |
| `song` | The loaded `Song`, or `null`. |
| `timeline` | The loaded song's timeline, or `null`. |
| `style` | The current style id. |
| `playing` | Whether playback is running. |
| `position` | The current position in song seconds, following loops. |
| `duration` | The loaded song's length in seconds, or 0. |
| `disposed` | Whether `dispose()` has run. |
| `loop` | The current loop region, or `null`. |
| `layers` | The loaded song's layer names, such as `['base', 'boss']`. |
| `levels()` | Current left and right RMS levels, each from 0 to 1. |
| `onEnded` | Assign a callback that runs when a non-looping song ends. |

`setLoop`, `setLayerVolume`, `layers`, `loop`, `position`, `duration` and `playing` are the members a
game normally uses after starting playback. A typical sequence is `play()`, `setLayerVolume('boss',
1, 1.5)` when a boss appears, then `pause()` or `dispose()` when the scene ends.

### Instruments

The bank is synthesized: no samples ship. Most patches are oscillators, noise and filters. The
measured instruments (`grand-piano`, the guitars, `pick-bass`, `string-bass`, `pizzicato`,
`concert-harp`, `fm-bells`, the mallets, `celesta`, `music-box`, `fm-rhodes`) are tables of numbers
measured from free recordings: each partial's pitch, level and two-stage decay, per note and
dynamic. Measured notes play live through one `toneweft-measured-bank` AudioWorklet node per track;
tracks whose patch adds drive or mixes in other sources use one `toneweft-measured-note` node per note.

- The worklet needs a secure page (HTTPS or `localhost`); the browser hides `audioWorklet` on plain
  `http://`. Without it, and for notes booked before its module has loaded, measured notes fall back
  to an oscillator per partial: the same sound at a much higher CPU cost. The scheduler then ticks
  from a main-thread timer, which a browser may slow down on a hidden page. When the worklet can't
  be used, the engine logs one console warning per page saying why.
- `await engine.ready()` resolves once the worklet has loaded (or is known to be unavailable). Await
  it before `play()` so the first notes use the worklet; `renderSong()` awaits it for you.
- Synth notes share a budget of 200 sounding sources (`OSCILLATOR_BUDGET`). Past it, the quietest
  older notes fade out, so a dense or pedalled piece stays within what a phone renders. Drums are
  not counted.
- Measured is the heavy path: up to 24 partials per note (36 with 3 unison strings), against 1–5
  oscillators for a synth patch. Every patch has `source: 'measured' | 'synth' | 'drums'`; use
  `isMeasured(patch)` and `patchLoad(patch, midi, velocity)` (also exported) to flag or budget
  heavy arrangements before they reach the audio thread.

How the instruments are measured, the sources and their licences are in
[docs/measured-instruments.md](docs/measured-instruments.md).

`instrumentCatalog()` describes the bank for a picker: each instrument's family, how it is made and
the styles that use it. `AUDITION_PHRASES` has two bars to hear each family with, and
`patchOctave(patch)` says how many octaves from the written note a patch sounds.

### Level-matching instruments

`PATCH_LOUDNESS` maps every bank instrument id to its measured playing loudness at `vol=1`, and
`volumeForLoudness(id, targetLu)` returns the track volume that reaches a target:

```ts
import { volumeForLoudness } from 'toneweft';

const vol = volumeForLoudness('saw-lead', -24); // about 2.0
```

The table is measured before the style's effects, so the numbers hold in every style. A `vol` above
1 needs `vol.<style>=` (up to 4) in the song. See [docs/patch-levels.md](docs/patch-levels.md) for
the table and how to regenerate it.

### Writing score text

For importers and generators that write `.song` text, these are the reverse of the parser:
`midiName(midi, NOTE_NAMES.flats)` spells a note, `durationText(ticks)` and `splitDuration(ticks)`
write lengths (3840 ticks a whole note), `parseChordSymbol('Am7')` reads a chord into its root,
intervals and bass, and `drumForMidi(38)` names the drum for a General MIDI number.

### Browser checks for your app

`toneweft/tools/browser` exports `openEdge()` (a headless browser with audio muted; pass
`{ proxy: true }` to open a page on the internet through the environment's proxy) and `sleep()`;
`toneweft/compose` exports the tools a script needs to write a song: chord symbols, voicings, drum grids, sections and the
file itself. Drumline Radio's songs and a game's are built with the same ones
([guide](skills/toneweft/references/composing.md)). `toneweft/tools/loudness` exports `gatedLoudness()` and `kWeighting()`, the BS.1770 meter.

### Cues

A song with a `loop:` header is a cue: intro, loop and ending. These pure helpers measure it, the
same numbers `npx toneweft check` prints:

| Export | What it does |
| --- | --- |
| `cueParts(song)` | `{ intro, loop, ending, total }` in seconds, or `null` without a `loop:` header. |
| `cueLayers(song)` | The layers a bake renders, one stem each, such as `['base', 'boss']`. |
| `cueBytes(song, quality?)` | Estimated bytes in a game's memory once baked: the intro and the loop with their tails, once per layer. |
| `gameLoop(song)` | The bars a game repeats: the `loop:` header's, or every numbered bar. |
| `cueWarnings(song, limits?)` | Length and seam warnings, as text; empty when the cue is fine. |
| `notesPastLoopEnd(song)` | Non-drum notes that start in the loop and sound past its end, as `<track> bar <n>`. |
| `DEFAULT_CUE_LIMITS` | `{ loopSeconds: 60, introSeconds: 15, endingSeconds: 15, songSeconds: 90 }`. |
| `GAME_CUE_QUALITY` | `{ sampleRate: 44100, channels: 2, tailSeconds: 3 }`, what `toneweft bake` renders. |

### Offline rendering

`renderSong(song, style, onProgress?)` needs `OfflineAudioContext`, so it is browser-only. It returns
an `AudioBuffer`; `encodeWav` turns channel data into WAV bytes. It ignores a `loop:` header and
renders the song straight through.

```ts
import { encodeWav, renderSong } from 'toneweft';

const buffer = await renderSong(parsed.song, 'cinematic');
const wav = encodeWav(
  [buffer.getChannelData(0), buffer.getChannelData(1)],
  buffer.sampleRate,
);
```

From the command line, `npx toneweft render <song>` does this and also saves MP3.

## Games

Games import `toneweft/game`, a 7 KB download with one class for music, a boss layer, sound effects and
volume levels:

```ts
import { GameAudio } from 'toneweft/game';

const audio = new GameAudio({ music: 'music/', sfx: 'sounds.sfx' });
audio.playMusic('menu');
startButton.addEventListener('click', () => audio.init());
audio.sfx('hit');
```

Songs play live while you write them. `npx toneweft bake public/music` turns them into audio files before
you ship, with no change in the code. [docs/games.md](docs/games.md) is the whole guide, on one page.

## Writing songs

The score format is documented in [docs/song-format.md](docs/song-format.md). The composing workflow,
from cue sheet to game wiring, is in [docs/workflow.md](docs/workflow.md).

## Agent skill

The package ships an [Agent Skills](https://agentskills.io) skill in `skills/toneweft/` that teaches
a coding agent (Claude Code or any harness that reads `SKILL.md`) the Toneweft loop: cue sheet,
`.song` writing, `npx toneweft check`, listening with the audition page, and
wiring songs into a game. It points at the installed docs, so it always matches the installed
version. Copy it into the project after installing Toneweft:

```bash
mkdir -p .claude/skills && cp -r node_modules/toneweft/skills/toneweft .claude/skills/
```

For a personal install across projects, copy it to `~/.claude/skills/` instead. Re-copy after
upgrading Toneweft.

## Listening page

`site/` is a page with every song, sound and instrument the package ships, read from their files, so a new one
shows up by itself. Cloudflare builds it from `wrangler.jsonc`, with a link for every branch, so a change can be heard
before it is merged or published. Its typeface is Instrument Sans (SIL Open Font License 1.1).

## Scripts

These scripts are for working on Toneweft itself. A game that installs the package should use the
`npx toneweft` commands above.

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests. |
| `npm run dev` | The listening page: every song, sound and instrument in the package. |
| `npm run build:site` | Build that page into `dist-site/`, which Cloudflare Pages serves. |
| `npm run check:site` | Browser check of the built page: every song, sound and instrument family plays. |
| `npm run typecheck` | Strict TypeScript check for the library and tools. |
| `npm run build` | Typecheck, library bundle, type declarations and CLI bundle. |
| `npm run build:lib` | Library bundle and type declarations only. |
| `npm run build:cli` | Node CLI bundle (`dist/cli.js`). |
| `npm run prepare` | Build the library and CLI, as a git install does. |
| `npm run prepublishOnly` | Unit tests and typecheck; `npm publish` runs it first, then `prepare` builds. |
| `npm run check:songs` | Parse the example songs and count clashes and off-chord notes. |
| `npm run render -- <song>` | Save a song as an MP3 or WAV file, the same as `npx toneweft render`. |
| `npm run check:sfx` | Browser check of sound effects: limits, volumes, variation and times. |
| `npm run sfx -- <file.sfx>` | Offline SFX length, peak, loudness and repeat-stacking check. |
| `npm run song-levels -- <dir>` | Per-song `setTrim()` table to -14 LUFS, the same as `npx toneweft song-levels` ([docs/song-levels.md](docs/song-levels.md)). |
| `npm run check:late` | Browser scheduler late-note check. |
| `npm run check:clicks` | Browser check that every measured instrument starts and ends its notes without clicks; `-- --all` plays every note at every velocity step (the full pass for a new or re-measured instrument). |
| `npm run check:cut` | Browser check that cutting notes short (pause, seek, a style change) fades them without a click and leaves the sound before the cut unchanged. |
| `npm run check:measured-cpu` | Browser check that measured notes through the AudioWorklet match the oscillator path and render at least 3x faster. |
| `npm run bench:playback` | Offline playback work benchmark over fixture songs; `--json`/`--compare` for ratio baselines ([docs/benchmarking.md](docs/benchmarking.md)). |
| `npm run bench:realtime` | Live AudioContext playback benchmark: browser CPU, main-thread jank, audio-clock drift and callback jitter. |
| `npm run bench:target` | Opens the target-machine measurement page (`tools/bench/target.html`) for render capacity/underruns. |
| `npm run check:stall` | Browser scheduler stall check. |
| `npm run check:game-api` | Browser routing, loop, layer and dispose check. |
| `npm run song-cpu -- <song> [--tracks] [--fallback]` | What a song costs to play with the current engine, as a share of one CPU core, per layer and track. |
| `npm run check:game-audio [-- live\|files]` | Browser check of `GameAudio`, on live songs and on baked files: songs, crossfades, boss layer, mute, effects, ducking and the messages for mistakes. |
| `npm run check:game-cpu [-- <song>]` | `GameAudio` with a baked song and ten sounds a second must cost no more CPU than basic hand-written Web Audio. |
| `npm run bake -- <song\|sfx\|dir>` | Saves a game's songs and sounds as audio files, the same as `npx toneweft bake`. |
| `npm run check:bake` | Browser check of baked songs: loops without gaps, plays on through a frozen page, and the files and sounds match what was rendered. |
| `npm run check:audition` | Browser check of the audition page. |
| `npm run audition -- <songs dir>` | Start the dev-only audition page for a song folder. |
| `npm run levels -- <patch:note,...>` | Patch RMS, peak and energy-split check. |
| `npm run patch-levels [-- --write] [style]` | Measure every bank patch's playing loudness at vol 1; write the docs table and library data with `--write`. |
| `npm run timbre -- <style> <patch,...>` | Patch harmonic-timbre check. |
| `npm run measure -- analyze <dir> --name <id>` | Measure recordings of a struck or plucked instrument into a model table; `compare <dir>` opens the listening page, `notes` prints the note list. See [docs/measured-instruments.md](docs/measured-instruments.md). |

## Layout

```text
src/music/    song parser, timing, pitch, roles, chords
src/audio/    engine, voices, patches, instruments, styles, curves, strings, measured, measured-worklet, WAV
src/audio/measured-models/  measured instrument models, generated by `npm run measure -- analyze`
src/game/     toneweft/game: GameAudio, baked and live songs, sound effects, the bake
src/sfx/      sound-effect parser
src/index.ts  public exports (src/game/index.ts for games)
starter.sfx   23 common game sounds to copy
library/      six songs, and 12 sci-fi sounds, to copy into a game, with labels and sets
site/         the listening page: every song, sound and instrument, built from their files
bin/          `toneweft` command
examples/     demo song and demonstration sounds
tests/        unit tests and fixture song
docs/         overview, plan, song and sfx formats, workflow, games, measured instruments, patch levels,
              song levels, benchmarking
skills/       agent skill shipped in the package
tools/        song checks, audition page, browser checks, CLI command bodies, measuring tools
```

## Roadmap

- custom style registration, or a built-in dark-fantasy style
- optional radio metadata headers
- headroom and layer-balance checks

## License

MIT. See [LICENSE](LICENSE). Toneweft is derived from Drumline Radio, also MIT.
