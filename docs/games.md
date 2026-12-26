# Music and sound effects for a game

One class plays all of a game's audio. You give it a folder of songs and a file of sounds, both plain
text, and call `playMusic()` and `sfx()`.

## 1. Put the files where your page can fetch them

```text
public/
  music/menu.song
  music/boss.song
  sounds.sfx
```

`public/` is the folder your bundler copies as it is (Vite, Next, Astro); without a bundler, any folder
beside your page. Install with `npm install toneweft`, and for 20 ready sounds to start from:

```bash
cp node_modules/toneweft/starter.sfx public/sounds.sfx
```

They are `click`, `hover`, `confirm`, `back`, `error`, `hit`, `crit`, `block`, `heal`, `powerup`, `ult`,
`coin`, `pickup`, `jump`, `land`, `explode`, `laser`, `boss`, `victory` and `defeat`. How to write your own:
[sfx-format.md](sfx-format.md), and [song-format.md](song-format.md) for songs.

## 2. Play them

```ts
import { GameAudio } from 'toneweft/game';

const audio = new GameAudio({ music: 'music/', sfx: 'sounds.sfx' });

audio.playMusic('menu');                            // music/menu.song; starts after init()
startButton.addEventListener('click', () => audio.init());   // browsers allow sound only after a click or key

audio.playMusic('boss');                            // change song
audio.setIntensity(true);                           // fade in the song's boss layer; false fades it out
audio.sfx('hit');
audio.sfx('coin', { pitch: 1.2, volume: 0.6 });     // a higher pitch for each coin in a row
audio.sfx('victory', { duck: true });               // the music drops while it plays
```

Addresses are relative to the page. A song loops until you change it: the bars its `loop:` header names,
or the whole song. Tracks marked `layer=boss` stay silent until `setIntensity(true)`.

A wrong name never stops the game. The console says what is wrong: `no sound called 'explod' in
sounds.sfx. Did you mean 'explode'?`

## 3. Before you ship, bake the songs

```bash
npx toneweft bake public/music
```

Nothing changes in your code. While you work, a song is played live by the synth, so an edit is heard on
the next reload. `bake` saves each song as audio files beside it, and `GameAudio` plays those as long as
the song hasn't changed since. A shipped game then never downloads or runs the synth.

Ship the `.song` files too; they are small. Run the same command with `--check` in your tests or build: it
fails when a song was edited and not baked again. `bake` needs `vite` and Chrome, Edge or Chromium, and
`ffmpeg` for MP3 (`--format wav` works without it, at ten times the size).

## Everything else

| Call | What it does |
| --- | --- |
| `load('forest', 'boss')` | Gets the next scene's songs ready, so they start at once, and frees the others. Without it a song is fetched when first played, and the last one plays on until then. |
| `playMusic(song, intense?, { crossfade })` | `intense` starts with the boss layer in. `crossfade` is in seconds. |
| `stopMusic()` | The next `playMusic()` starts from the top. |
| `setMusicLevel(0.5)`, `setSfxLevel(1)` | Volume sliders, from 0 to 1. |
| `duckMusic(3)` | Turns the music down for 3 seconds, under a voice line. |
| `suspend()`, `resume()` | For a hidden page. |
| `dispose()` | Stops everything and removes the mixer. |

| Option | Default | What it is |
| --- | --- | --- |
| `music`, `sfx` | | The songs' folder and the sounds' file. Leave out the one you don't use. |
| `gainDb` | `{}` | Evens out songs, such as `{ boss: -3 }`. |
| `crossfadeSeconds` | 0 | Fade between songs, for every change. |
| `layer`, `fadeSeconds` | `'boss'`, 1.5 | The layer `setIntensity()` fades, and how long it takes. |
| `duckDb` | -9 | How far ducking turns the music down. |
| `musicGain`, `sfxGain` | 0.36, 0.55 | The balance between music and effects. |
| `reverbSeconds` | 2.8 | The hall that sounds with `verb` ring in; 0 for none. |
| `createContext` | | Returns your own `AudioContext`, if the game has one. |

For tests: `playing` is `{ theme, source }`, with `source` `'live'` or `'files'`; `theme`, `intensity`,
`musicWanted`, `state`, `ready` and `counts` (plays of each sound) read the rest, and `ctx`, `musicBus` and
`sfxBus` are there to meter.

More `bake` options: `--mono` halves the memory, `--bitrate <kbps>` (32 to 320, default 96), `--style <id>`,
`--out <dir>` for another folder (copy the `.song` files there as well), and `--force`.

## What it costs

Measured on one cloud machine, so compare only the columns; phones were not measured.

| | `GameAudio`, baked | Basic Web Audio written by hand |
| --- | ---: | ---: |
| CPU, music and ten sounds a second | 0.7% of a core | 0.7% |
| The same with reverb on the sounds | 0.9% | 4.4% |

`GameAudio` is a 9 KB download. A song is about 0.7 MB a minute for each layer to download. Memory is the
cost to watch: about 21 MB a minute for each layer once decoded, whatever the file size, which is why
`load()` frees the songs it isn't given. The 20 starter sounds take about 7 MB with their reverb.

Live playback is far heavier, 14 to 26% of a core for a rich song, and it downloads the synth (113 KB).
That is fine on your own machine and the reason to bake before you ship.
