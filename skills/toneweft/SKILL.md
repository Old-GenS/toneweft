---
name: toneweft
description: Compose, check and wire in music and sound effects for a browser game or app with Toneweft, a text-score Web Audio engine. Use when the user asks to write, revise or audition game music, a `.song` file, game sound effects or a `.sfx` file, add a soundtrack or SFX to a project that has `toneweft` in package.json, make a boss/intensity layer, loop a track, or play music or sounds with `GameAudio`, `Engine`, `setLoop` or `setLayerVolume`.
---

# Toneweft

Toneweft plays music written as plain-text `.song` scores through synthesized instruments. No
audio files. An agent writes the score; the CLI checks it; a person listens and leaves notes; the
agent revises. You cannot hear the music, so the checks plus the person's notes are your ears.

## Before you start

1. Confirm the package is installed: `npx toneweft --help` works. If not:
   `npm install --save-exact toneweft` and `npm install -D vite`.
2. Read `node_modules/toneweft/docs/song-format.md` before writing a song, and
   `node_modules/toneweft/docs/sfx-format.md` before writing sounds.
3. Open the nearest finished song in `node_modules/toneweft/library/pieces/` before you write your own. Copy how
   it is built, not how it sounds: key, tempo, instruments and drums come from the brief. Then give yours **one idea of
   its own**, as each of these has, and say it in the first comment: an odd meter, a tune split between instruments,
   chords that never land, a part that slides. Four safe chords in four-bar phrases with a tune on top is what every
   first draft sounds like.

   | Song | For | Sound | Boss layer |
   | --- | --- | --- | --- |
   | `candles-for-no-one` | menu | gothic, 3/4, no drums | |
   | `the-ninth-bell` | tense exploring | gothic, slow | a fight |
   | `what-the-bell-woke` | boss | gothic, fast | phase two |
   | `long-grass` | calm exploring | five beats: guitar and harp share a pattern, a hum slides | |
   | `penny-market` | shop, town | clockwork: the tune passed from toy to toy, oom-pah | |
   | `neon-pursuit` | battle, chase | synthwave in seven, chords that keep climbing | phase two |

## A game, start to finish

```text
public/music/menu.song       one looping song for each place in the game
public/music/explore.song    its fight is the same song's boss layer
public/sounds.sfx            every sound effect; start from node_modules/toneweft/starter.sfx
src/audio.ts
```

```ts
// src/audio.ts
import { GameAudio } from 'toneweft/game';

export const audio = new GameAudio({ music: 'music/', sfx: 'sounds.sfx' });
audio.playMusic('menu');                              // the file's name; heard from the first click on
for (const type of ['pointerdown', 'keydown']) {
  addEventListener(type, () => audio.init(), { once: true });
}
```

```ts
// where the game changes
audio.playMusic('explore');            // the run starts
audio.setIntensity(true);              // enemies near: the boss layer fades in
audio.sfx('hit');
audio.setIntensity(false);             // the fight is over
audio.sfx('victory', { duck: true });  // the music drops under it
```

While you work, songs play straight from the text: edit, reload, listen. Only when the game ships, run
`npx toneweft bake public/music` and `npx toneweft bake public/sounds.sfx` (with `--reverb <s>` if the game sets
`reverbSeconds`), commit the files it makes, and put
`npx toneweft bake public/music --check` in the build. The code stays the same. It needs `ffmpeg`.

Use `GameAudio` and nothing else in a game: no mixer of your own, no `Engine`. Every other call and option is
on one page, `node_modules/toneweft/docs/games.md`. A music app with a seek bar or style picker uses `Engine`:
[references/integration.md](references/integration.md).

## From a request to a brief

Starting points, not rules. Pick the row, then change what the game's own mood asks for.

| Asked for | Tempo | Key | Drums | Parts | Boss layer |
| --- | --- | --- | --- | --- | --- |
| Menu, title | 60-80 | the game's own | none | pad, a lead that rests half the bars, a bell or arp | no |
| Calm explore, town | 80-105 | major or dorian | soft: `rim`, `h`, few `k` | plucked chords, bass, light lead | no |
| Tense explore | 70-95 | minor, a bar on the flat second | one low `tl` or `k` a bar | low pad, bass pulse, short lead phrases with gaps | yes: the fight |
| Shop, puzzle | 95-120 | major, swung or bouncy | light, off-beat `h` | staccato bass, plucked chords, a short catchy lead | no |
| Battle | 120-145 | minor | full kit, a fill every 4 or 8 bars | bass in eighths, chord stabs, a strong lead | yes, if it has a second phase |
| Boss | 130-160, or 70 in half time | minor, harmonic minor | full kit and toms | riff, low brass, choir, lead | yes: phase two |
| Game over, continue? | 55-75 | the menu's, minor | none | one instrument and a pad, 4 to 8 bars | no |
| Victory, level up, item | | | | a sound, not a song: songs always loop. Retune `victory` in the `.sfx` file | |

Style: `orchestral` or `cinematic` for fantasy, `chiptune` for retro, `synthwave` or `techno` for sci-fi and
racing, `lofi` or `studio` for cosy, `altrock` for arcade action, `ambient` for space and horror. A loop of 8 to
16 bars is enough for a menu or shop, 16 to 32 for exploring and fights; under a minute either way.
Use one key family and one short motif across a game's songs so they belong together.

## The loop

1. **Brief**: a few lines per song from the table: place, mood, tempo, key, loop bars, layers and what each
   adds, style. Agree it with the person when there are several songs
   (`node_modules/toneweft/docs/workflow.md` has a template).
2. **Write** the `.song`: the cheat sheet below, and [references/composing.md](references/composing.md) for
   the craft. Take each track's first `vol` from `node_modules/toneweft/docs/patch-levels.md`.
3. **Check** it, about 15 seconds. This one command is your ears:
   ```bash
   npx toneweft check public/music/explore.song
   ```
   It ends with **To fix**: every clash, buried part, weak boss layer and loop problem, each with the edit to
   try. Make the edits and run it again until it says `Nothing to fix`. Then read its two tables: does the energy
   rise and fall where the brief says, and does the boss layer lift it? `npx toneweft check public/music`
   gives a quick line for every song.
4. **Listen**: the person runs `npx toneweft audition public/music` (Seam button for the loop point, layer
   switches, notes saved to `notes.md`; `--host --https` for a phone, with
   `npm install -D @vitejs/plugin-basic-ssl`) or hears it in the game.
5. **Revise** from their notes, and check again.

**An audio file** rather than music in an app: `npx toneweft render <song>.song --out <song>.mp3` (or `.wav`;
MP3 needs `ffmpeg`). A long song can take minutes, so run it in the background. Give them the `.song` too: later
changes are made to that.

**Several songs at one loudness** in a music app: `npx toneweft song-levels`, in
[references/integration.md](references/integration.md). In a game, use the `gainDb` option.

## Song cheat sheet

```text
title: Ashen Reach
composer: <name>
year: 2026
source: original
category: originals
style: cinematic          # synthwave chiptune orchestral techno lofi cinematic altrock ambient studio
key: D minor
tempo: 96
time: 4/4
loop: 1-4                 # bars the game repeats; bars before are the intro, after the ending

# The next line is the chord map: one symbol per bar, cycling. Nothing else on that line.
# chords: Dm Dm Bb C

track pad role=pad
| [D3 F3 A3]/1 | % | [Bb2 D3 F3]/1 | [C3 E3 G3]/1 |

track bass role=bass vol=0.36
| D2/4 r/4 D2/8 D2/8 A1/4 | % | Bb1/4 r/4 Bb1/8 Bb1/8 F2/4 | C2/4 r/4 C2/8 C2/8 G1/4 |

track drums role=drums
| [k h]/8 h/8 [s h]/8 h/8 [k h]/8 [k h]/8 [s h]/8 h/8 | % | % | % |

track brass role=counter layer=boss
| D3/2 F3/2 | D3/1 | Bb2/2 D3/2 | C3/1 |
```

- Notes `C4/4`, rests `r/4`, chords `[C4 E4 G4]/2`, `%` repeats a bar, `{ ... }*n` repeats bars.
  Durations `/1 /2 /4 /8 /16 /32`, `.` dotted, `t` triplet; a note without a duration reuses the
  last one. `~` ties, `^` bends, `^^` slow bends, chord bends, `'` staccato, `=/2` ring (sounds a
  half note, takes its written time), `:110` velocity for one note, `v=90` for following notes,
  `+18`/`-10` ticks of micro-timing, `+50c` cents on bend targets.
- Every bar must add up to the time signature, and every track needs the same number of bars.
- Roles: `lead lead2 counter pad chords bass arp drums`, each with a pitch range (bass C1–C4,
  pad C2–C6, lead C3–C7; full table in `song-format.md`). Drums: `k rim s cl tl h tm oh cr th rd cb`.
- `layer=<name>` (default `base`) groups tracks for `setLayerVolume`; `boss` is the convention for
  intensity.
- `loop: <from>-<to>` marks a game cue's loop; `load()` applies it. Keep cues short (loop 30–60 s,
  intro and ending a few bars): `check` prints a `cue:` line and warns past 60 s, 15 s or a 90 s
  song, and when a note in the loop sounds past its end.

## Sound effects

Sound effects live in `.sfx` files, separate from songs, and play with `GameAudio`. Read
[references/sfx.md](references/sfx.md) for the workflow and one example, or the installed
`docs/sfx-format.md` for the full syntax. Write or revise the bank, then:

```bash
npx toneweft check public/sounds.sfx    # mistakes, by line
npx toneweft sfx public/sounds.sfx      # flags clipping and late strikes, and fails on a sound that doesn't fit the game
```

Fix every `clip` and `spam-clip`, then ask the person to listen on the audition page and use each
sound's **×8** button.

## Rules

- Never silence a check to pass it. `# ok @<bar> <track> <note>: <reason>` and
  `# balance-ok @<bars> <track>: <reason>` are only for deliberate choices you can name in musical
  terms; tell the user each one you add. A failing check reported honestly beats a song bent to pass.
- A boss/intensity layer must change the energy — extra drums, low brass or stabs, a louder line
  above the lead — not add one quiet voice. `check` says so when a player wouldn't notice it.
- Loops start and end on bar boundaries, and the last bar must lead back into the loop's first bar.
  Write the loop as a `loop:` header, and ask the person to check it with the audition page's
  **Seam** button.
- Leave headroom for sound effects: music sits under SFX in the game's mix.
- Do not edit `node_modules/toneweft`. Engine bugs or missing features go to the Toneweft repo.
- Report what you could not verify: you have not heard the song; say so and ask for a listen.
