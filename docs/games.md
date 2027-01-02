# Music and sound effects for a game

One class plays all of a game's audio. You give it a folder of songs and a file of sounds, both plain
text, and call `playMusic()` and `sfx()`.

## 1. Put the files where your page can fetch them

```text
public/
  music/candles-for-no-one.song
  music/what-the-bell-woke.song
  sounds.sfx
```

`public/` is the folder your bundler copies as it is (Vite, Next, Astro); without a bundler, any folder
beside your page. Install with `npm install toneweft`, then copy the ready songs and sounds to start from:

```bash
mkdir -p public/music
cp node_modules/toneweft/library/pieces/*.song public/music/
cp node_modules/toneweft/starter.sfx public/sounds.sfx
```

| Song | For | `setIntensity(true)` adds |
| --- | --- | --- |
| `candles-for-no-one` | a menu | |
| `the-ninth-bell` | exploring | a fight |
| `what-the-bell-woke` | a boss | phase two |
| `long-grass` | calm exploring, outdoors | |
| `penny-market` | a shop or a town | |
| `neon-pursuit` | a battle or a chase | phase two |

The first three are one gothic set; the others are a walk in five, a clockwork shop and a synth chase in seven. They are yours to
change, rename or delete, and players download only the songs your game plays. The 23 sounds are `click`,
`hover`, `confirm`, `back`, `error`, `hit`, `crit`, `block`, `heal`, `powerup`, `ult`, `coin`, `pickup`,
`jump`, `land`, `explode`, `laser`, `boss`, `victory`, `defeat`,
`message`, `alarm` and `drop`. How to write your own:
[sfx-format.md](sfx-format.md), which also lists 12 sci-fi sounds, and [song-format.md](song-format.md) for songs.

## 2. Play them

```ts
import { GameAudio } from 'toneweft/game';

const audio = new GameAudio({ music: 'music/', sfx: 'sounds.sfx' });

audio.playMusic('candles-for-no-one');              // the file's name; starts after init()
for (const type of ['pointerdown', 'keydown']) {    // browsers allow sound only after a click or key
  addEventListener(type, () => audio.init(), { once: true });
}

audio.playMusic('the-ninth-bell');                  // change song
audio.setIntensity(true);                           // fade in its boss layer; false fades it out
audio.sfx('hit');
audio.sfx('coin', { pitch: 2 ** (streak / 12), volume: 0.6 });   // a semitone higher for each coin in a row
audio.sfx('victory', { duck: true });               // the music drops while it plays
```

Addresses are relative to the page. `playMusic()` starts with the boss layer out, and calling it for the song
that already plays never restarts it. `init()` is safe to call again, and a sound may follow it on the next
line. `pitch` multiplies the frequency: 2 is an octave up. Sounds that can come fast need a `limit` line,
and a busy game sorts its sounds into [types](sfx-format.md), so attacks share a cap and danger is heard over the rest.

A song loops the bars its `loop:` header names, or all of them. Tracks with `layer=boss` stay silent until
`setIntensity(true)`:

```text
title: Fight
composer: Me
year: 2026
source: original
category: originals
style: cinematic
key: D minor
tempo: 120
time: 4/4
loop: 1-2

track strings role=pad
| [D3 F3 A3]/1 | [Bb2 D3 F3]/1 |

track drums role=drums layer=boss
| k/4 s/4 k/4 s/4 | k/4 s/4 k/4 s/4 |
```

Run `npx toneweft check public/music` after writing one: it reports mistakes by line.

A mistake never stops the game: that song or sound stays silent and the console says why, such as `no sound
called 'explod' in sounds.sfx. Did you mean 'explode'?`

## 3. Before you ship, bake the songs and sounds

```bash
npx toneweft bake public/music
npx toneweft bake public/sounds.sfx
```

Nothing changes in your code. While you work, a song is played live by the synth, so an edit is heard on
the next reload. `bake` saves each song as audio files beside it, and `GameAudio` plays those as long as
the song hasn't changed since. A shipped game then never downloads or runs the synth: its
file is in your build (`live-song-….js`), but no player fetches it. In a build, `audio.playing.source` is `'files'`.
`bake` also brings every song to one volume, just under the sound effects (`--loudness <lufs>` changes it).

The sounds work the same way: made from their text while you work, which takes a few seconds as the page loads, and
played from one audio file, `sounds.sfx.mp3`, once baked. If the game sets `reverbSeconds`, bake with the same number,
as in `--reverb 1.6`; otherwise the game makes the sounds itself and the console says why.

Ship the `.song` and `.sfx` files too; they are small. Run the same commands with `--check` in your tests or build: it
fails when a file was edited and not baked again. `bake` needs `vite` and Chrome, Edge or Chromium, and
`ffmpeg` for MP3 (`--format wav` works without it, at ten times the size).

## Everything else

| Call | What it does |
| --- | --- |
| `load('forest', 'boss')` | Gets the next scene's songs ready, so they start at once, and frees the others, but never the one playing. Works before `init()`. Without it a song is fetched when first played, and the last one plays on until then. |
| `playMusic(song, intense?, { crossfade })` | `intense` starts with the boss layer in. `crossfade` is in seconds. |
| `stopMusic()` | The next `playMusic()` starts from the top. |
| `setMusicLevel(0.5)`, `setSfxLevel(1)` | Volume sliders, from 0 to 1. |
| `duckMusic(3)` | Turns the music down for 3 seconds, under a voice line. It comes back over 0.6 s, as after `duck`. |
| `suspend()`, `resume()` | Freeze and carry on everything, for a paused game. `sfx()` does nothing in between; for sounds in a pause menu use `setMusicLevel(0)` instead. Nothing happens by itself on a hidden page: call these on `visibilitychange`. |
| `dispose()` | Stops everything and removes the mixer. |

| Option | Default | What it is |
| --- | --- | --- |
| `music`, `sfx` | | The songs' folder and the sounds' file. Leave out the one you don't use. |
| `gainDb` | `{}` | Makes a baked song louder or quieter than the rest on purpose, such as `{ boss: 2 }`. |
| `crossfadeSeconds` | 0 | Fade between songs, for every change. |
| `layer`, `fadeSeconds` | `'boss'`, 1.5 | The layer `setIntensity()` fades, and how long it takes. |
| `duckDb` | -9 | How far ducking turns the music down. |
| `musicGain`, `sfxGain` | 0.36, 0.55 | The balance between music and effects. |
| `outputGain` | 8 | How loud the whole game is, music and effects together. |
| `reverbSeconds` | 2.8 | The hall that sounds with `verb` ring in; 0 for none. Bake the sounds with the same `--reverb`. |
| `createContext` | | Returns your own `AudioContext`, if the game has one. |

For tests: `playing` is `{ theme, source }`, with `source` `'live'` or `'files'`; `theme`, `intensity`,
`musicWanted`, `state`, `ready` and `counts` (plays of each sound) read the rest, and `ctx`, `musicBus` and
`sfxBus` are there to meter.

While you work, a song plays live: 14 to 26% of a core on your machine, at the volume of its last bake. What ships is a file, at
under 1%. The limits below are for what ships, and never touch what you hear while you write.

`bake` has two modes, and each limit belongs to one of them:

| | `--quality game`, the default | `--quality full` |
| --- | --- | --- |
| For | a light game on any phone | the best sound, whatever it costs |
| MP3, `--bitrate` | 96 kbps | 256 kbps |
| Memory a song may take, `--max-mb` | 50 MB | no limit |
| Sounds at once in the render, `--max-sources` | 200 | no limit |

Change any one with its own option, and give `--check` the same ones.

More `bake` options: `--mono` halves the memory, `--max-mb <n>` changes the 50 MB limit for a song,
`--bitrate <kbps>` (32 to 320, default 96), `--style <id>`, `--out <dir>` for another folder (copy the `.song`
files there as well), and `--force`.

## What it costs

Measured on one cloud machine, so compare only the columns; phones were not measured.

| | `GameAudio`, baked | Basic Web Audio written by hand |
| --- | ---: | ---: |
| CPU, music and ten sounds a second | 0.7% of a core | 0.7% |
| The same with reverb on the sounds | 0.9% | 4.4% |

`GameAudio` is a 7 KB download. Forty baked sounds are about 0.4 MB. A song is about 0.7 MB a minute for each layer to download. Memory is the
cost to watch: about 21 MB a minute for each layer once decoded, whatever the file size, which is why
`load()` frees the songs it isn't given. `bake` refuses a song over 50 MB: a
minute's loop with a boss layer fits, a 2-minute one needs `--mono`, which halves it. The 20 starter sounds take about 7 MB with their reverb.

Live playback is far heavier, 14 to 26% of a core for a rich song, and it downloads the synth (113 KB).
That is fine on your own machine and the reason to bake before you ship.
