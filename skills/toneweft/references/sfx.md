# Sound effects

A game's sound effects live in one `.sfx` file, which `GameAudio` plays: `audio.sfx('hit')`. Designing a sound is not writing a short
song. Nobody listens to a sound effect; they feel it while they play.

## Think about the moment

- **What just happened?** I hit something, I gained something, something is about to hurt me. The sound should say that with eyes shut.
- **How often?** A hit plays hundreds of times and has to stay pleasant. A boss arrives once and can take its time.
- **What is around it?** The music, and ten other sounds. A small, clear sound often does more than a big one.
- **Does it feel right?** That matters more than being realistic. A real cannon, hundreds of times a minute, is unbearable.

## Start from a sound that works

A game that has sounds already has a voice. Read its `.sfx` file and begin from the sound nearest to the one you need: copy it, then
change what makes this moment different. In a new game, begin from `node_modules/toneweft/starter.sfx` (`click`, `hover`, `confirm`,
`back`, `error`, `hit`, `crit`, `block`, `heal`, `powerup`, `ult`, `coin`, `pickup`, `jump`, `land`, `explode`, `laser`, `boss`,
`victory`, `defeat`, `message`, `alarm`, `drop`), or for science fiction `node_modules/toneweft/library/sounds/scifi.sfx` (`blaster`, `heavy-laser`,
`charge-up`, `force-field-hit`, `force-field-up`, `force-field-down`, `teleport`, `scanner`, `computer`, `robot`, `red-alert`, `sparks`).
They are short and easy to change.

If someone says a sound is wrong, put the last good one back first, and then try a different idea.

## An example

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

## What the pieces do

One way to hear a sound is in parts: the contact (a tick of `noise`), the body (a falling `tone`), some weight (a low `sine`) and a tail.
Few sounds need all four.

- A pitch that falls feels like an impact or a loss; one that rises, like a gain or a question. `notes` with `step` makes a little tune.
- `attack=0` is a strike, a long `attack` a swell. `hold`, `decay` and `sustain` shape what follows.
- A bare `sawtooth` buzzes: `lowpass=2600>300` plucks it, `lowpass=200>1300` opens it like a horn. `drive` adds grit, `fm` metal.
- `wobble=<hz>:<semitones>` wavers under 10 Hz, is rough and alarming from 30 to 150, and metallic in the hundreds.
- `vary` makes each play a little different, which a sound heard often needs.
- `limit` keeps a crowd of them from piling up: `voices` at once, and a `gap` between starts. `type attack voices=4` limits a whole kind of
  sound together, and `type danger duck=6` turns the rest down under a warning.

Toneweft makes sounds and plays no recordings. For a real door, animal or voice, say so and let the person bring a recording.

## Hearing it

`npx toneweft sfx public/sounds.sfx` prints each sound's length, loudness and what eight quick plays add up to (`played` is how many its
`limit` let through). Only `clip` and `spam-clip`, which are distortion, are broken. After a change it says how the sound differs from
the last commit. The person hears them with `npx toneweft audition public`, where **×8** plays a burst, or in a busy moment of the game,
which is where a sound is really judged. Change one at a time, so they can tell what made the difference.
