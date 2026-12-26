# Toneweft

A small browser-first Web Audio music engine for music apps, games and sound effects. A song is a
plain-text score: Toneweft parses it, builds a timeline and plays it through a synthesized instrument bank and a style, either
live or offline to an `AudioBuffer`. It has no runtime dependencies and no audio assets.

**New here?** [docs/overview.md](docs/overview.md) is a one-page map of how it works: the path of a
song, the four ways to play, where each instrument's sound comes from, and where the detail lives.

Toneweft started as the engine inside [Drumline Radio](https://github.com/Old-GenS/drumline-radio),
without the radio UI or song library. It now powers Drumline Radio, Tabweft (Guitar Pro playback),
Emberfall and Emberswarm.

## Status

The engine, game API, game mode, sound effects, audition page, command line and agent skill work.
The game API covers output routing, disposal, bar loops and layer fades, each with a browser check.
Game mode pre-renders cues and sound effects in the browser and plays them from memory. Sound effects
have their own `.sfx` format and `Sfx` player, with a browser API check and a levels tool. The package
is on npm and ships the `toneweft` command and an agent skill. Custom style registration and a
dark-fantasy style are the next milestone. The audition page is a dev-only review tool; it is not part of the library bundle.
Measured instruments (piano, guitars, basses, mallets, harp, bells, celesta and others) are
synthesized from numbers measured off free recordings and play through an AudioWorklet.

## Install

```bash
npm install toneweft
```

The library has no runtime dependencies. The `balance`, `render`, `sfx`, `song-levels` and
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
npx toneweft check music
npx toneweft check music --detail
npx toneweft check music --siblings techno
npx toneweft check music --max-loop-seconds=45
npx toneweft report music/theme.song
npx toneweft report music/theme.song --verbose
npx toneweft report music/theme.song --budget 120
npx toneweft balance music/theme.song
npx toneweft balance music/theme.song lofi 16
npx toneweft render music/theme.song --out theme.mp3
npx toneweft sfx music/hit.sfx
npx toneweft audition music
npx toneweft audition music --host --https
npx toneweft bake music --out public/music
npx toneweft song-levels music --table src/song-levels.ts --write
npx toneweft patch-levels
npx toneweft levels saw-lead:67,oboe:67
npx toneweft timbre synthwave saw-lead
npx toneweft copies src tools
```

- `check <dir|song|sfx>` parses every `.song` and `.sfx` directly in a folder (songs first, each
  sorted) or one song or sfx file, reports each song's length, clashes, explained clashes and
  off-chord count, and each sfx file's sound count. It exits nonzero on a parse error or when the
  folder has no songs and no sfx files. `--detail` adds every clash and off-chord line, and
  `--siblings <style>` lists each song in that style with its key, tempo, length and instruments, so
  a new song can avoid the same lineup. Under a
  song with a `loop:` header it prints a `cue:` line (intro, loop and ending seconds, layers, and
  the estimated size once baked at game quality) and a `warning:` line for each length limit the
  cue breaks; warnings never fail the command. The limits default to a 60 s loop, a 15 s intro and
  ending and a 90 s song, and `--max-loop-seconds=N`, `--max-intro-seconds=N`,
  `--max-ending-seconds=N` and `--max-song-seconds=N` change them.
- `report <song>` prints the per-track density, register, velocity spread, repetition and energy
  report, plus the song's mean and peak concurrent oscillator/partial load and its measured-track
  count (`load:`), with a load column per track. `--verbose` adds the track order. `--budget N`
  flags the song and exits 1 when peak load exceeds N oscillators.
- `balance <song> [style|all] [bars]` renders the song offline in headless Chromium and prints each
  track's playing loudness per section, the same check as `npm run balance`. It needs `vite`.
- `render <song> [--out <file>] [--style <id>] [--target <lufs>]` saves a song as an audio file, for
  sharing or using outside a Toneweft app. It renders in headless Chromium at 44.1 kHz stereo through
  the default master, sets the level to -14 LUFS (or `--target`), and writes a tagged 192 kbit/s
  `.mp3` or a 16-bit `.wav`, by the ending of `--out` (default: `<song>.mp3` in the current folder).
  MP3 needs `ffmpeg`; without it a `.wav` is saved instead and a message says so. A `loop:` header is
  ignored. It replaces an existing file of the same name, and needs `vite`. A long song can take a few
  minutes on a small machine; it prints its progress, and `RENDER_TIMEOUT` sets the seconds one render
  may take (600).
- `bake <song|dir> [--out <dir>] [--check]` saves game cues (songs with a `loop:` header) as audio
  files, one per part and layer, with a manifest that `loadBakedCue()` reads, so a shipped game never
  runs the synth. MP3 at 96 kbps by default, which needs `ffmpeg`; `--format wav` doesn't. Unchanged
  songs are skipped, and `--check` fails when a song needs baking again. It needs `vite`. Options and
  costs: [docs/baked-files.md](docs/baked-files.md).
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

Open the printed URL, then edit `examples/demo.song` and refresh.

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
| `setTrim(db, immediate?)` | Sets the song's level trim in dB (±24), before the master chain: hosts match loudness between songs with it, from a measured table (`npx toneweft song-levels`). It glides over 50 ms unless `immediate` is true (`bakeCue()` sets it at once). |
| `trim` | The level trim last set with `setTrim()`, in dB; 0 before any call. |
| `volume` | The master volume last set with `setVolume()`, from 0 to 1; 1 before any call. |
| `setLoop({ fromBar, toBar })` | Loops the numbered bars, inclusive; `null` clears it. Throws `RangeError` for an invalid range. |
| `setLayerVolume(layer, value, fadeSeconds?)` | Fades one layer to a volume from 0 to 1. |
| `getLayerVolume(layer)` | Returns the layer's current volume. |
| `dispose()` | Stops timers, voices and beds, disconnects owned nodes and leaves the host context open. |
| `bookOfflinePart(ctx, fromBar, toBar, preroll, layer?)` | Books the notes written in those bars (only `layer`'s tracks when given) into an `OfflineAudioContext`, the part's first bar at `preroll` seconds; `bakeCue()` uses it. Await the promise it returns along with `ctx.startRendering()`: it rejects if some notes could not be booked. |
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

**Master loudness note:** 0.6.9 made the master chain gentler, so with the default `masterChain`
music is about 8–10 dB quieter than in 0.6.8. `Sfx` does not pass through the master chain, so
hosts mixing music and effects across that upgrade should re-check their balance (or set
`masterChain: false` and use the game's own master chain). Drumline Radio's song-level trims and
baked cue `trim` absorb the difference.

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
`toneweft/tools/loudness` exports `gatedLoudness()` and `kWeighting()`, the BS.1770 meter.

### Cues

A song with a `loop:` header is a cue: intro, loop and ending. These pure helpers measure it, the
same numbers `npx toneweft check` prints:

| Export | What it does |
| --- | --- |
| `cueParts(song)` | `{ intro, loop, ending, total }` in seconds, or `null` without a `loop:` header. |
| `cueLayers(song)` | The layers a bake renders, one stem each, such as `['base', 'boss']`. |
| `cueBytes(song, quality?)` | Estimated bytes once baked: every part with its tail, once per layer, as 32-bit floats. |
| `cueWarnings(song, limits?)` | Length and seam warnings, as text; empty when the cue is fine. |
| `notesPastLoopEnd(song)` | Non-drum notes that start in the loop and sound past its end, as `<track> bar <n>`. |
| `DEFAULT_CUE_LIMITS` | `{ loopSeconds: 60, introSeconds: 15, endingSeconds: 15, songSeconds: 90 }`. |
| `GAME_CUE_QUALITY` | `{ sampleRate: 22050, channels: 1, tailSeconds: 2 }`, the `game` bake preset. |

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

## Sound effects

Sound effects live in their own plain-text `.sfx` files, one block per sound, and play through a
separate `Sfx` player. They are not part of the music `Engine` and do not need a song. The full
format is in [docs/sfx-format.md](docs/sfx-format.md).

```text
sfx hit
  noise bandpass 900>450 dur=0.1 vol=0.16
  tone triangle 160>80 dur=0.1 vol=0.16 verb=0.25
  vary pitch=6 vol=10
  limit voices=4 gap=0.03
```

`new Sfx(ctx, options)` takes any `BaseAudioContext`. `options.destination` is required; it is
usually the host's SFX bus. `options.reverb` is any node the host uses as a reverb input, and
`options.random` replaces `Math.random` for deterministic tests.

| Member | What it does |
| --- | --- |
| `load(bank)` | Replaces the loaded bank and resets every sound's limit state. |
| `play(name, options?)` | Plays one sound. Options are `volume`, `pitch` and `when`. Returns `false` for an unknown name, after `dispose()`, for a `when` that is not a valid time, or when a `limit` drops the play; returns `true` otherwise. |
| `has(name)` | Whether the current bank has that sound. |
| `names` | The sound names in file order. |
| `bake(options?)` | Renders every sound into buffers so `play()` starts one buffer per sound instead of a synth voice. `variations` (default 4) per sound with a `vary` line, `sampleRate` (default 22050). Browser-only; `load()` clears it. |
| `isBaked` | Whether `bake()` has rendered the loaded bank. |
| `bakedBytes` | Bytes the baked buffers take; 0 before `bake()`. |
| `dispose()` | Stops every playing voice and leaves the host context open. |
| `disposed` | Whether `dispose()` has run. |

```ts
import { Sfx, parseSfx } from 'toneweft';

const parsed = parseSfx(sfxText);
if (!parsed.ok) throw new Error(parsed.errors.join('; '));

const sfxBus = ctx.createGain();
const sfxReverb = ctx.createGain(); // the host's reverb input, or a convolver
sfxBus.connect(ctx.destination);
sfxReverb.connect(ctx.destination);

const sfx = new Sfx(ctx, { destination: sfxBus, reverb: sfxReverb });
sfx.load(parsed.bank);
sfx.play('hit');                 // routed to the SFX bus, dry plus its reverb send
sfx.play('hit', { pitch: 0.9, when: ctx.currentTime + 0.1 });
```

A starter bank of 20 common game sounds (UI, combat, rewards, movement, endings) ships as
`STARTER_SFX` text: `const parsed = parseSfx(STARTER_SFX); sfx.load(parsed.bank);`. Replace or
extend any block in your own `.sfx` file; a repeated `sfx` name is a parse error that fails the
whole bank, so delete or rename the starter blocks you replace before parsing.

Keep the music and SFX on separate buses so the game can mix them independently. `dispose()` the
`Sfx` when the scene ends; it never closes the shared context or touches the music `Engine`.

## Getting started with game mode

A short path from an empty page to music, a boss layer and effects:

```ts
import { BakedPlayer, Sfx, bakeCue, parseSfx, parseSong, STARTER_SFX } from 'toneweft';

// 1. Create the context on a user gesture and the buses the game mixer owns.
const ctx = new AudioContext();
const master = ctx.createDynamicsCompressor();  // the game's own master chain (limiter/compressor)
master.threshold.value = -1;
master.ratio.value = 20;
const musicBus = ctx.createGain();
const sfxBus = ctx.createGain();
const sfxReverb = ctx.createGain();          // the game's reverb input, or a convolver
musicBus.connect(master);
sfxBus.connect(master);
sfxReverb.connect(master);
master.connect(ctx.destination);

// 2. Music: bake the cue once, or run an Engine live if load time matters more than CPU.
const parsed = parseSong(songText);
if (!parsed.ok) throw new Error(parsed.errors.join('\n'));
const cue = await bakeCue(parsed.song, { quality: 'game', trim: -2 });
const music = new BakedPlayer(ctx, { destination: musicBus, masterChain: false });
music.play(cue);                             // intro, then the loop

// 3. Effects: load the starter bank (or your own .sfx text) and play sounds.
const sfxParsed = parseSfx(STARTER_SFX);
if (!sfxParsed.ok) throw new Error(sfxParsed.errors.join('\n'));
const sfx = new Sfx(ctx, { destination: sfxBus, reverb: sfxReverb });
sfx.load(sfxParsed.bank);
sfx.play('hit', { pitch: 0.95, volume: 0.9 });

// 4. Intensity, cue changes and teardown.
music.setLayerVolume('boss', 1, 1.5);
music.stop({ ending: true });
sfx.dispose();
music.dispose();
```

- **Files, baked or live.** For a game you ship, bake the songs to audio files
  (`npx toneweft bake`) and load them with `loadBakedCue()` instead of `bakeCue()`: the player waits
  only for the download. `bakeCue()` needs no audio files but renders each cue on the player's device,
  about 4 to 8 s for a rich one on a fast machine and longer on a phone. A live `Engine` starts
  instantly but synthesizes every note, so use it while you write the music.
- **Master chain.** The sample passes `masterChain: false` because the game's own master chain (the
  compressor above) is in the path; baked stems never include Toneweft's master. A game without its
  own chain should omit `masterChain` (default `true`) and connect the buses straight to
  `ctx.destination`, so Toneweft's gentle master runs.
- **Starter effects.** `STARTER_SFX` is a text bank of 20 common game sounds (UI, combat, rewards,
  movement, endings). Load it as is, or copy the blocks you want into your own `.sfx` file and
  retune them; a repeated `sfx` name is a parse error, so delete or rename a starter block you
  replace. `Sfx.bake()` renders the bank to buffers too, like the music.
- **No assets, if you like.** With `bakeCue()` only the `.song` and `.sfx` text ships. Baked files add
  about 0.7 MB a minute for each layer.
- **Balance.** Keep music under the effects and leave headroom on the game's master bus: give
  cues a `trim` (or `Engine.setTrim`) for equal loudness and check the SFX peaks with
  `npx toneweft sfx`.
- **Autoplay.** Create the `AudioContext` and call `ctx.resume()` on the first user gesture;
  never at import time.

## Game mode: baked music

For games, a cue can be rendered once and played from buffers, instead of running the synth live.
Playback then costs a few buffer sources, about 0.1% of a CPU core. There are two ways to get the
buffers, and `BakedPlayer` plays both the same:

- **Before shipping:** `npx toneweft bake music --out public/music` writes audio files, and
  `await loadBakedCue(ctx, 'music/boss.json')` loads them. Best for a finished game. See
  [docs/baked-files.md](docs/baked-files.md).
- **On the player's device:** the game ships the `.song` text and `bakeCue()` renders it when the game
  loads. Nothing is downloaded, but a rich 50 s cue with two layers takes about 8 s on a fast machine
  at `game` quality and about 20 s at `full`.

A cue is a song with a `loop:` header: the intro plays once, the loop repeats, and the ending plays
when the game stops it. Each part is rendered once per layer, with its reverb tail; the player starts
each loop pass exactly one loop length after the last while the previous pass's tail still rings, so
the seam has no gap or click.

```ts
import { BakedPlayer, bakeCue, parseSong } from 'toneweft';

const cue = await bakeCue(parsed.song, { quality: 'game' }); // or 'game-stereo', 'full'
const music = new BakedPlayer(ctx, { destination: musicBus });
music.play(cue);                         // intro, then the loop
music.setLayerVolume('boss', 1, 1.5);    // fade a layer
music.play(nextCue, { crossfade: 2 });   // change cue
music.stop({ ending: true });            // ending at the end of the current pass
```

| Quality | Sample rate | Channels | Reverb cap | Memory per minute |
| --- | --- | --- | --- | --- |
| `game` (default) | 22 050 Hz | mono | 1.5 s | about 5 MB |
| `game-stereo` | 22 050 Hz | stereo | 1.5 s | about 11 MB |
| `full` | 44 100 Hz | stereo | none | about 21 MB |

That is for each layer. The two `game` presets are 8 to 17 dB weaker above 9 kHz, so cymbals and bells
sound duller; `full` matches live playback, and so do baked files.

`bakeCue(song, { style?, quality?, onProgress?, trim? })` returns `{ intro, loop, ending, layers, preroll,
quality, bytes }`, the same as `loadBakedCue(ctx, url, { fetch? })`; `intro` and `ending` are `null` when the song has none. A custom quality is
`{ sampleRate, channels, reverbMaxSeconds, tailSeconds }`. Stems are rendered without the master
chain, and the player runs one master chain over their sum. The crackle and air beds are not baked. `trim` (dB, like
`Engine.setTrim`) is baked into every stem, so cues of different loudness play at the same level.

| `BakedPlayer` member | What it does |
| --- | --- |
| `new BakedPlayer(ctx, options?)` | `destination` (default `ctx.destination`), `masterChain` (default `true`), `lookahead` seconds (default 5): music plays on through a frozen page for this long or a whole loop, whichever is more. |
| `play(cue, { crossfade? })` | Plays the intro (if any), then repeats the loop. A playing cue is cut quickly, or crossfaded over `crossfade` seconds. |
| `stop({ ending?, fadeSeconds? })` | With `ending`, finishes the current pass and plays the ending (or just stops at the end of the pass when there is none); otherwise fades out from now (default 0.03 s). |
| `setLayerVolume(layer, value, fadeSeconds?)` | Fades a layer from 0 to 1; the volume holds for later cues with that layer. |
| `getLayerVolume(layer)` | The layer's volume; 1 by default. |
| `setVolume(value)`, `volume` | The output volume from 0 to 1. |
| `playing`, `cue` | Whether a cue is playing, and which. |
| `onEnded` | Runs when a cue ends on its own, after its ending or last pass; not after a fade-out stop. |
| `dispose()`, `disposed` | Stops everything and disconnects; the context stays open. |

`npm run check:bake` bakes the demo song and a seam-test cue, plays each through the player, and
checks the seams, the passes, the ending, a page that freezes across a loop point, the files from
`toneweft bake` and the baked sound effects.

## Game integration

`GameAudio` is the whole setup for a game: a mixer with music and effects buses, a looping song per
theme, a boss layer, a sound bank with reverb, and volume levels.

```ts
import { GameAudio } from 'toneweft';
import menu from '../music/menu.song?raw';
import fight from '../music/fight.song?raw';
import sfx from '../sfx/game.sfx?raw';

const audio = new GameAudio({
  themes: { menu: { song: menu }, fight: { song: fight, gainDb: -3 } },
  sfx,
});
audio.playMusic('menu');          // remembered until init()
button.onclick = () => audio.init();
audio.playMusic('fight', true);   // with the boss layer; setIntensity(false) fades it out
audio.playMusic('menu', false, { crossfade: 2 });   // fade over; default crossfadeSeconds, else a cut
audio.sfx('hit');
audio.sfx('coin', { pitch: 1.5, volume: 0.6 });     // also `when`, as in Sfx.play()
audio.sfx('victory', { duck: true });               // turn the music down while it plays
audio.duckMusic(3);               // or for 3 s, under a voice line
audio.setMusicLevel(0.5);         // 0 pauses the engine, so muted music costs no CPU
await audio.suspend();            // hidden page; resume() carries on
```

- **Crossfades** are off unless you ask: set `crossfadeSeconds` for the whole game or `crossfade` on one
  `playMusic()` call (`crossfade: 0` cuts). They need a second engine: `crossfadeSeconds` builds it
  in `init()`, while a game that only uses `crossfade` freezes for 0.2 s or more at its first one. Two
  songs play while a fade lasts, so keep fades short on phones. Going back to a theme that is still fading out
  picks it up where it is; any other theme starts from the top.
- **Ducking** drops the music by `duckDb` (default -9) and brings it back over 0.6 s. Overlapping
  ducks join up instead of adding.
- A rising sound needs one block, not one per step: play it with a higher `pitch` each time.

`engine`, `player`, `musicBus`, `sfxBus` and `counts` are there for tests and metering; read `engine`
afresh each time, because a crossfade changes which one plays. To build your
own mixer instead, create the `AudioContext` and music bus in the host, resume the context on the first user gesture,
and route the engine into the bus. Keep SFX on a separate bus.

```ts
const ctx = new AudioContext();
const musicBus = ctx.createGain();
const sfxBus = ctx.createGain();
musicBus.connect(ctx.destination);
sfxBus.connect(ctx.destination);

const engine = new Engine(ctx, { destination: musicBus, masterChain: false });
engine.load(parsed.song);

document.addEventListener('click', async () => {
  if (ctx.state === 'suspended') await ctx.resume();
  engine.play();
}, { once: true });

// A boss enters: fade the boss layer in without loading another song.
engine.setLayerVolume('boss', 1, 1.5);

// Scene teardown: stop the engine but leave the host context and SFX alone.
engine.dispose();
```

Mark the bars a game scene repeats with a `loop:` header in the song (`load()` applies it), or set
them from code with `engine.setLoop({ fromBar, toBar })`; read
`engine.position` and `engine.playing` for UI or scene logic. Do not start audio before the host
resumes the context.

## Writing songs

The score format is documented in [docs/song-format.md](docs/song-format.md). The composing workflow,
from cue sheet to game wiring, is in [docs/workflow.md](docs/workflow.md).

## Agent skill

The package ships an [Agent Skills](https://agentskills.io) skill in `skills/toneweft/` that teaches
a coding agent (Claude Code or any harness that reads `SKILL.md`) the Toneweft loop: cue sheet,
`.song` writing, `npx toneweft check` / `report` / `balance`, listening with the audition page, and
wiring songs into a game. It points at the installed docs, so it always matches the installed
version. Copy it into the project after installing Toneweft:

```bash
mkdir -p .claude/skills && cp -r node_modules/toneweft/skills/toneweft .claude/skills/
```

For a personal install across projects, copy it to `~/.claude/skills/` instead. Re-copy after
upgrading Toneweft.

## Scripts

These scripts are for working on Toneweft itself. A game that installs the package should use the
`npx toneweft` commands above.

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests. |
| `npm run dev` | Browser demo. |
| `npm run preview` | Preview a production build. |
| `npm run typecheck` | Strict TypeScript check for the library and tools. |
| `npm run build` | Typecheck, library bundle, type declarations and CLI bundle. |
| `npm run build:lib` | Library bundle and type declarations only. |
| `npm run build:cli` | Node CLI bundle (`dist/cli.js`). |
| `npm run prepare` | Build the library and CLI, as a git install does. |
| `npm run prepublishOnly` | Unit tests and typecheck; `npm publish` runs it first, then `prepare` builds. |
| `npm run check:songs` | Parse songs and report clashes and off-chord notes. |
| `npm run report:song -- <song>` | Per-track density, register, dynamics and energy report. |
| `npm run balance -- <song>` | Per-track offline playing-loudness balance check. |
| `npm run render -- <song>` | Save a song as an MP3 or WAV file, the same as `npx toneweft render`. |
| `npm run check:sfx` | Browser check of the `Sfx` player and limits. |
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
| `npm run check:game-audio` | Browser check of `GameAudio`: themes, crossfades, boss layer, mute, effects, ducking, suspend and dispose. |
| `npm run bake -- <song\|dir> --out <dir>` | Saves game cues as audio files, the same as `npx toneweft bake`. |
| `npm run check:bake` | Browser game-mode check: baked cues loop without gaps, end on their ending and play on through a frozen page; baked files and sfx match live. |
| `npm run check:audition` | Browser check of the audition page. |
| `npm run audition -- <songs dir>` | Start the dev-only audition page for a song folder. |
| `npm run levels -- <patch:note,...>` | Patch RMS, peak and energy-split check. |
| `npm run patch-levels [-- --write] [style]` | Measure every bank patch's playing loudness at vol 1; write the docs table and library data with `--write`. |
| `npm run timbre -- <style> <patch,...>` | Patch harmonic-timbre check. |
| `npm run measure -- analyze <dir> --name <id>` | Measure recordings of a struck or plucked instrument into a model table; `compare <dir>` opens the listening page, `notes` prints the note list. See [docs/measured-instruments.md](docs/measured-instruments.md). |

## Layout

```text
src/music/    song parser, timing, pitch, roles, chords
src/audio/    engine, voices, patches, instruments, styles, curves, strings, measured, measured-worklet, WAV, sfx player
src/audio/measured-models/  measured instrument models, generated by `npm run measure -- analyze`
src/sfx/      sound-effect parser
src/index.ts  public exports
src/demo.ts   browser demo
bin/          `toneweft` command
examples/     demo song and demonstration sounds
tests/        unit tests and fixture song
docs/         overview, plan, song and sfx formats, workflow, measured instruments, patch levels,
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
