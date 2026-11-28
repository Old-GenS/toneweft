# Toneweft

A tiny Web Audio music engine for browser games. Write a song as a text score, choose a style, and
play it live or render it offline.

Toneweft is extracted from [Drumline Radio](https://github.com/stansz/drumline-radio): the parser,
timeline, synth voices, instrument bank, styles and offline renderer, without the radio UI or song
library.

See [docs/plan.md](docs/plan.md) for the design decisions, Emberfall integration plan and roadmap.
Agents should start with [AGENTS.md](AGENTS.md).

## Status

The initial extraction and the game API are complete: output routing, disposal, bar loops and
layer fades work, with a browser check for each. Custom style registration is the next step.

## Quick start

```bash
npm install
npm run dev
```

Open the printed URL, then edit `examples/demo.song` and refresh.

## Library API

```ts
import { Engine, parseSong } from 'toneweft';

const parsed = parseSong(songText);
if (!parsed.ok) throw new Error(parsed.errors.join('; '));

const ctx = new AudioContext();
const musicBus = ctx.createGain();
musicBus.connect(ctx.destination);

// Skip Toneweft's compressor/limiter when the host already has a master chain.
const engine = new Engine(ctx, { destination: musicBus, masterChain: false });
engine.load(parsed.song);
engine.setStyle('cinematic');
engine.setLoop({ fromBar: 1, toBar: 8 });
engine.setLayerVolume('boss', 1, 1.5);
engine.play();

// Later: stops timers, voices and beds without closing the host context.
engine.dispose();
```

Render a song offline:

```ts
import { encodeWav, renderSong } from 'toneweft';

const buffer = await renderSong(parsed.song, 'cinematic');
const wav = encodeWav(
  [buffer.getChannelData(0), buffer.getChannelData(1)],
  buffer.sampleRate,
);
```

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Browser demo |
| `npm test` | Unit tests |
| `npm run typecheck` | TypeScript check |
| `npm run build` | Library bundle and type declarations |
| `npm run check:songs` | Parse songs, report clashes and off-chord notes |
| `npm run report:song` | Per-track density, register, dynamics and energy report |
| `npm run balance -- <song>` | Per-track offline playing-loudness balance check |
| `npm run check:late` | Browser scheduler late-note check |
| `npm run check:stall` | Browser scheduler stall check |
| `npm run check:game-api` | Browser routing, loop, layer and dispose check |
| `npm run levels -- <patch:note,...>` | Patch RMS, peak and energy-split check |
| `npm run timbre -- <style> <patch,...>` | Patch harmonic-timbre check |

## Layout

```text
src/music/    song parser, timing, pitch, roles, chords
src/audio/    engine, voices, patches, instruments, styles, curves, strings, WAV
src/index.ts  public exports
examples/     demo song
tests/        unit tests and fixture song
docs/         plan and song format notes
tools/        song checks, report, browser balance/scheduler checks
```

## Roadmap

- custom style registration and a dark-fantasy style
- a `loop:` song header

## License

MIT. See [LICENSE](LICENSE). Toneweft is derived from Drumline Radio, also MIT.
