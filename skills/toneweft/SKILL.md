---
name: toneweft
description: Compose, check and wire in music and sound effects for a browser game or app with Toneweft, a text-score Web Audio engine. Use when the user asks to write, revise or audition game music, a `.song` file, game sound effects or a `.sfx` file, add a soundtrack or SFX to a project that has `toneweft` in package.json, make a boss/intensity layer, loop a track, or play music or sounds with `GameAudio`, `Engine`, `setLoop` or `setLayerVolume`.
---

# Toneweft

Toneweft plays music written as plain-text `.song` scores through synthesized instruments. No
audio files. An agent writes the score, a person listens and says what they think, and the agent
revises. You cannot hear it, so the person who listens has the last word.

## You are the composer and the sound designer

Use your musical sense and your common sense. Start with what it is for: what is happening in the game or the app, and how it
should feel. Then make something you would want to hear.

- **Music and sound effects are two different crafts.** A song unfolds over time and should be worth hearing again. A sound effect is
  part of playing: it says what just happened, in a moment. Neither follows the other's habits.
- **Nothing in these guides is a rule.** They are what has worked. Silence, a slow start, a clash, a lead that never rests: if you
  mean it, it is right.
- **The tools say what is broken, never what is good.** Don't change a tune to please a tool. If you change something, do it because the
  music is better for it.
- **Toneweft's limits are what it can play.** If a song or a sound needs something it can't do, say so to the person rather than
  settling for less.
- Before you hand it over, read it through as a listener would. Does it fit its moment? Is there something in it to remember?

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

## From a request to an idea

People ask for "menu music" or "a boss theme". Ask yourself what that moment is like in *this* game, and what would be surprising and
right. The finished songs are the best examples of how an idea becomes a song: open two or three, above all ones unlike yours.

Some ways those moments have been scored, to react to and not to fill in: a menu with no drums and a tune that keeps stopping; exploring
with one low pulse and long gaps; a shop with an off-beat bass and a tune passed around; a boss in half time, heavy and slow, or
fast with a riff. The fight can be a layer over the exploring music (`layer=boss`) or a song of its own. Songs of one game feel
related when they share a motif or a key.

## How it goes

1. **Decide** what the song is for and what its one idea is. With several songs, tell the person the plan first.
2. **Write** the `.song`: the cheat sheet below, and [references/composing.md](references/composing.md) when you want help with the craft.
   A song with repeats is easier as a script. `node_modules/toneweft/docs/patch-levels.md` says how loud each instrument is, which helps
   with the first `vol=`.
3. **See that it plays**: `npx toneweft check public/music/explore.song` says what is broken, such as a bar that doesn't add up, and
   lists notes music theory would question, in case one was a slip. A note you meant needs no change and no explaining.
   `--detail` adds numbers, such as how loud each part is, for when you wonder about something.
4. **Let the person listen**: `npx toneweft audition public/music`, or in the game. (`--host --https` for a phone, with
   `npm install -D @vitejs/plugin-basic-ssl`.) Say you haven't heard it.
5. **Change what they ask for**, and keep the version they liked.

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
- `loop: <from>-<to>` marks a game cue's loop; `load()` applies it. Make it as long as the music
  needs. `check` prints its length and the memory it takes in a game.

## Sound effects

They live in one `.sfx` file, separate from songs. Read [references/sfx.md](references/sfx.md) first: designing a sound is its own
craft. `docs/sfx-format.md` has the full syntax. `npx toneweft check public/sounds.sfx` finds mistakes by line, and
`npx toneweft sfx public/sounds.sfx` plays each one for its numbers, marking any that distort.

## Good to know

- A loop is whole bars, written as `loop: <from>-<to>`. The **Seam** button on the audition page plays across its join.
- In a game, `bake` sets every song to one volume, so a whole song never needs turning up or down.
- Don't edit `node_modules/toneweft`. Bugs and missing features go to the Toneweft repo.
