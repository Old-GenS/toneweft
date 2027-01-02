# Toneweft: design, research and delivery plan

Status: game API, game mode, sound effects, audition page, npm package, CLI and agent skill done; used by Drumline Radio, Tabweft, Emberfall and Emberswarm; custom styles next
Last updated: 2026-12-23

## 1. What Toneweft is

Toneweft is a small browser-first music engine for music apps, games and sound effects. A song is a
plain-text score; the engine parses it, builds a timeline, and plays it through a Web Audio synth
using an instrument bank and a style. The same core can render a song offline to an `AudioBuffer`.

It was extracted from [Drumline Radio](https://github.com/Old-GenS/drumline-radio), but it is not the
radio app. Toneweft is the runtime engine that the radio, Tabweft, games and tools consume.

## 2. Decision summary

- **Product:** runtime library first, not an authoring/render tool.
- **Target:** browser music apps, games and other browser apps using Web Audio.
- **Repo:** new standalone repo, not a fork of the full radio app.
- **First consumer:** Emberfall (`Old-GenS/Emberfall`), a browser RPG / auto-battler.
- **Integration approach:** replace Emberfall's hand-written music sequencer with Toneweft, while
  keeping Emberfall's SFX and audio mixer.
- **Repository URL:** https://github.com/Old-GenS/toneweft
- **Local path:** `/home/sz/code/toneweft`
- **Name:** Toneweft. “Tone” for audio, “weft” for weaving layers, patterns and loops. It is not
  drum-specific and not tied to the radio app.

## 3. Background and options considered

### 3.1 Fork the whole app vs a new repo

A fork of the whole radio app was rejected as the primary approach. It would carry the radio UI,
song library, PWA, playlist, jukebox and authoring tools into a product that does not need them.
The chosen approach is a new repo populated with only the reusable core.

The core paths are deliberately kept as `src/music` and `src/audio` so engine fixes can still be
compared or cherry-picked from Drumline Radio if useful. Drumline Radio remains untouched and keeps
working.

### 3.2 Tool vs runtime vs both

A **tool** would validate/preview songs and render WAV/OGG assets. A **runtime** would embed the
engine and play music live. Both are legitimate products.

Decision: build the **runtime** first because Emberfall already synthesizes music live, uses boss
intensity changes, and has no external audio assets. A render/authoring tool can be added later on
top of the same core.

### 3.3 Full runtime vs sound-layer-only integration

For Emberfall there were three possible levels:

1. **Voice layer only:** keep Emberfall's themes and scheduler, replace its pad/bass/pluck/lead/drum
   functions with Toneweft patches and voices.
2. **Full runtime:** replace Emberfall's music sequencer with Toneweft songs, styles, loops and
   layers.
3. **Render assets:** bake tracks to audio files and play them as assets.

The current plan is **option 2**: the full runtime, because it gives Emberfall the modular song/style
system and makes Toneweft a real game engine. Option 1 remains a useful fallback or first
integration step if the full replacement proves too disruptive.

## 4. Naming research

“Drumline” was rejected because it sounds drum-focused and is tied to the radio app. “Cantus” was
rejected because it is already used.

The selected name is **Toneweft**.

Availability checks performed on 2026-11-28:

| Check | Result |
| --- | --- |
| npm `toneweft` | 404 — available |
| GitHub `stansz/toneweft` | 404 — available |
| GitHub repo search | 0 repositories |
| `toneweft.com` | no match in whois |
| `toneweft.io` / `.audio` | not found |
| General web search | no existing audio product |

This is a quick technical availability check, not legal trademark clearance. Check company/trademark
registries before a commercial launch.

Rejected names and why:

| Name | Reason |
| --- | --- |
| Cantus | already in use |
| Auraloom | existing music artist, PyPI package, GitHub project |
| Timbra | existing Android music player and timbre research tool |
| Resonata | existing macOS utility and Go score renderer |
| Melos | Melos Audio hi-fi brand |
| Soundweft | existing clarinet composition and sound-visualisation term |
| Waveweft | existing audio editor project |
| Tonevale | existing home-audio site and game ranch |
| Sonorium | existing Home Assistant ambient soundscape |
| Weftone | existing open-source DAW |
| Toneveil | usable but less modular-sounding; one existing repo |

## 5. Current extraction

### 5.1 Included

- `src/music/`: `song.ts`, `timing.ts`, `pitch.ts`, `roles.ts`, `chords.ts`
- `src/audio/`: `engine.ts`, `voices.ts`, `instruments.ts`, `patches.ts`, `styles.ts`, `curves.ts`,
  `strings.ts`, `wav.ts`
- `src/index.ts`: public exports
- a small browser demo, replaced on 2026-12-30 by the listening page in `site/`
- `examples/demo.song`: short original demo loop
- `tests/`: pure parser/audio/helper tests and a fixture song
- `docs/song-format.md`: engine-facing song format reference
- Library build config and TypeScript declaration build

### 5.2 Deliberately excluded

- `src/ui/`: radio, dial, playlist, score view, meters, PWA UI
- `src/songs/`: the radio song library
- `src/pwa/`: service worker and precache
- `src/music/library.ts`: Vite-specific glob loader
- `tools/arranger/`: radio song-generation scripts
- `tools/browser/`: radio-specific browser checks
- playlist/jukebox/share/jukebox logic
- Emberfall's own game code and SFX

### 5.3 Current state

- `npm run typecheck`: passes for the library, tools and tests.
- `npm test`: passes, including the parser, timing, audio-helper, WAV, notes and docs coverage tests.
- `npm run build`: passes; the library bundle and declarations are built from `src/index.ts`.
- Browser demo serves successfully with `npm run dev`.
- Game API browser check passes for routing, loops, loop-volume rebooking, layers and `dispose()`.
- Dev-only audition page starts with `npm run audition -- <dir>`; its browser check passes cards,
  playback, layers, notes and live reload.
- The package installs from a GitHub commit and runs its song tools through `npx toneweft`.
- Patch loudness from Drumline Radio's `1205bf8`: `npm run patch-levels` measures every bank
  instrument's playing loudness at `vol=1`, writing `docs/patch-levels.md` and the generated
  `src/audio/patch-levels.ts`; `PATCH_LOUDNESS` and `volumeForLoudness()` are library exports.
- Bend targets can carry cents (`G4+50c`), `^^` glides across the target's written length, and a
  chord can bend to a chord of the same written size.
- A ring mark (`C4/8=/2`) lets a note sound past its written end without changing its bar time.

### 5.4 Packaging and CLI

The package is published to npm (0.1.0 on 2026-12-05, 0.1.1 on 2026-12-06, 0.2.0 on 2026-12-09 with the modelled piano, 0.3.0 on 2026-12-09 with the measured instruments, 0.4.0 on 2026-12-10 with measured pizzicato and string bass and the piano-to-measured rename, 0.5.0 on 2026-12-11 with measured instruments played live by oscillators, a celesta and comparison patches, 0.6.0 on 2026-12-11 with the measured guitars, electric bass, electric piano and music box as the defaults, 0.6.1 on 2026-12-11 with brighter guitars and pick bass, 0.6.2 on 2026-12-11 with every measured model re-measured after the stray-partial fix, plain guitars and the click fix, 0.6.3 on 2026-12-12 with the oscillator budget, 0.6.4 on 2026-12-12 with measured notes through an AudioWorklet, 0.6.5 on 2026-12-12 with background booking and the overview docs, 0.6.6 on 2026-12-13 with background booking removed and check:clicks --all, 0.6.7 on 2026-12-13 with Studio's counter on the concert flute, 0.6.8 on 2026-12-13 with click-free note cuts, 0.6.9 on 2026-12-13 with a gentle master and Engine.setTrim (music ~8–10 dB quieter than 0.6.8 with the default master chain; Sfx bypasses the master), 0.6.10 on 2026-12-15 with the STARTER_SFX starter bank and the parked measured noise layer, 0.6.11 on 2026-12-15 with the game-mode getting-started section, review fixes (instant baked trim, opt-in noise measurement, noise-playback and blend fixes), CI and starter-bank doc/packaging fixes, 0.6.12 on 2026-12-15 restoring the 0.6.10 NOISE_BANDS_HZ/NoiseLayer exports that 0.6.11 briefly removed, fixing the game-mode master-chain example and adding a baked-trim browser check, 0.7.0 on 2026-12-15 removing the parked measured noise layer, 0.7.1 on 2026-12-16 with the 808 kit, a cowbell (`cb`), the 909 snare's separate tone and noise decays, TR-808 metallic hats and cymbals on every kit (existing kits' hats, crashes and rides sound different) and pulse waves to 256 harmonics, 0.7.2 on 2026-12-16 with `toneweft song-levels` (per-song loudness-trim tables for any host, `--merge` for per-style CI jobs, an example workflow) and a longer browser start wait, 0.8.0 with the playback benchmarks, measured-cost reporting and the per-track measured voice bank, 0.8.1 to 0.8.3 with voice-bank fixes and worklet dispose, 0.9.0 on 2026-12-23 with `toneweft render`, `audition --https` and the worklet fallback warning, 0.9.1 on 2026-12-23 with the K-weighting fix in `song-levels` and `balance`, 0.9.2 on 2026-12-23 with the patch levels measured again and the radio's song report rules, then 0.10.0, and 0.11.0 with `toneweft/game`, `toneweft bake` and three starter songs):

```bash
npm install --save-exact toneweft
```

An unreleased commit can still be installed with `npm install github:Old-GenS/toneweft#<commit>`. A
Git install runs the `prepare` script, which builds `dist/toneweft.js`, the declarations and
`dist/cli.js`; the committed source has no built output. Vite stays an optional peer dependency:
the library never imports it, and only the browser commands (`check <song>`, `render`, `sfx`, `song-levels`, `audition`) need it.

`bin/toneweft.mjs` is plain ESM and exposes the tools against the consumer's files:

```bash
npx toneweft check <song> [--style <id|all>] [--detail]
npx toneweft check <dir> [--detail]
npx toneweft render <song> [--out <file.mp3|file.wav>] [--style <id>] [--target <lufs>]
npx toneweft sfx <file.sfx>
npx toneweft audition <dir> [--host] [--https]
npx toneweft song-levels <dir> [--table <file>] [--write]
```

`song-levels` (added 2026-12-16, ported from Drumline Radio's own tool) measures the per-song,
per-style `setTrim()` table that apps use to match loudness, so Drumline Radio, Tabweft, Emberfall
and Emberswarm share one measuring command instead of copies. The decision: the command lives here;
each app keeps its own table and its own small CI workflow, started from the example in
`docs/song-levels.yml` (manual only, one job per style, merged, pushed to a branch). It writes to a
file the host names (JSON, or a TS module with `SONG_TRIMS` and `trimFor()`) and assumes no app
layout. Trims are measured through the default master chain; a host that replaces the master
(`masterChain: false`) gets close but not exact numbers.

The tool modules that ship (`tools/audition/`, `tools/browser/`, `tools/check/analyze.ts` and
`tools/analysis/report.ts`) resolve the package root from their own file location and start Vite
with `configFile: false`, so they work from `node_modules/toneweft` without loading a consumer's
Vite config. The repo-only scripts (`check:songs`, `report:song`, `balance`, `audition` and the
browser checks) keep working for development inside Toneweft.

## 6. Architecture

```text
.song text
  -> parseSong()          src/music/song.ts
  -> buildTimeline()      src/music/timing.ts
  -> Engine.load/play()   src/audio/engine.ts
  -> patch resolution     src/audio/styles.ts + instruments.ts
  -> voices               src/audio/voices.ts
  -> track channels/mix   src/audio/engine.ts
  -> AudioContext destination
```

Offline:

```text
Song -> renderSong(song, style) -> OfflineAudioContext -> AudioBuffer
     -> encodeWav(channels, sampleRate) -> WAV bytes
```

Key properties:

- `src/music` is pure TypeScript. No DOM, no audio.
- `Engine` takes a `BaseAudioContext`, so it works with `AudioContext` and `OfflineAudioContext`.
- `renderSong()` is browser-only because it needs `OfflineAudioContext`.
- Voices are synthesized from patch data; there are no samples or runtime audio assets.
- Styles map roles to bank instruments and set shared effects.
- The engine routes its master chain to an injected destination node (default `ctx.destination`).
- The engine's scheduler tick comes from an AudioWorklet clock on the audio thread (about 25 ms
  cadence) when the worklet module is loaded, so hidden-page timer throttling cannot stall booking,
  and falls back to a 25 ms interval otherwise; lookahead is 0.5 s and notes more than 0.3 s late
  are skipped.
- Offline rendering uses 44.1 kHz and a 3 s tail after the song.

### Current limitations to fix in Toneweft

- No custom style registration; styles are a fixed union.
- No optional radio metadata headers.
- No headroom or layer-balance game checks yet.
- `renderSong()` needs `OfflineAudioContext`, so it is browser-only.
- Sound effects are one-shots only: no sample playback or spatial pan.
- `src/index.ts` exports the current core and the game API types; there is no separate facade.

## 7. Target game: Emberfall

Emberfall is a browser RPG / auto-battler at https://github.com/Old-GenS/Emberfall.

Current audio lives in `src/audio.ts` and has:

- a single `AudioContext`
- `master`, `musicBus` and `sfxBus`
- a shared convolution reverb with separate music/SFX sends
- music and SFX volume/mute via saved settings
- 7 themes: menu, map, ashen, whisper, frost, sanctum, throne
- per-theme BPM, root, scale, chords, motif, arp style, pad/lead wave, kick flag
- a 16th-note step sequencer with pad, bass, arp, lead, kick, snare and hat
- a boolean boss `intensity` that adds drums and variation
- synthesized SFX (hit, crit, heal, shield, ult, boss, victory, defeat, click, etc.)
- no external audio files and no runtime dependencies

### Themes to preserve as song identity

| Theme | BPM | Root | Character |
| --- | --- | --- | --- |
| menu | 72 | 50 | sparse, sine/triangle, no kick |
| map | 78 | 52 | major pentatonic, rising arp |
| ashen | 96 | 38 | minor, saw pad, kick |
| whisper | 84 | 45 | Dorian, wave arp |
| frost | 90 | 40 | minor, rising motif |
| sanctum | 76 | 37 | harmonic minor, kick |
| throne | 118 | 36 | Phrygian, square lead, kick |

These are creative seeds, not a requirement to copy the old patterns exactly. The redesign should
keep each realm recognisable while giving the music more authored shape.

### What changes in Emberfall

- Replace the hand-written music sequencer with Toneweft songs.
- Keep Emberfall's SFX and its SFX bus/reverb behavior.
- Keep Emberfall's volume/mute controls and `localStorage` save integration.
- Keep the game's master compressor/limiter; Toneweft should be able to bypass its own final master
  chain when connected to the game bus.
- Preserve boss intensity via Toneweft layers, not a second hand-written scheduler.
- Preserve the browser autoplay flow: audio starts after the first user gesture.

## 8. Proposed Toneweft game API

The exact names can change, but the shape should stay small.

```ts
const engine = new MusicEngine(ctx, {
  destination: musicBus,
  styles,                 // optional custom styles
  masterChain: false,     // use the host app's master chain
});

engine.load(songText);
engine.setLoop({ fromBar: 9, toBar: 24 });
engine.setLayerVolume('boss', 0);
engine.play();
engine.pause();
engine.stop();
engine.seek(seconds);
engine.setStyle('shattered-vale');
engine.setVolume(0.8);
engine.dispose();

engine.onEnded = () => {};
```

Offline API:

```ts
const buffer = await renderSong(song, style);
const wav = encodeWav([buffer.getChannelData(0), buffer.getChannelData(1)], buffer.sampleRate);
```

### Design rules for the API

- `Engine`/`MusicEngine` must accept an existing `BaseAudioContext`.
- The host owns the `AudioContext` and its resume/user-gesture flow.
- The host passes an output `AudioNode`; the engine must not hardwire `ctx.destination`.
- `dispose()` stops timers, voices, beds and disconnects owned nodes.
- `renderSong()` must keep working with `OfflineAudioContext`.
- The engine must not create an `AudioContext` at import time.
- The library must stay browser-only and DOM-free in `src/music` and `src/audio`.

## 9. Game-music features to add

### 9.1 Output routing and master chain

Add an optional destination and a way to skip the final compressor/limiter/clip stage:

```ts
new MusicEngine(ctx, { destination: musicBus, masterChain: false });
```

Style effects (reverb, delay, crush, lowpass) are part of the sound and should remain available.
The host decides whether to add its own limiting/compression after the engine.

### 9.2 Disposal

`dispose()` must:

- stop the scheduler timer
- stop and clear booked/sounding voices
- stop vinyl/air beds
- disconnect track channels
- disconnect owned mix nodes
- leave the host's `AudioContext` open

### 9.3 Loop points

Start with bar-based API:

```ts
engine.setLoop({ fromBar: 9, toBar: 24 });
```

Song metadata (done): `load()` applies it, and `npx toneweft check` measures the cue.

```text
loop: 9-24
```

Loop scheduling must not stop reverb tails or held voices at the seam. The next pass should be
booked ahead of the loop point, with a clean bar boundary.


### 9.4 Layers / intensity

Add an optional track layer:

```text
track pad   role=pad    layer=base
track bass  role=bass   layer=base
track brass role=lead2  layer=boss
```

API:

```ts
engine.setLayerVolume('boss', 0);       // normal
engine.setLayerVolume('boss', 1, 2);    // fade in over 2 seconds
```

This is the main feature that lets Emberfall keep its “same theme, boss intensity” behavior without
writing two separate songs for every realm.

### 9.5 Custom styles

The engine should let a host add styles without editing the core:

```ts
const styles = {
  ...DEFAULT_STYLES,
  'shattered-vale': myStyleDef,
};
```

For v1, adding a `dark-fantasy` style directly to Toneweft is acceptable. External style registration
is the better long-term design.

### 9.6 Later

- section markers and `jumpTo`
- crossfade between songs
- stems/mute/solo
- a small SFX API (done, section 17)
- render/authoring tool built on the same core

## 10. Emberfall integration plan

### Phase 0 — extraction (done)

- New repo and core extraction.
- Build, tests, demo.
- No radio code.

### Phase 1 — Toneweft game API (done)

- `Engine(ctx, { destination, masterChain })`
- `dispose()`
- output routing
- browser check for lifecycle and routing

### Phase 2 — loops, layers, styles (loops and layers done; custom styles next)

- bar loop API and tests
- layer volume/fade API and tests
- custom style registration or a built-in dark-fantasy style (next)
- browser demo showing a loop + layer fade

### Phase 3 — Emberfall adapter (done)

Keep Emberfall's current public audio facade:

```ts
audio.init()
audio.ready
audio.playMusic(theme, intensity)
audio.stopMusic()
audio.setMusicLevel(v)
audio.setSfxLevel(v)
audio.sfx(name)
```

Internally:

- create the `AudioContext` and buses as now
- create one `Engine(ctx, { destination: musicBus, masterChain: false })` (through a trim gain)
- map `theme` to a Toneweft song
- map `intensity` to the `boss` layer volume
- keep SFX code untouched for the first pass
- put the new path behind `USE_TONEWEFT` while validating

Done in Emberfall (`src/audio.ts`, `src/music.ts`): the flag is `?toneweft` or `VITE_TONEWEFT=1`;
every theme plays `music/placeholder.song` until its real song lands; a trim gain matches the old
sequencer's loudness; `npm run check:music` covers playback, boss fade, theme switch, mute, stop and
the flag-off path. The flag and the old sequencer are gone now (Phase 5).

### Phase 4 — compose Emberfall songs (done)

The cue sheet is `music/CUES.md` in the Emberfall repo; `menu` and `ashen` come first.

- 7 songs: menu, map, ashen, whisper, frost, sanctum, throne
- 32–64 bar loops, using the current BPM/root/mode/motif as seeds
- base layer: pad, bass, arp, lead, light drums
- boss layer: extra drums, low brass, choir or high lead
- a dark-fantasy style using the existing bank where possible
- loop points at clean bar boundaries
- leave headroom for SFX

### Phase 5 — rollout (done)

Emberfall plays only Toneweft songs, and its sound effects are `sfx/emberfall.sfx` played by `Sfx`.
It installs Toneweft from npm. The original steps:

1. Menu/map behind the flag.
2. One realm + boss layer.
3. All realms.
4. Remove the old music sequencer; keep the SFX (later ported to `.sfx` as well).
5. Test mobile Safari/Chrome, autoplay, mute, volume, loop seam and CPU.

### Acceptance criteria

- Toneweft demo plays, loops and fades a layer.
- Emberfall builds and runs with the new engine.
- All 7 themes load and loop.
- Boss intensity fades a layer without a second scheduler.
- Music volume/mute and SFX still work.
- No console errors; no late-note bursts after a tab stall.
- Mobile CPU/memory is acceptable.
- The old music engine can be removed without touching SFX.

## 11. Testing and QA

### Toneweft

- `npm test` — parser, timing, patches, styles, strings, WAV, demo song, notes and docs coverage.
- `npm run typecheck` — strict TypeScript for the library, tools and tests.
- `npm run build` — library bundle and declarations.
- `npm run dev` — the listening page, to hear a change; Vitest has no Web Audio.
- `npm run check:songs` — parse songs, report clashes and off-chord notes.
- `npx toneweft check <song>` — one song in full, with what to fix.
- `npm run check:late` — scheduler late-note browser check.
- `npm run check:stall` — scheduler stall browser check.
- `npm run check:game-api` — routing, loop, loop-volume, layer and `dispose()` browser check.
- `npm run check:audition` — audition page browser check.
- `npm run levels -- <patch:note,...>` — patch level check.
- `npm run timbre -- <style> <patch,...>` — patch timbre check.

### Emberfall

- Existing `npm test` / balance checks must keep passing.
- Build with `npm run build`.
- Browser smoke test: audio starts, loops, style/layer changes, SFX work, no errors.
- Manual mobile Safari/Chrome check.
- Compare music level against SFX; keep music under effects.

## 12. Risks and open questions

- **Authored vs generative:** Toneweft songs are fixed. Emberfall's current music has procedural
  variation. Decide whether to accept fixed loops or add variation layers/sections.
- **CPU on mobile:** live synthesis with layers costs more than a single asset. Test early. If
  needed, fall back to pre-rendered OGG for some themes.
- **Double master chain:** Toneweft has its own compressor/limiter. Emberfall has a master chain.
  Make Toneweft's final stage optional and use the game's chain.
- **SFX scope:** Toneweft now has one-shot synthesized sound effects in a separate `.sfx` format
  and `Sfx` player (section 17). It still does not own a full game SFX system: sample playback
  and spatial audio stay in the host game. Music ducking and theme crossfades moved into
  `GameAudio` (2026-12-25), because every game with a victory sting or a voice line needs them.
- **Radio drift:** Drumline Radio remains a separate app. Cherry-pick generic engine fixes when
  useful; do not try to keep both products in lockstep.
- **Package publishing:** `toneweft` is on npm. Hosts install an exact version; a change that breaks
  the API needs a new minor version while it is below 1.0.
- **Naming:** Toneweft passed a quick availability check, not legal trademark clearance.

## 13. Next steps

1. Implement `Engine(ctx, { destination, masterChain })` — done.
2. Implement `dispose()` — done.
3. Add bar loop points — done.
4. Add layer volumes and fades — done.
5. Extend the demo to show loop + boss layer — done.
6. Add the dev-only audition page and docs coverage test — done.
7. Add custom style registration or a dark-fantasy style.
8. Add a `loop:` song header (done) and optional radio metadata headers.
9. Build game-specific checks: a loop-seam check (no gap, click or cut tail at the loop point), a
   layer-balance check (balance with the boss layer off and on), and a headroom check (music
   loudness under a target so host SFX sit on top).
10. Validate the package against a fresh Vite consumer. — done (GitHub-style `npm pack` install with `check`, `report`, `balance`, `audition` and library imports).
11. Integrate behind a flag in Emberfall — done.
12. Compose the 7 Emberfall songs — done.
13. Ship an agent skill for composing with Toneweft — done (`skills/toneweft/`).
14. Remove the old Emberfall music engine after parity — done.
15. Add the `.sfx` format, `Sfx` player, CLI check and levels tool — done (section 17).
16. Port Emberfall's current SFX to `.sfx` files and wire `Sfx` — done.
17. Game mode: baked cues and sfx with quality presets and length limits — done (`bakeCue()`,
    `BakedPlayer`, `Sfx.bake()`, `npm run check:bake`). Emberfall does not use it yet.
18. Baked audio files for shipped games — done (`toneweft bake`, `loadBakedCue()`,
    [games.md](games.md)). Decided 2026-12-26 from measurements: a rich cue costs 14 to 26%
    of a core live and 0.1% baked, but baking it on the player's device takes 8 to 21 s. So songs stay
    text while a game is made, and ship as files.
19. One way to do game audio — done (2026-12-26): `toneweft/game` exports only `GameAudio`, a 9 KB download
    that plays a song live until it is baked and from its files after, with no change in the code
    ([games.md](games.md)). It replaced `bakeCue()` on the player's device, `BakedPlayer`, `loadBakedCue()`,
    `Sfx`, `parseSfx()` and `STARTER_SFX` as public API, and a second crossfade. Endings went too: no game
    used one. Steps 17 and 18 describe what it grew from.
20. A check that shipped `GameAudio` never costs more CPU than the same job in simple hand-written Web Audio —
    done (`npm run check:game-cpu`: 0.7% of a core each, and 0.9% against 4.4% with reverb). It found that
    the reverb on the sound effects cost more than all the rest, so sounds are now rendered with it.
21. Release 0.11.0 and move EmberSwarm and Emberfall to it — done; both play baked songs and sounds through
    `GameAudio`. Tried on a copy of EmberSwarm (2026-12-26): in a
    run its audio took 1.5% of the audio thread's time instead of 37%, and its script shrank from 292 to
    159 KB. Its loops of 2 to 3 minutes would take about 100 MB of memory each in stereo, over the
    50 MB that `bake` allows, so it needs shorter loops, and mono for some.

### Music library (trial, 2026-12-26)

Goal: a developer picks ready music and sounds for a game, or an AI assistant that has read the game
suggests them. The parts stay separate, so each can change alone: the engine, single pieces, their
labels, sets (lists of pieces that fit together) and, later, the helpers that read the labels (a
"score my game" part of the agent skill, `toneweft init`). [library/README.md](../library/README.md)
holds the rules and `tests/library.test.ts` enforces them.

Steps, each only if the one before works: one piece, judged by ear; one full set with sounds; the
skill, tried on EmberSwarm with its audio hidden; then a package of its own, while the engine
ships only the songs, as starter files to copy (2026-12-27): the gothic set, and since 2026-12-30 a calm
exploring, a shop and a battle song in other styles, because agents copied the gothic mood into
everything. No scanner program: an assistant already reads code better than a keyword search.

## 14. Commands and links

```bash
cd /home/sz/code/toneweft
npm install
npm run dev
npm test
npm run typecheck
npm run build
npm run check:sfx
npm run sfx -- examples/demo.sfx
```

- Toneweft: https://github.com/Old-GenS/toneweft
- Drumline Radio: https://github.com/Old-GenS/drumline-radio
- Emberfall: https://github.com/Old-GenS/Emberfall

## 15. Song quality and audition tools

The song-quality tools were ported from Drumline Radio's `tools/`, with Toneweft paths, commands,
and a shared browser-server helper. They are not part of the library bundle; the ones the CLI uses
ship in the package.

- **CLI** (`npx toneweft <command>`): runs `check`, `report`, `balance`, `render`, `sfx`,
  `song-levels` and `audition` against the consumer's own files. `check` and `report` are Node-only;
  the rest need the optional `vite` peer dependency. Paths resolve from the caller's cwd, and `--help` lists the
  commands.
- **Audition page** (`npm run audition -- <songs dir>`): a dev-only page that lists every `.song` in
  a folder as a cue card, with playback, style, bar-loop and seam controls, layer checkboxes, live
  reload, check results, a full check on demand and per-song notes saved to `notes.md`. The page
  imports `src/` and the shared `tools/check/analyze.ts`, never ships in the library bundle, and is
  a listening/review tool rather than an editor.
- **Song check** (`npm run check:songs`): parses every song in `examples/` , fails
  on parse errors, and reports semitone clashes between pitched parts and the pad or bass under
  them. `# chords:` comment maps add an off-chord report; `# ok` comments explain deliberate notes.
  `--detail` and `--siblings` expand the report.
- **One song** (`npx toneweft check <song>`): the same notes check, then renders the song offline in headless
  Chromium through the real engine and prints the energy and the BS.1770-4 gated playing loudness of each part
  per section, and one list of what to fix with the edit to try. It replaced `report` and `balance`
  (2026-12-30): people and agents ran one of the three commands and missed what the others said.
  Decisions made then, measured on the finished songs of the radio and both games:
  - `report`'s busy, never-rests, flat-velocity (on supporting parts) and high-melody flags are gone. `report`
    flagged 73 of the 76 songs, so its flags said nothing.
  - A lead is judged wherever it has notes. `balance` skipped a lead under −45 LU as silent, so a lead turned
    down far enough gave "No flags"; none of 87 finished songs plays its lead under −43.
  - A song must be heard (2027-01-02). `check` compared parts with each other and gated silence out of its loudness,
    so a song silent for its first 11 s, or at −60 LU throughout, had "Nothing to fix", and `bake` saved it. None of the
    radio's 77 songs, the games' seven or the library's six is flagged by the new checks.
  - A layer must add 2.5 LU to the base. EmberSwarm's first Ashen boss layer added 2.3 and its fight was heard
    as unchanged; the layers accepted by ear add 3 to 6.
- **Late notes** (`npm run check:late`): starts its own server, plays, seeks, changes styles and
  reloads songs while recording the lead time of every booked source; exits nonzero if any sound
  is booked late or none was booked.
- **Stall** (`npm run check:stall`): starts its own server, blocks the main thread for 1.5 s while
  a song plays, and checks that no note more than 0.3 s late was booked afterwards.
- **Patch levels** (`npm run levels -- <bank-id:midi,...>`): starts its own server and renders a
  four-note phrase per bank patch offline, printing RMS, peak, and the low/mid/high energy split.
- **Patch loudness** (`npm run patch-levels [-- --write] [style]`): from Drumline Radio's
  `1205bf8`, starts its own server, writes temporary songs with one track per bank instrument, and
  renders them through the balance check to measure each patch's BS.1770 playing loudness at
  `vol=1`. `--write` regenerates `docs/patch-levels.md` and `src/audio/patch-levels.ts`; the
  library exports the table as `PATCH_LOUDNESS` and the `volumeForLoudness()` helper.
- **Patch timbre** (`npm run timbre -- <style> <patch,...> [midi]`): starts its own server and
  renders one note per named style patch offline, printing its harmonic count, spectral centroid,
  and first 12 harmonics.
- **Audition check** (`npm run check:audition`): starts the audition server on a temp song folder
  and drives the page in headless Chromium, checking the card list, playback, a layer checkbox,
  saving a note, and live reload after the song file changes.

`tools/browser/cdp.mjs` drives headless Chromium over the DevTools protocol with Node's built-in
WebSocket; `tools/browser/server.mjs` starts and closes the Vite server each browser check uses.
`tools/browser/k-weighting.mjs` holds the one definition of the BS.1770 filters that `balance`,
`song-levels` and `render` measure through. `tests/gated-loudness.test.mjs` and
`tests/k-weighting.test.mjs` cover the two loudness helpers.

## 16. Agent skill

`skills/toneweft/` ships in the package: `SKILL.md` (when to use Toneweft, the cue sheet → song →
check → audition → revise loop, a song cheat sheet, and rules such as never silencing a check to
pass it) plus `references/composing.md` and `references/integration.md`. It points at the installed
`docs/` rather than copying them, so it matches the installed version. A project installs it with
`cp -r node_modules/toneweft/skills/toneweft .claude/skills/`; Emberfall has it.
`tests/docs.test.ts` checks that it names every CLI command and that its example song parses.

## 17. Sound effects

Toneweft now owns one-shot synthesized sound effects as well as music. They use a separate plain-text
`.sfx` format and their own `Sfx` player, but the same building blocks as music
([one engine](#one-engine-2026-12-31)).

### One engine (2026-12-31)

What went wrong: sound effects got their own small system, without the controls music instruments have (a held level, a
filter on a tone, drive and so on). Sounds rebuilt from recordings had no controls on top either, so fitting them to
EmberSwarm meant pitching, muffling and cutting them. They rang 2 to 5 times as long as the sounds they replaced, and
several changed at once before anyone had heard them in a fight. Then checks and settings were piled on top to manage
that, instead of taking them out.

Decided: music and sound effects are one engine with shared controls, simple by default. A sound effect stays a few lines
of text, and gets a music control only when it needs one. The rules are in [AGENTS.md](../AGENTS.md), under "One way to do
each thing" and "One copy of everything".

### Baked sounds (2026-12-31)

Sounds were made on the player's device, so their parser and maker filled the 10 KB a game may download, and a control
from the music side could not be added. `toneweft bake` now saves them as audio, as it does songs. The first download
fell from 10.2 to 6.8 KB. The cost is about 0.4 MB of audio for 40 sounds, and a game must bake again after an edit.

### Format

A `.sfx` file is one `sfx <name>` block per sound. Each block holds:

- `tone <wave> <freq>[><freq>]` layers: an oscillator with a duration, volume and envelope;
- `noise <filter> <freq>[><freq>]` layers: a looping white-noise buffer through a biquad;
- `notes <wave> <note>...` layers: a one-tone-per-note expansion with `step` and `glide`;
- `vary` for per-play pitch and volume variation;
- `limit` for a per-sound voice cap and minimum gap.

Frequencies are Hz numbers or note names. `a>b` is an exponential glide. Comments are whole lines
only. The parser collects line-numbered errors for unknown keywords and options, missing required
options, duplicates, layering before a sound and empty files. The full format is
[sfx-format.md](sfx-format.md); `examples/demo.sfx` is the example bank.

### Measured sounds (2026-12-30)

The first everyday sounds were written by hand and heard as poor, the gunshots most of all. Recordings showed why: the
pistol lasted 0.13 s against 0.6 to 1.5 s for a real one, with no tail. Real sounds are now measured from public-domain
recordings into the `band` layer, as text, like the measured instruments. The guns were then heard as short of bass and body, so
bangs also get a low tone and `squash`. Since 2026-12-31 a layer can hold its level (`hold`) and a tone can be filtered
(`lowpass`), so steady tones such as a car horn no longer need a recording.

Removed on 2027-01-01, with the `band` layer and the tool that measured them: they rang too long for a busy game and could
not be changed by hand. A game that wants a real sound plays a recording itself. Emberfall had 15 such sounds, and
replaced them when it moved to 0.19.0.

### Sound types and the rest of the controls (2026-12-31)

EmberSwarm's trouble was how its sounds were used, not the sounds: each had only a limit of its own, so eleven attacks could
pile up and nothing made room for danger. Sounds now have a `type` with a shared cap and an optional duck, as in other game
audio tools. The music duck and this one are the same `Ducker`.

Tones and noises also got the controls instruments have: `drive` (the same code, now in `src/drive.ts`), `fm`, `sweep`, and
`decay` with `sustain`. FM and `wobble` share one oscillator inside `Sfx`; the synth's version also handles bends and
velocity, which sounds don't have. Left out: chorus, formants, delay sends and delayed vibrato, until a sound needs one.

In EmberSwarm (done): every sound stayed as it was, and each got a type.

| Type | Sounds | Rule |
| --- | --- | --- |
| danger | hurt, heartbeat, boss, toll, telegraph, slam, charge, fuse, chill | always plays, and ducks the rest |
| reward | levelup, chest, shrine1 to shrine6, victory, defeat | always plays |
| attack | bolt, lance, slash, shade, cleave, nova, explode, wrath, blaze, dash, ward | a few at once, shared |
| constant | hit, kill, ember, spit, shatter | one or two at once |
| menu | click, back, select | no rule |

### Player

`Sfx` is constructed with the host's `BaseAudioContext`, a destination and optionally a reverb node
and a random source. `load(bank)` replaces the bank and clears limit state. `play(name, options)`
schedules one sound, applies `vary` from one random draw each for pitch and volume, and routes each
layer dry to the destination plus, when `verb > 0`, through a send gain to the reverb. It returns
`false` for an unknown name, after `dispose()`, or when a limit drops the play. Limits are judged at
the scheduled time (`when` or `ctx.currentTime`) and drop the new play rather than stealing a
sounding one. `dispose()` stops every voice and leaves the context open.

### Tools

- `npx toneweft check <dir|song|sfx>` also parses `.sfx` files and reports their sound count.
- `npx toneweft sfx <file.sfx>` (`npm run sfx -- <file>`) renders every sound once and eight rapid
  repeats offline, printing audible length, time to the hit, peak and RMS loudness in dBFS, repeat peak and accepted
  plays. Clipping, long sounds and late strikes are flags.
- `npm run check:sfx` is the browser API check for names, output, reverb, limits, variation,
  disposal and bank replacement.
- The audition page shows one card per `.sfx` file with a button per sound and a `×8` repeat button
  that reports `played k/8`.

### Decisions

- **Separate `.sfx` format:** an SFX bank is not a song. It has no tempo, bars, tracks or style, so
  reusing the song parser would add unrelated concepts and break the song grammar.
- **Separate `Sfx` class:** effects need their own voices, limits and lifecycle, not their own kind of sound. A game routes `Sfx`
  to its SFX bus and can dispose or reload it without touching music playback.
- **Drop, do not steal:** a sound that hits `limit` is dropped. Stealing a voice would cut off an
  impact mid-envelope and add a click; dropping keeps the already-scheduled sound clean.
- **Emberfall port next:** Emberfall already has `sfxTone` and `sfxNoise` and separate music/SFX
  buses. The player's envelope matches those helpers, so the next step is to move its effect
  definitions into `.sfx` files and call `Sfx` while keeping its mixer.

### Starter bank

`starter.sfx` ships in the package with 20 common game sounds across UI, combat, rewards, movement and
endings, to copy into a game and retune. `examples/demo.sfx` remains the small demo file.

## 18. Measured instruments

Full notes in [measured-instruments.md](measured-instruments.md).

### Decisions

- **Measure, don't sample.** Real piano and guitar tone is where oscillator patches fall shortest,
  and samples would break the "no runtime audio assets" rule (asset loading, size, text-only songs).
  Instead a piano is recorded once, measured, and only the measurements ship: per anchor note, the
  string stiffness, tuning stretch, each partial's level and two-stage decay, and the beating
  between unison strings. `src/audio/measured.ts` rebuilds every note by additive synthesis.
- **Rendered buffers, like the plucked string.** A note is rendered once per pitch and velocity
  step (six steps) and cached in the voice kit, then played through the patch's normal filter,
  envelope and sends. No new node types; works offline and live.
- **Velocity changes the tone, the engine keeps loudness.** Buffers are peak-normalised; anchors at
  three velocities give the brightness change.
- **Free recordings first.** The University of Iowa piano notes (free to use) are measured with the
  same tools; recording our own piano is optional, for its character or if no free set is good
  enough.
- **Hammer knock is hand-set.** Measuring it by separating noise from the partials at the strike
  was unreliable (it confused small partial-fit errors with the knock); it is tuned by ear instead.
  (A measured per-band noise layer was built and parked, then removed in 0.7.0: it could not be
  measured reliably on real recordings and no model ever used it.)
- **It replaces `grand-piano`.** After listening (much better than the oscillator piano), the
  modelled piano took over the `grand-piano` id, so the Cinematic, Ambient and Studio styles and
  every song that names it get the new sound when they update. A host pinned to an older version
  keeps the old sound until it moves.
- **Shallow beating.** Equal in-phase unison strings cancel fully at each beat; rebuilt notes with
  that matched the Iowa recordings at 6–8 dB, against 2–3 dB with no beating at all. The outer
  strings are now 0.15 of the main string.
- **Background rendering.** A bass note takes up to ~0.1 s to render, which could stall the
  scheduler on a new chord. `Engine.load()` and `setStyle()` render the song's piano notes ahead, in
  8 ms slices; `dispose()` stops it.
- **`grand-piano` first used the Iowa model** (median 4.0 dB against the recordings, vs 12.6 dB for the
  hand-set model); replaced by Salamander below.
- **Mallets measured from Iowa with the modal analysis.** `marimba`, `vibraphone` and `xylophone`
  are new bank ids from the Iowa recordings, and `glockenspiel` was replaced in place (id kept,
  still an octave up); `xylophone` also sounds an octave above the written note. The models use
  measured struck-bar partial ratios on a single body, and the fetch script is
  `tools/measure/fetch-iowa-mallets.mjs`.
- **Pitch-guided take splitting.** The note list is known before the take is split, so `analyze`
  now picks the strike sequence whose pitches fit the notes with a dynamic program over strike
  candidates, instead of taking the N loudest rises. A stray bump or extra pluck with the wrong
  pitch loses to the real strike rather than shifting every later label. The pitch window uses 64
  cycles at the note's fundamental so adjacent semitones stay distinct in the low register; the
  first 8-cycle version produced 60 wrong-pitch warnings on the guitar takes.
- **Classical guitar measured from Iowa.** The measured single-string model (built with
  `--mode string`, sounding an octave below the written note) was compared by ear with the
  Karplus-Strong `nylon-guitar` as `classical-guitar`, won, and took over the `nylon-guitar` id
  (2026-12-09). Its loudness is within 1 LU of the patch it replaced. Steel and electric guitars
  are unchanged.
- **Thinned chromatic models.** The mallet and guitar models measured every semitone, three times
  the needed anchors. `npm run measure -- thin` (and `analyze --step`) now keeps every third note plus
  each velocity's range ends, so the ends stay measured and the library bundle is smaller.
- **Salamander replaces the Iowa piano.** The Salamander Grand Piano V3 (Yamaha C5, close-miked, by
  Alexander Holm, CC BY 3.0), measured the same way, was compared by ear with the Iowa piano,
  sounded better and lost the bell-like ring (the Iowa recordings carry their room). `grand-piano`
  uses it, and the Iowa model was removed from the library (2026-12-09).

- **Harp and tubular bells from VCSL (CC0).** First added as `concert-harp-measured` and
  `tubular-bells-measured` beside `concert-harp` and `fm-bells`; both won by ear (2026-12-09) and
  took over those ids (`fm-bells` keeps its id though it is now tubular bells). Modal mode measures a
  note with no energy at its written frequency (tubular bells) against the written note.

- **Smoothed guitar decays.** Listening found the measured guitar ringing on certain notes. The
  recordings themselves ring unevenly (high frets damp fast), and thinning let a few kept notes set
  the ring for their neighbours. `analyze --smooth-decays <semitones>` takes each partial's decay
  times as the median over nearby notes before thinning; the guitar uses 6.

- **Short plucks measured (2026-12-09).** The match score now ignores moments after a note has
  died, short notes get short windows, the splitter allows for a take's overall tuning and for
  out-of-tune players, and joined or edited takes can be split per file or at silences. Iowa
  pizzicato strings and double bass were added as `pizzicato-measured` and `string-bass-measured`
  for a listening test; both won (2026-12-10) and took over `pizzicato` / `string-bass`.
- **Renamed from piano to measured (0.4.0).** The models, patch field, constants and tools were
  named after the piano though most are not pianos: `MeasuredModel`, `measured:`, `*_MODEL`,
  `npm run measure`, `tools/measure/`. Old exported names and the `piano:` field stay as
  deprecated aliases.

### Open

- Measure the hammer knock, or tune it by ear.
- Electric piano: no free, commercially usable multisampled Rhodes found (jRhodes3 is CC BY-NC);
  `fm-rhodes` stays until a recording is available.

## 19. One set of tools for both sides (2027-01-02)

The radio matched its songs' loudness from a measured table, and its songs were built with shared tools for chords, voicings
and drum grids. The games had neither. `bakeCue()` took a trim from 2026-12-13, but nothing filled it in; the rewrite of
2026-12-26 removed it with its test, and the pull request did not say so. The song tools were kept out by a rule meant to
keep the engine small, though they never reach a player. Now `bake` measures and matches every song itself, and
`toneweft/compose` holds the song tools for both. Every radio tool and guide was gone
through file by file: the song tools, the arranger, the MIDI tools, the write-and-check loop, the copied-script check, the song
guide and brief, and the sound guide and audit moved here whole, and the radio deletes its own. What stays there is the
player, its page checks, its notes on past songs, and the songs with the script that makes each.
EmberSwarm's four songs, matched by `bake`, came out within 1.2 dB of the volumes its owner had accepted by hand.

A game that moves to this version must drop the `gainDb` values that evened its songs out, or they apply twice.

0.20.1 turned the whole game up, with one limiter at the end in place of the old compressor (two cost too much CPU). At full volume EmberSwarm's menu had reached the speakers at
about −42 dB and now does at −23; a fight is at about −18 and peaks at 0.91. Every check had measured buses and files, and none the
output. `check:game-audio` now does (`loudEnough`).
