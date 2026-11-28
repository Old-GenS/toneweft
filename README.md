# Toneweft

A tiny Web Audio music engine for browser games. Write a song as a text score, choose a style, and
play it live or render it offline.

Toneweft is extracted from [Drumline Radio](https://github.com/stansz/drumline-radio): the parser,
timeline, synth voices, instrument bank, styles and offline renderer, without the radio UI or song
library.

See [docs/plan.md](docs/plan.md) for the design decisions, Emberfall integration plan and roadmap.
Agents should start with [AGENTS.md](AGENTS.md).

## Status

This is the initial extraction. It builds, tests and runs a browser demo. The game-facing API
(output routing, disposal, loop points, layers and custom style registration) is the next step.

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

const engine = new Engine(new AudioContext());
engine.load(parsed.song);
engine.setStyle('cinematic');
engine.play();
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

## Layout

```text
src/music/    song parser, timing, pitch, roles, chords
src/audio/    engine, voices, patches, instruments, styles, curves, strings, WAV
src/index.ts  public exports
examples/     demo song
tests/        unit tests and fixture song
docs/         plan and song format notes
```

## Roadmap

- `Engine(context, destination?)` so games can route music through their own bus
- `dispose()` for clean teardown
- bar-based loop points
- track/layer volume fades for boss/intensity changes
- custom style registration
- a small game-facing `MusicEngine` facade

## License

MIT. See [LICENSE](LICENSE). Toneweft is derived from Drumline Radio, also MIT.
