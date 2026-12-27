# Wiring Toneweft in

## A game

Use `GameAudio` from `toneweft/game` and nothing else. Read `node_modules/toneweft/docs/games.md`, one page
with every call and option, before writing code. In short:

```ts
import { GameAudio } from 'toneweft/game';
const audio = new GameAudio({ music: 'music/', sfx: 'sounds.sfx' });   // public/music/*.song, public/sounds.sfx
audio.playMusic('menu');         // remembered until init()
button.onclick = () => audio.init();
audio.playMusic('fight', true);  // with the boss layer; setIntensity(false) fades it out
audio.sfx('hit', { pitch: 1.2, volume: 0.8 });     // raise pitch for combos instead of writing more sounds
```

- No songs yet? Copy `node_modules/toneweft/library/pieces/*.song`: a gothic menu, exploring and boss song.
- Before shipping: `npx toneweft bake public/music`, and the same with `--check` in the game's tests.
- Do not build a mixer, copy one from another game, or import the engine in a game: that makes players
  download and run the synth.
- Read the browser console: every wrong name, option or file is reported there with what to do.

## A music app

An app that seeks, changes styles or shows a position uses the engine directly:

```ts
import { Engine, parseSong, type Song } from 'toneweft';
import ashenText from '../music/ashen.song?raw';   // Vite raw import

const parsed = parseSong(ashenText);
if (!parsed.ok) throw new Error(parsed.errors.join('\n'));   // errors are line-numbered

// The host owns the context and resumes it on the first user gesture.
const ctx = new AudioContext();
const musicBus = ctx.createGain();
musicBus.connect(master);                 // the app's own master chain (compressor etc.)

const trim = ctx.createGain();            // match the old music's loudness; measure, don't guess
trim.connect(musicBus);
const engine = new Engine(ctx, { destination: trim, masterChain: false });

engine.load(parsed.song);                  // applies the song's loop: header
// engine.setLoop({ fromBar: 1, toBar: 32 }) sets or changes it from code; RangeError if out of range
engine.setLayerVolume('boss', 0);          // start with the boss layer silent
engine.play();

// Fade a layer in.
engine.setLayerVolume('boss', 1, 1.5);

// Teardown.
engine.dispose();                          // leaves the AudioContext open
```

## Several songs at one loudness

Songs keep their own loudness through the gentle master. To play several at the same level, measure
a trim table once and set it on every song or style change:

```bash
npx toneweft song-levels music --table src/song-levels.ts --write --styles home
```

```ts
import { trimFor } from './song-levels';  // generated: SONG_TRIMS and trimFor(id, style)
engine.load(song);
engine.setTrim(trimFor('ashen', song.meta.style));
```

Rerun it after changing songs. Options and a CI workflow to copy:
`node_modules/toneweft/docs/song-levels.md`.

## Rules of thumb for the engine

- One `Engine` per music bus. Switch songs with `load()`; parse each song once and cache it.
- `masterChain: false` when the app already has a compressor/limiter, so music is not limited twice.
- Route music only to the music bus so the app's volume and mute keep working. Toneweft has
  its own reverb; do not add another.
- `setLoop` and the layer volume survive across `play()`/`pause()`; `load()` replaces the loop with
  the new song's `loop:` header (or none), layer volumes persist per layer name.
- `onEnded` fires only for a song that is not looping.
- Never create an `AudioContext` at import time; browsers block audio until a user gesture.
