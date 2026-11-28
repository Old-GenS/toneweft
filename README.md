# Toneweft

A small browser-first Web Audio music engine for games. A song is a plain-text score: Toneweft
parses it, builds a timeline and plays it through a synthesized instrument bank and a style, either
live in a game or offline to an `AudioBuffer`. It has no runtime dependencies and no audio assets.

Toneweft is extracted from [Drumline Radio](https://github.com/stansz/drumline-radio): the parser,
timeline, voices, instruments, styles and offline renderer, without the radio UI or song library.

## Status

The engine, game API, audition page, command line and agent skill work. The game API covers output
routing, disposal, bar loops and layer fades, each with a browser check. The package installs from a
GitHub commit (it is not on npm yet) and ships the `toneweft` command and an agent skill. Emberfall
uses it behind a flag. Custom style registration and a dark-fantasy style are the next milestone.
The audition page is a dev-only review tool; it is not part of the library bundle.

## Install

Install Toneweft straight from GitHub at a commit:

```bash
npm install github:Old-GenS/toneweft#<commit>
```

A git install runs the package's `prepare` script, so it builds `dist/` and the CLI bundle before
the package lands in `node_modules`. The library has no runtime dependencies. The `balance` and
`audition` commands need Vite, which is an optional peer dependency; add it to the project that uses
them:

```bash
npm install -D vite
```

Toneweft is not published to npm yet. Pinning a commit is deliberate: the package has no tagged
release.

## Command line

The `toneweft` command runs the song tools against a game project's own files. Paths are resolved
from the current directory, so these examples work from a game repository:

```bash
npx toneweft check music
npx toneweft check music --detail
npx toneweft report music/theme.song
npx toneweft report music/theme.song --verbose
npx toneweft balance music/theme.song
npx toneweft balance music/theme.song lofi 16
npx toneweft audition music
npx toneweft audition music --host
```

- `check <dir|song>` parses every `.song` directly in a folder (sorted) or one song, reports each
  song's length, clashes, explained clashes and off-chord count, and exits nonzero on a parse error
  or an empty folder. `--detail` adds every clash and off-chord line.
- `report <song>` prints the per-track density, register, velocity spread, repetition and energy
  report. `--verbose` adds the track order.
- `balance <song> [style|all] [bars]` renders the song offline in headless Chromium and prints each
  track's playing loudness per section, the same check as `npm run balance`. It needs `vite`.
- `audition <dir> [--host]` starts the dev-only audition page for a folder of songs. It needs
  `vite`; `--host` also listens on the LAN.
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
request. Add `--host` to open it from another device on the same network. The page is for review
only: it is not an editor and never ships in the package.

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
engine.play();
```

### Engine

`new Engine(ctx, options?)` takes any `BaseAudioContext`, so it also works with
`OfflineAudioContext`. `options.destination` is the output node (default `ctx.destination`) and
`options.masterChain` includes Toneweft's final compressor and limiter (default `true`).

| Member | What it does |
| --- | --- |
| `load(song)` | Stops playback and loads a parsed `Song`. |
| `play()` | Starts or resumes playback. |
| `pause()` | Stops playback and keeps the position. |
| `seek(seconds)` | Moves to a song position, clamped to `duration`; keeps playing if it was. |
| `setStyle(id)` | Switches to a style id and rebooks upcoming notes. |
| `setVolume(value)` | Sets the engine output volume from 0 to 1. |
| `setLoop({ fromBar, toBar })` | Loops the numbered bars, inclusive; `null` clears it. Throws `RangeError` for an invalid range. |
| `setLayerVolume(layer, value, fadeSeconds?)` | Fades one layer to a volume from 0 to 1. |
| `getLayerVolume(layer)` | Returns the layer's current volume. |
| `dispose()` | Stops timers, voices and beds, disconnects owned nodes and leaves the host context open. |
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

### Offline rendering

`renderSong(song, style, onProgress?)` needs `OfflineAudioContext`, so it is browser-only. It returns
an `AudioBuffer`; `encodeWav` turns channel data into WAV bytes.

```ts
import { encodeWav, renderSong } from 'toneweft';

const buffer = await renderSong(parsed.song, 'cinematic');
const wav = encodeWav(
  [buffer.getChannelData(0), buffer.getChannelData(1)],
  buffer.sampleRate,
);
```

## Game integration

Create the `AudioContext` and music bus in the host, resume the context on the first user gesture,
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

Loop the bars a game scene repeats with `engine.setLoop({ fromBar, toBar })`; read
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
| `npm run check:songs` | Parse songs and report clashes and off-chord notes. |
| `npm run report:song` | Per-track density, register, dynamics and energy report. |
| `npm run balance -- <song>` | Per-track offline playing-loudness balance check. |
| `npm run check:late` | Browser scheduler late-note check. |
| `npm run check:stall` | Browser scheduler stall check. |
| `npm run check:game-api` | Browser routing, loop, layer and dispose check. |
| `npm run check:audition` | Browser check of the audition page. |
| `npm run audition -- <songs dir>` | Start the dev-only audition page for a song folder. |
| `npm run levels -- <patch:note,...>` | Patch RMS, peak and energy-split check. |
| `npm run timbre -- <style> <patch,...>` | Patch harmonic-timbre check. |

## Layout

```text
src/music/    song parser, timing, pitch, roles, chords
src/audio/    engine, voices, patches, instruments, styles, curves, strings, WAV
src/index.ts  public exports
src/demo.ts   browser demo
bin/          `toneweft` command
examples/     demo song
tests/        unit tests and fixture song
docs/         plan, song format and workflow
skills/       agent skill shipped in the package
tools/        song checks, audition page, browser checks, CLI command bodies
```

## Roadmap

- custom style registration, or a built-in dark-fantasy style
- a `loop:` song header
- optional radio metadata headers
- headroom and layer-balance checks
- publish the package to npm

## License

MIT. See [LICENSE](LICENSE). Toneweft is derived from Drumline Radio, also MIT.
