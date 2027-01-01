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

These are short, light and easy to change.

`node_modules/toneweft/starter.sfx` has 23 common game sounds: `click`, `hover`, `confirm`, `back`, `error`,
`hit`, `crit`, `block`, `heal`, `powerup`, `ult`, `coin`, `pickup`, `jump`, `land`, `explode`, `laser`,
`boss`, `victory`, `defeat`, `message`, `alarm`, `drop`. Copy it into the project and
retune it.

`node_modules/toneweft/library/sounds/scifi.sfx` has 12 for science fiction: `blaster`, `heavy-laser`, `charge-up`,
`force-field-hit`, `force-field-up`, `force-field-down`, `teleport`, `scanner`, `computer`, `robot`, `red-alert`,
`sparks`.

Toneweft makes sounds and plays no recordings. A gunshot, a door, glass, an animal or a voice that must sound real is a
recording: say so, and let the person bring one for the game to play itself. Otherwise write two or three lines:

- A laser, a shield, an alarm: a falling or rising `tone` with `wobble=<hz>:<semitones>`. 30 to 150 Hz is rough and
  alarming, hundreds is metallic, under 10 wavers. Two or three layers, one of them low, beat one.
- A held tone, such as a horn or a warning: `hold=<s>` keeps a layer at full level before it dies away. A bare `sawtooth`
  buzzes: `lowpass=2600>300` makes it a pluck, `lowpass=200>1300` a horn that opens.
- A burst: `limit` and three plays 90 ms apart.

## Workflow

1. Read the installed `node_modules/toneweft/docs/sfx-format.md` before writing a bank. It lists
   every keyword, option, default and range.
2. Put the `.sfx` file where the page can fetch it, such as `public/sounds.sfx`.
3. Run `npx toneweft check public/sounds.sfx`. A `.sfx` parse error fails the command with line numbers.
4. Run `npx toneweft sfx public/sounds.sfx`. It prints length, `hit`, peak, RMS loudness, the peak of
   eight rapid repeats and how many repeats the `limit` accepted. Fix every `clip` (single peak over
   −1 dBFS) and `spam-clip` (repeat peak over −1 dBFS). `hit` is the milliseconds from the start to the
   loudest 5 ms: keep it low for anything that answers the player, but a swing, thunder, wind or knocks are
   slow on purpose.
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
