---
name: toneweft
description: Compose, check and wire in music and sound effects for a browser game or app with Toneweft, a text-score Web Audio engine. Use when the user asks to write, revise or audition game music, a `.song` file, game sound effects or a `.sfx` file, add a soundtrack or SFX to a project that has `toneweft` in package.json, make a boss/intensity layer, loop a track, or play music or sounds with `GameAudio`, `Engine`, `setLoop` or `setLayerVolume`.
---

# Toneweft

Toneweft plays music written as plain-text `.song` scores through synthesized instruments. No
audio files. An agent writes the score; the CLI checks it; a person listens and leaves notes; the
agent revises. You cannot hear the music, so the checks plus the person's notes are your ears.

## Before you start

1. Confirm the package is installed: `node_modules/toneweft/` exists and `npx toneweft --help`
   works. If not, install it from npm at an exact version:
   `npm install --save-exact toneweft`, plus `npm install -D vite` for the `balance`,
   `render`, `bake`, `sfx`, `song-levels` and `audition` commands.
2. Read the installed docs that match this version:
   - `node_modules/toneweft/docs/song-format.md` — full syntax (required before writing a song)
   - `node_modules/toneweft/docs/sfx-format.md` — full `.sfx` syntax (required before writing effects)
   - `node_modules/toneweft/docs/workflow.md` — the composing workflow and cue-sheet template
   - `node_modules/toneweft/docs/patch-levels.md` — starting track volumes by instrument
   - `node_modules/toneweft/README.md` — the `Engine` API
3. Find where the project keeps songs (often `music/`) and any cue sheet. If there is no cue sheet,
   write one (template in `workflow.md`) and get the user's agreement before writing notes.

## The loop

1. **Cue sheet** — one brief per song: game state, mood, tempo, key/mode, bars, loop bars, layers
   and what each adds, style.
2. **Write the `.song`** — see the cheat sheet below and [references/composing.md](references/composing.md).
   Set each track's starting `vol` from `node_modules/toneweft/docs/patch-levels.md`, or with
   `volumeForLoudness()` if you are wiring the mix at runtime.
3. **Check** — all must be clean before you hand it over:
   ```bash
   npx toneweft check music                 # parse errors fail; reports clashes, off-chord notes
   npx toneweft report music/<song>.song    # density, register, repetition, energy per section
   npx toneweft balance music/<song>.song   # per-track loudness vs the lead, per section
   ```
4. **Listen** — the person runs `npx toneweft audition music` (cue cards, Seam button for
   the loop point, layer toggles, notes box; add `--host --https` to open it on a phone, which needs
   `npm install -D @vitejs/plugin-basic-ssl`) or hears it in the game. Notes are saved to
   `music/notes.md`.
5. **Revise** from `notes.md` and the check output, then check again.
6. **Wire it in** — [references/integration.md](references/integration.md).
7. **Match loudness** across several songs — `npx toneweft song-levels music --table src/song-levels.ts --write`
   (add `--styles home` when each song plays in its own style), then
   `engine.setTrim(trimFor(id, style))` on every song or style change. Rerun after big changes; a
   full run is slow, so `node_modules/toneweft/docs/song-levels.md` has a CI workflow to copy.

8. **Ship files, not synthesis** — before a game ships, run `npx toneweft bake <songs folder>`. It saves
   audio files beside the songs, and `GameAudio` plays those with no change in the code. Put the same
   command with `--check` in the game's tests. It refuses a song over 50 MB of memory: shorten the loop, or
   use `--mono`. Needs `ffmpeg`. See `node_modules/toneweft/docs/games.md`.

**When the person wants an audio file** rather than music in an app, run
`npx toneweft render music/<song>.song --out <song>.mp3` after the checks (`.wav` also works; MP3
needs `ffmpeg`). A full song can take minutes, so run it in the background or with a long timeout.
Give them the audio and the `.song`, which is what later changes are made to.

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
npx toneweft check music          # parses songs and .sfx files
npx toneweft sfx music/hit.sfx    # flags clipping and repeat stacking
```

Fix every `clip` and `spam-clip`, then ask the person to listen on the audition page and use each
sound's **×8** button.

## Rules

- Never silence a check to pass it. `# ok @<bar> <track> <note>: <reason>` and
  `# balance-ok @<bars> <track>: <reason>` are only for deliberate choices you can name in musical
  terms; tell the user each one you add. A failing check reported honestly beats a song bent to pass.
- A boss/intensity layer must change the energy — extra drums, low brass or stabs, a louder line
  above the lead — not add one quiet voice. Run `balance` and look at the layer's column.
- Loops start and end on bar boundaries, and the last bar must lead back into the loop's first bar.
  Write the loop as a `loop:` header, and ask the person to check it with the audition page's
  **Seam** button. Fix every `warning:` under the cue's `check` line, or tell the user why it stays.
- Leave headroom for sound effects: music sits under SFX in the game's mix.
- Do not edit `node_modules/toneweft`. Engine bugs or missing features go to the Toneweft repo.
- Report what you could not verify: you have not heard the song; say so and ask for a listen.
