# Baked audio files

`npx toneweft bake` turns a game's songs into audio files before the game ships. The game then plays
finished audio: no synth work on the player's device, and no wait while it renders.

Work in text, ship files:

1. **While making the game**, play the `.song` text live with `Engine` or `GameAudio`. An edit is heard
   straight away.
2. **Before shipping**, bake the songs and play the files with `loadBakedCue()` and `BakedPlayer`.

## Bake

```bash
npx toneweft bake music --out public/music
```

`music` is a folder of `.song` files or one song. Every song needs a `loop:` header, which marks the
bars the game repeats ([song-format.md](song-format.md#loop)). For each song it writes:

| File | What it is |
| --- | --- |
| `<song>.json` | The manifest: layers, and the length of each part. |
| `<song>.<part>.<layer>.mp3` | One file for each part (`intro`, `loop`, `ending`) and layer, with its reverb tail. |

| Option | What it does |
| --- | --- |
| `--out <dir>` | Where the files go; default `baked`. |
| `--bitrate <kbps>` | MP3 bitrate, 32 to 320; default 96. |
| `--mono` | Half the memory in the game. |
| `--format wav` | No compression and no `ffmpeg`, at about ten times the size. |
| `--style <id>` | Bakes in this style instead of the song's own. |
| `--force` | Bakes songs that haven't changed too. |
| `--check` | Bakes nothing; exits 1 if a song was never baked or has changed since. Run it in the game's tests, so an edited song can't ship with old audio. |

It needs `vite`, a Chromium-family browser and, for MP3, `ffmpeg`. A song takes from a few seconds to
half a minute. Songs that haven't changed are skipped, and each is saved as soon as it is done, so a
stopped run carries on where it was. A new Toneweft version bakes everything again, because the sound
may differ. Commit the files, or bake in the game's build.

A cue too loud for a 16-bit file is lowered as a whole, and the command says by how much. Levels
between songs are not matched: use `gainDb` or a gain node.

## Play

```ts
import { BakedPlayer, loadBakedCue } from 'toneweft';

const music = new BakedPlayer(ctx, { destination: musicBus });
const boss = await loadBakedCue(ctx, 'music/boss.json');
music.play(boss, { crossfade: 1 });
music.setLayerVolume('boss', 1, 1.5);    // layers still fade
```

`loadBakedCue(ctx, url, { fetch? })` reads the manifest, then every audio file beside it, and rejects
with the address of anything missing or broken. The files must be served as they are, so put them in
the folder your bundler copies (`public/` in Vite) rather than importing them. `fetch` replaces the
download, for a game that packs its files. The cue plays exactly like one from `bakeCue()`.

`GameAudio` does not play baked files yet. It plays songs live.

## What it costs

The boss song of the trial library (51 s, two layers), measured on one cloud machine:

| | Live | `bakeCue()` in the browser, `game` | `bakeCue()`, `full` | Baked files |
| --- | ---: | ---: | ---: | ---: |
| CPU while playing | 14% of a core, 26% with every layer | 0.1% | 0.1% | 0.1% |
| Ready after | at once | 8 s | 21 s | 0.1 s, plus the download |
| Download | 2 KB | 2 KB | 2 KB | 1.3 MB |
| Memory | small | 9 MB | 38 MB | 38 MB |
| Sound | full | weak above 9 kHz | full | within 0.6 dB of full |

Phones were not measured. Memory is the cost to watch: decoded audio takes about 21 MB a minute for
each stereo layer, whatever the size of the file, so load the songs a scene needs and drop the others.

Sound effects need no files: a `.sfx` bank is a few kilobytes and `Sfx.bake()` renders it in well under
a second.
