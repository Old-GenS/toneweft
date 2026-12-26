# Toneweft at a glance

One page on how Toneweft turns a text score into sound: the path a song takes, the ways to play it,
where each instrument's sound comes from, and where the detail lives. Everything is synthesized in
the browser with Web Audio; no samples ship.

## The path of a song

```mermaid
flowchart LR
  A[".song text"] --> B["parseSong()"]
  B --> C["Timeline<br/>(notes in seconds)"]
  C --> D["Engine"]
  S["Style<br/>(9 of them)"] --> D
  D --> V["Voices<br/>(one per note)"]
  V --> M["Mixer<br/>per-track volume and pan"]
  M --> F["Style effects<br/>reverb, delay, crush,<br/>low-pass, crackle, air"]
  F --> X["Master chain<br/>compressor, limiter,<br/>soft clip"]
  X --> O(("speakers<br/>or a buffer"))
```

1. **Song text.** A plain-text score: a header (title, tempo, key, style) and tracks of bars. Each
   track has a role (`lead`, `lead2`, `counter`, `pad`, `chords`, `bass`, `arp`, `drums`), not an
   instrument. Format: [song-format.md](song-format.md).
2. **Parse and time.** `parseSong()` checks the text and builds a `Song`; the timeline turns bars and
   ticks into seconds, with tempo changes, swing, loops and volume curves.
3. **Style.** The style maps each role to an instrument and sets the room: the same song plays as
   Synthwave, Chiptune, Orchestral, Techno, Lo-fi, Cinematic, Alt rock, Ambient or Studio. A track can
   also name an instrument with `inst=`.
4. **Voices.** The engine books each note a little ahead (0.5 s) and makes a voice for it from the
   instrument's patch.
5. **Mix and master.** Tracks are mixed, sent through the style's effects, then a compressor, a
   limiter and a soft clip.

## Five ways to play

```mermaid
flowchart TB
  song[".song"] --> live["Live: Engine.play()"]
  song --> off["Offline: renderSong()"]
  song --> bake["Game mode: bakeCue()"]
  sfx[".sfx"] --> sfxp["Sfx.play(name)"]
  live --> speak(("speakers"))
  off --> buf["AudioBuffer → WAV"]
  song --> files["Baked files: npx toneweft bake<br/>MP3s made before shipping"]
  files -->|"loadBakedCue()"| bp
  bake --> bp["BakedPlayer:<br/>intro, loop, ending<br/>from buffers"]
  bp --> speak
  sfxp --> speak
```

| Mode | What it is | Use it for |
| --- | --- | --- |
| **Live** (`Engine`) | Plays the song as it goes; style, volume, loops and layers change on the fly | music apps, the radio, Tabweft, game music that changes |
| **Offline** (`renderSong`) | Renders the whole song to an `AudioBuffer` as fast as the CPU allows | WAV export, `npx toneweft render` (MP3 or WAV), checks, tests |
| **Baked files** (`npx toneweft bake`, `loadBakedCue`) | Turns cues into audio files before the game ships; layers still fade | finished games: about 0.1% of a CPU core, no wait but the download ([baked-files.md](baked-files.md)) |
| **Game mode** (`bakeCue`, `BakedPlayer`) | Renders a cue's intro, loop and ending on the player's device, then plays buffers | small games that want no audio files |
| **Sound effects** (`Sfx`) | One-shot sounds from a `.sfx` bank of short synthesized layers | hits, pickups, UI sounds ([sfx-format.md](sfx-format.md)) |

## Where the sounds come from

About 80 bank instruments, built from a handful of sound sources. A patch can combine several (an
oscillator with breath noise, or a plucked string through drive).

```mermaid
flowchart LR
  subgraph Synth["Synth voices (most of the bank)"]
    O1["Oscillators<br/>saw, square, triangle, sine, pulse"]
    O2["FM<br/>one oscillator bending another"]
    O3["Formants<br/>band-pass vowels for choirs"]
    O4["Plucked string<br/>Karplus-Strong"]
    O5["Breath<br/>band-passed noise"]
  end
  subgraph Meas["Measured instruments"]
    W["AudioWorklet voice bank<br/>one node per track,<br/>partials from recordings"]
  end
  K["Drum kits<br/>synthesized kick, snare,<br/>hats, toms, clap"]
  Synth --> P["Patch: envelope, filter,<br/>drive, chorus, vibrato"]
  Meas --> P
  P --> T["Track"]
  K --> T
```

| Source | How it sounds | Examples |
| --- | --- | --- |
| **Oscillators + filter** | classic synth leads, pads and basses | `saw-lead`, `warm-pad`, `synth-bass` |
| **FM** | bells, electric pianos, brass, slap bass | `fm-brass`, `dx-bass`, `fm-pluck` |
| **Formants** | wordless choirs and vowels, reeds | `choir-aah`, `vox-lead`, `oboe` |
| **Plucked string** (Karplus-Strong) | a string through a pickup | `plugged-acoustic` |
| **Breath noise** | flute air, breathy pads | `woodwind`, `concert-flute` |
| **Measured** (AudioWorklet) | piano, guitars, basses, mallets, harp, bells, celesta | `grand-piano`, `clean-guitar`, `pick-bass`, `marimba` |
| **Drum kits** | synthesized kits per style | `rock-kit`, `909-kit`, `808-kit`, `chip-kit` |

### Measured instruments

```mermaid
flowchart LR
  R["Free recordings<br/>(dev only, never shipped)"] --> A["npm run measure -- analyze"]
  A --> MM["Model table<br/>per note and dynamic:<br/>each partial's pitch,<br/>level, two-stage decay"]
  MM --> WK["toneweft-measured-bank<br/>AudioWorklet node"]
  WK --> N["A note, built live<br/>on the audio thread"]
```

The instruments that should sound like real ones are **measured**: a tool turns free recordings into
tables of numbers, and each note is rebuilt live from those numbers by a per-track AudioWorklet
voice bank (one node per measured track; driven patches still use one node per note). The
worklet needs a secure page (HTTPS or localhost); elsewhere it falls back to one oscillator per
partial, which sounds the same and costs far more CPU. The voice bank removes per-note node
overhead, not arithmetic: a measured note is still the heavy path, up to 24 partials per note (36
when 3 unison strings share the strongest 6), against 1–5 native oscillators for a synth patch.
Every patch now carries `source: 'measured' | 'synth' | 'drums'`; `isMeasured(patch)` and
`patchLoad(patch, midi, velocity)` expose that cost, and the `source` column in
[patch-levels.md](patch-levels.md) lists which bank patches are measured. Details:
[measured-instruments.md](measured-instruments.md).

### Keeping it light

- **Oscillator budget:** every synth note counts against a shared budget of 200 sounding sources.
  Past it, the quietest older notes fade out, so a dense or pedalled piece stays within what a phone
  renders.
- **Measured load:** `patchLoad(patch, midi, velocity)` returns the oscillators/partials one note
  books, and `npx toneweft report <song>` prints a song's mean and peak concurrent load, its
  measured-track count and per-track load; `--budget N` flags the song and exits 1 when peak load
  exceeds N.
- **Booking ahead:** notes are booked 0.5 s ahead and playback starts 0.3 s after `play()`, so a busy
  page does not make notes late. The booking tick runs on an AudioWorklet clock when available, so
  a minimized Chromium window (whose timers are clamped to about 1 s) keeps booking on time.
- **Loudness table:** `PATCH_LOUDNESS` says how loud each instrument plays, so a song's track
  volumes can be set from numbers ([patch-levels.md](patch-levels.md)).

## How it is checked

| Check | Guards |
| --- | --- |
| `npm test` | parser, timing, styles, measuring tools, every measured model (no stray partials) |
| `npm run check:late` / `check:stall` | notes booked ahead, even when the page stalls |
| `npm run check:clicks` | every measured instrument starts and ends its notes without clicks |
| `npm run check:cut` | pausing or switching style fades notes out without a click |
| `npm run check:measured-cpu` | the AudioWorklet matches the oscillator path and is at least 3 times faster |
| `npm run bench:playback` | offline CPU work per audio second over fixture songs, compared against the `synth-5` control |
| `npm run bench:realtime` / `bench:target` | live playback load: browser CPU, jank, audio-clock drift, render capacity/underruns (see [benchmarking.md](benchmarking.md)) |
| `npm run check:game-api` / `check:bake` / `check:sfx` | the game API, baked cues and sound effects |
| `npm run balance -- <song>` | no part buried under or louder than the lead |
| `npm run song-levels -- <dir>` | every song plays at the same loudness, through a measured `setTrim()` table |

## Where the detail lives

- [README](../README.md): install, the library API, the command line
- [song-format.md](song-format.md): writing songs
- [sfx-format.md](sfx-format.md): writing sound effects
- [measured-instruments.md](measured-instruments.md): measured instruments, the AudioWorklet, the
  measuring tools
- [benchmarking.md](benchmarking.md): offline work, live render and target-machine playback benchmarks
- [patch-levels.md](patch-levels.md): how loud each instrument plays
- [song-levels.md](song-levels.md): matching loudness between songs
- [baked-files.md](baked-files.md): shipping a game's music as audio files
- [workflow.md](workflow.md): writing and checking a song
- [plan.md](plan.md): history and decisions
