# Wiring Toneweft into a game

The full API is in `node_modules/toneweft/README.md`. Most games need only `GameAudio`: a mixer with
music and effects buses, a looping song per theme, a boss layer, sounds and volume levels.

```ts
import { GameAudio } from 'toneweft';
const audio = new GameAudio({ themes: { menu: { song: menuText }, fight: { song: fightText, gainDb: -3 } }, sfx: sfxText });
audio.playMusic('menu');         // remembered until init()
await audio.init();              // from a click or key press
audio.playMusic('fight', true);  // with the boss layer
audio.playMusic('menu', false, { crossfade: 2 });  // or crossfadeSeconds for every change; default is a cut
audio.sfx('hit', { pitch: 1.2, volume: 0.8 });     // raise pitch for combos instead of writing more sounds
audio.sfx('victory', { duck: true });              // music drops while it plays; duckMusic(seconds) for voice lines
```

Do not copy a mixer class from another game. For a game that already has its own `AudioContext`,
buses and SFX, use the engine directly:

```ts
import { Engine, parseSong, type Song } from 'toneweft';
import ashenText from '../music/ashen.song?raw';   // Vite raw import

const parsed = parseSong(ashenText);
if (!parsed.ok) throw new Error(parsed.errors.join('\n'));   // errors are line-numbered

// The host owns the context and resumes it on the first user gesture.
const ctx = new AudioContext();
const musicBus = ctx.createGain();
musicBus.connect(master);                 // the game's master chain (compressor etc.)

const trim = ctx.createGain();            // match the old music's loudness; measure, don't guess
trim.connect(musicBus);
const engine = new Engine(ctx, { destination: trim, masterChain: false });

engine.load(parsed.song);                  // applies the song's loop: header
// engine.setLoop({ fromBar: 1, toBar: 32 }) sets or changes it from code; RangeError if out of range
engine.setLayerVolume('boss', 0);          // start with the boss layer silent
engine.play();

// Intensity change: same song, fade a layer.
engine.setLayerVolume('boss', 1, 1.5);

// Scene or game teardown.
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

## Game mode (baked)

A shipped game should play finished audio, not run the live synth. Bake the songs to files before
shipping (`npx toneweft bake music --out public/music`, songs need a `loop:` header) and load them:

```ts
const cue = await loadBakedCue(ctx, 'music/boss.json');
// or, with no audio files, render it on the player's device: slow, 4-8 s for a rich cue on a fast machine
// const cue = await bakeCue(parsed.song);
const music = new BakedPlayer(ctx, { destination: musicBus });
music.play(cue);                                     // intro, then the loop
music.setLayerVolume('boss', 1, 1.5);
music.stop({ ending: true });                        // ending after the current pass

await sfx.bake();                                    // sound effects from buffers too
```

Decoded audio takes about 21 MB a minute per stereo layer, so load what a scene needs and drop the
rest. `GameAudio` plays songs live and can't use baked files yet. More:
`node_modules/toneweft/docs/baked-files.md`.

## Rules of thumb

- One `Engine` per music bus. Switch songs with `load()`; parse each song once and cache it.
- `masterChain: false` when the game already has a compressor/limiter, so music is not limited twice.
- Route music only to the music bus so the game's music volume and mute keep working. Toneweft has
  its own reverb; do not also send it into the game's reverb.
- `setLoop` and the layer volume survive across `play()`/`pause()`; `load()` replaces the loop with
  the new song's `loop:` header (or none), layer volumes persist per layer name.
- `onEnded` fires only for a song that is not looping.
- Put the new path behind a flag first (for example a `?toneweft` URL parameter), keep the old music
  until every cue is written, and add a browser check that plays a cue, fades the boss layer, mutes,
  and stops.
- Never create an `AudioContext` at import time; browsers block audio until a user gesture.
