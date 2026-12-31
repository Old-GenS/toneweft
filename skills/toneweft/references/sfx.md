# Sound effects

A game's sound effects live in one `.sfx` file, which `GameAudio` plays: `audio.sfx('hit')`.

## Match the game first

A game that already has sounds has a style, and a sound that is good alone can ruin it. Realistic sounds once replaced
the short, soft ones of a game with hundreds of hits a minute: a cannon cut down to fit was heard as gunshots, a church
bell rang all run long, and the owner lost a night. So, in a game that has sounds:

1. Read its `.sfx` file and the code that plays it. Note how many layers its sounds have, how long they are, and
   **everything** that plays the one you want to change.
2. Write the new sound the same way. If the game's have two or three short layers, so does yours. Use a measured library
   sound only when the game's own sounds are that kind, and then whole: never pitched down, muffled and cut to fit.
3. Change **one** sound. Run `npx toneweft sfx <file.sfx>`: it holds each new or changed sound against the last commit and
   fails with `DOES NOT FIT`. Then rework the sound or drop it. Don't commit to silence the check.
4. Have the owner hear it in the game, in a busy fight, before the next one and before it goes live.
5. If they say it is wrong, put the old sound back first. Don't patch the new one.

## Example

```text
sfx hit
  noise bandpass 900>450 dur=0.1 vol=0.16
  tone triangle 160>80 dur=0.1 vol=0.16 verb=0.25
  vary pitch=6 vol=10
  limit voices=4 gap=0.03

sfx heal
  notes sine C5 E5 G5 step=0.06 dur=0.35 vol=0.08 glide=1.15 verb=0.25

sfx click
  tone triangle 700>630 dur=0.06 vol=0.06 verb=0.25
  vary pitch=3
  limit voices=2 gap=0.04
```

## Ready sounds

Toneweft keeps measured sounds apart from written ones, as it does with instruments:

- **Written** (`starter.sfx`, `library/sounds/scifi.sfx`): a few `tone` and `noise` lines each, short, light and easy to
  change. Start here.
- **Measured** (`library/sounds/measured.sfx`): rebuilt from recordings, 10 to 90 lines each. They ring several times as
  long, drown a busy fight and can't be cut down to fit one. Only for a game that sounds real, chosen on purpose.

`node_modules/toneweft/starter.sfx` has 23 common game sounds: `click`, `hover`, `confirm`, `back`, `error`,
`hit`, `crit`, `block`, `heal`, `powerup`, `ult`, `coin`, `pickup`, `jump`, `land`, `explode`, `laser`,
`boss`, `victory`, `defeat`, `message`, `alarm`, `drop`. Copy it into the project and
retune it.

`node_modules/toneweft/library/sounds/scifi.sfx` has 12 for science fiction: `blaster`, `heavy-laser`, `charge-up`,
`force-field-hit`, `force-field-up`, `force-field-down`, `teleport`, `scanner`, `computer`, `robot`, `red-alert`,
`sparks`.

`node_modules/toneweft/library/sounds/measured.sfx` has 32 real ones: `pistol`, `shotgun`, `rifle`, `rifle-burst`,
`rail-gun`, `explosion`, `reload`, `sword`, `swing`, `heavy-swing`, `shield-hit`, `arrow`, `ding`, `doorbell`,
`church-bell`, `school-bell`, `cash-register`, `knock`, `door-close`, `airlock`, `footstep`, `footstep-gravel`,
`switch`, `camera`, `tick-tock`, `glass`, `splash`, `thunder`, `wind`, `fire-whoosh`, `ice-crack`, `rock-crumble`. Copy
only the blocks the game needs into its own file: a game keeps every sound of its file in memory.

A sound starts to fade as soon as it has begun, so a steady car horn or siren can't be written, and neither can
voices, animals or a crowd. Say so, and let the person bring a recording for the game to play itself.

Only in a game that sounds real, take a shot, a door, glass, a step, a bell or thunder from the
measured file, whole. In any other game write the sound in two or three lines, like the ones it has. For a game
that sounds real:

- Smaller or further away: take dB off the lowest bands, or off the highest.
- One bang, then one smooth fall: a band that rises again later is heard as an echo.
- More punch: raise every layer by a few dB and keep the `squash` line. More boom: a louder low `tone`.
- A drier room: bring the last points of each band in. A bigger one: move them out.
- A laser, a shield, an alarm: a falling or rising `tone` with `wobble=<hz>:<semitones>`. 30 to 150 Hz is rough and
  alarming, hundreds is metallic, under 10 wavers. Two or three layers, one of them low, beat one.
- A held tone, such as a horn or a warning: `hold=<s>` keeps a layer at full level before it dies away. A bare `sawtooth`
  buzzes: `lowpass=2600>300` makes it a pluck, `lowpass=200>1300` a horn that opens.
- A burst: `limit` and three plays 90 ms apart, or `rifle-burst`.

## Workflow

1. Read the installed `node_modules/toneweft/docs/sfx-format.md` before writing a bank. It lists
   every keyword, option, default and range.
2. Put the `.sfx` file where the page can fetch it, such as `public/sounds.sfx`.
3. Run `npx toneweft check public/sounds.sfx`. A `.sfx` parse error fails the command with line numbers.
4. Run `npx toneweft sfx public/sounds.sfx`. It prints length, `hit`, peak, RMS loudness, the peak of
   eight rapid repeats and how many repeats the `limit` accepted. Fix every `clip` (single peak over
   −1 dBFS) and `spam-clip` (repeat peak over −1 dBFS). `hit` is the milliseconds from the start to the
   loudest 5 ms: keep it low for anything that answers the player, but a swing, thunder, wind or knocks are
   slow on purpose. `late-strike` warns that the `band` noise comes to its full level more than 20 ms after the
   tones do, which sounds laggy and soft: move the points of the bands earlier so both start together.
5. Ask the person to audition the bank with `npx toneweft audition public`. Each `.sfx` card has a
   button per sound and a **×8** button that reports `played k/8`, so both the sound and its repeat
   limit can be judged.
6. Give `GameAudio` the file's address (SKILL.md) and play sounds by name.

## Craft notes

- Start with a short attack on impacts; the default `0.01` is already short, but a click or UI
  sound may want `attack=0`.
- Use `vary` on any sound heard often, so repeated footsteps, hits or pickups do not sound
  mechanical. Keep pitch variation small (a few percent) for UI sounds.
- Use `limit` on anything that can fire many times per frame or per input event. `voices` caps the
  number still sounding and `gap` stops the same sound from stacking.
- In a busy game, sort the sounds into types: `type attack voices=4` caps all attacks together, `type danger duck=6`
  turns the rest down under a warning, and `sfx slash type=attack` puts a sound in one.
- Mix UI sounds quieter than combat sounds. `npx toneweft sfx` reports loudness so the bank can be
  matched without guessing.
- Build stingers and pickups with `notes` and `step`; build impacts and whooshes with `noise` and a
  frequency glide.
- Shape a sound with what instruments have: `lowpass` with `sweep` for a snap, `decay` and `sustain` for a hit over a body,
  `drive` for grit, `fm` for metal. Most sounds need none of them.
- A long sound (over 3 s) is flagged. Boss or ambience beds belong in music, not in one-shot SFX.
