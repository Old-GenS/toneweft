# Game mode: baked music and sound effects

Status: step 1 of the build order is done (the `loop:` header, `Engine` reading it, the cue
helpers in `src/music/cue.ts` and the `toneweft check` limits). Baking and the baked player are
not built yet.

## The split

Toneweft serves two kinds of host:

| | Live mode (today's `Engine`) | Game mode (this design) |
|---|---|---|
| Hosts | Drumline Radio, Tabweft, other music apps | Games, and apps where music is background |
| How it plays | Synthesizes every note while playing | Renders once (bakes), then plays audio buffers |
| Quality | Full: 44.1 kHz stereo, full reverb | Chosen per host; the default is low and cheap |
| Cost while playing | The whole synth, all the time (about 24% of a core in a game, measured) | A few buffer sources and gains: close to nothing |
| Up-front cost | None | One render per cue, style and quality |
| Instant style switch | Yes | Re-bake, then switch at the next pass |

There is still one engine. A bake is an offline render through the same `Engine`, voices, patches
and styles, so the two modes cannot drift apart and every patch fix reaches both.

## Cues: short songs built to loop

A game cue is a short song with three parts, set by one header:

```text
loop: 9-24
```

- **Intro:** bars before the loop (1–8 here). Plays once. A song may have none (`loop: 1-16`).
- **Loop:** the bars in the range (9–24). Repeats until the game stops it.
- **Ending:** bars after the loop (25 to the end). Plays once when the game asks for an ending.
  A song may have none.

This is the `loop:` header from [plan.md](plan.md) section 9.3. In live mode `Engine.load()`
applies it as the loop; in game mode it defines what gets baked.

### Length limits

Short loops keep the bake fast and the memory small, and a loop of 30–60 s is normal game practice.
`toneweft check` warns (never fails) when a song with a `loop:` header breaks these limits:

| Limit | Default | Why |
|---|---|---|
| Loop length | 60 s | Bake time and memory scale with length |
| Intro and ending | 15 s each | They play once; long ones are rarely heard in full |
| Whole song | 90 s | Keeps a cue a cue, not a track |
| Notes held across the loop end | 0 | A note tied past the loop end is cut or doubled at the seam |

The check also prints each cue's memory at the default game quality, so a composer sees the
budget while writing. `--max-loop-seconds=N` and the other limits can be changed per run. The
numbers come from `cueParts`, `cueBytes` and `cueWarnings`, exported so a game can show them too.

## Quality presets

A bake takes a quality preset, and any field can be overridden:

| Preset | Sample rate | Channels | Reverb | Memory per minute | Use |
|---|---|---|---|---|---|
| `game` (default) | 22 050 Hz | mono | capped at 1.5 s | about 5 MB | Background music and sfx in games |
| `game-stereo` | 22 050 Hz | stereo | capped at 1.5 s | about 11 MB | Games where width matters |
| `full` | 44 100 Hz | stereo | full | about 21 MB | Baking for a music app, or for export |

At `game` quality, a 30 s loop with a 4 s intro, a 4 s ending, their reverb tails and two layers
takes about 7.5 MB.

Lower rates and mono also make the bake itself faster, because the render does less work per second
of music.

## How a bake works

### One stem per layer

Each part (intro, loop, ending) is rendered once per layer (`layer=` on tracks; `base` by default).
The stems of a part have the same length and start together, so the player can fade a layer in or
out against the others, as `setLayerVolume()` does live.

Stems are rendered without the master chain (`masterChain: false`). The player runs one compressor
and limiter live over the sum, which is cheap and keeps the chain from acting on each stem
separately.

The style's bit-crush (Lo-fi, Chiptune) sits on the mix and is not linear, so crushing stems apart
sounds slightly different from crushing their sum. This is accepted for game mode.

### Seamless loops without wrapping

Each part is rendered with its tail: the notes that start in the part, plus the time their release
and reverb take to die out (up to the reverb cap). A loop stem is therefore longer than the loop.

The player starts a new loop pass exactly one loop length after the last, sample-accurately on the
audio clock, while the previous pass's tail is still sounding. The tails overlap the next pass the
same way they do in live playback, so:

- the seam has no gap, click or cut reverb;
- the first pass after the intro has no stray tail from a pass that never played (the intro's tail
  covers that seam instead);
- no wrap-around processing is needed, and one buffer per stem serves every pass.

Overlapping passes cost one extra buffer source per stem during the tail, which is negligible.

### Ending

`stop({ ending: true })` plays the ending at the end of the current loop pass, so the music resolves
on the bar it was written for. `stop({ fadeSeconds })` fades out from where it is. Exiting at the
next bar instead of the end of the pass is a later option (open question 3).

## API sketch

```ts
import { bakeCue, BakedPlayer, parseSong } from 'toneweft';

const cue = await bakeCue(parsed.song, {
  style: 'cinematic',
  quality: 'game',              // or { sampleRate: 16000, channels: 1, reverbMaxSeconds: 0.8 }
  onProgress: (f) => bar.set(f),
});                             // { intro, loop, ending, layers, bytes, seconds }

const music = new BakedPlayer(ctx, { destination: musicBus });
music.play(cue);                       // intro, then the loop
music.setLayerVolume('combat', 1, 2);  // fade a layer in over 2 s
music.play(otherCue, { crossfade: 3 }); // change cue, crossfaded
music.stop({ ending: true });          // ending at the end of this pass
music.dispose();
```

- `bakeCue()` is browser-only for now (it needs `OfflineAudioContext`, limitation 2 in
  [plan.md](plan.md)).
- Baking a style change is `bakeCue()` again; the player swaps cues at the next pass, or crossfades.
- Bakes are cached in memory by song text, style, quality and part. Saving them to IndexedDB so a
  game skips the bake on the next visit is a later option (open question 4).
- The live `Engine` stays as it is. A game can still use it, for example to play a cue live while
  its bake finishes.

## Sound effects

Most `.sfx` sounds are a fraction of a second, but a busy game plays many of them, and each play
builds its own oscillators and filters today.

`new Sfx(ctx, { bake: true, quality: 'game' })` renders each sound once at load into a small set of
variations (default 4, set per sound with a `bake` line or globally). `vary` picks one of the baked
variations at random instead of randomizing a new synth voice, and `limit` works as it does now.
A sound of 0.3 s at game quality is about 26 KB per variation, so a bank of 40 sounds with
4 variations is about 4 MB.

## Checks

- `toneweft check`: the length and seam warnings above, plus each cue's memory estimate.
- A loop-seam browser check: bake a cue, play intro and three passes offline through `BakedPlayer`,
  and flag a gap, a click (a jump in level at the seam) or a cut tail. This is item 9 in
  [plan.md](plan.md)'s next steps, made concrete.
- A bake-time report: how long each cue took to bake and its size, so a game knows its load cost.

## Build order

1. `loop:` header in the song format, `Engine` reading it, and the `toneweft check` limits. Done.
2. `bakeCue()` for one stem (no layers) with quality presets, and `BakedPlayer` with intro, loop and
   ending; the loop-seam check.
3. Layers: one stem per layer, `setLayerVolume()` on the player, crossfading between cues.
4. Baked `Sfx` variations.
5. Emberfall switches its music and sfx to game mode behind its flag, and measures CPU against
   today's 24%.

## Open questions

1. **Mono or stereo by default.** Mono halves bake time and memory but loses the mix's width. The
   design picks mono for `game` and offers `game-stereo`.
2. **The limits.** 60 s loops, 15 s intros and endings and 90 s songs are starting numbers to adjust
   once real cues exist.
3. **Exiting mid-pass.** Ending at the next bar instead of the end of the pass would need an ending
   baked for every exit bar, or a short bridge.
4. **Persisting bakes** in IndexedDB, keyed by song text, style, quality and Toneweft version.
5. **Baking at build time.** If `renderSong` ever runs in Node (limitation 2), a game could ship
   baked cues as audio files and skip the bake at load entirely.
