# SFX format

A `.sfx` file is a plain-text bank of one-shot sound effects. It has no notes, bars or tempo: each
`sfx` block is a short stack of synthesised layers that a game plays with
`audio.sfx(name)` ([games.md](games.md)). `npx toneweft check` checks it.

```text
# Toneweft sound-effect demo: one block per sound.
sfx hit
  noise bandpass 900>450 dur=0.1 vol=0.16
  tone triangle 160>80 dur=0.1 vol=0.16 verb=0.25
  vary pitch=6 vol=10
  limit voices=4 gap=0.03

sfx crit
  noise bandpass 1200>480 dur=0.16 vol=0.24
  tone square 220>77 dur=0.18 vol=0.2 verb=0.25
  tone triangle 110>55 dur=0.22 vol=0.18 verb=0.25
  vary pitch=5 vol=8

sfx heal
  notes sine C5 E5 G5 step=0.06 dur=0.35 vol=0.08 glide=1.15 verb=0.25

sfx click
  tone triangle 700>630 dur=0.06 vol=0.06 verb=0.25
  vary pitch=3
  limit voices=2 gap=0.04

sfx boss
  tone sawtooth 70>56 dur=1.2 vol=0.2 verb=0.25
  tone triangle 140>126 dur=1.0 vol=0.1 at=0.1 verb=0.25
  noise lowpass 300>150 dur=1.0 vol=0.15
  limit voices=1

sfx levelup
  notes sine C5 E5 G5 C6 E6 step=0.08 dur=0.4 vol=0.09 glide=1.02 verb=0.25
  limit voices=1
```

That is `examples/demo.sfx`, the file used by the checks and the audition page.

## Lines and comments

Leading whitespace is ignored. Blank lines and lines whose first non-space character is `#` are
ignored. A `#` after content on a line is **not** a comment; it is an error. Note names such as
`C#5` are still valid because the `#` is inside the token.

## `sfx <name>`

Starts a sound. The name matches `^[a-z0-9][a-z0-9_-]*$` and must be unique in the file. A block
contains one or more layer lines, then optional `squash`, `vary` and `limit` lines. A sound with no layers is
an error.

## Layers

### `tone <wave> <freq>[><freq>] dur=<s> vol=<v> [at=<s>] [attack=<s>] [verb=<v>] [wobble=<w>]`

An oscillator layer. `wave` is `sine`, `triangle`, `square` or `sawtooth`. The optional `a>b` form
is an exponential glide from `a` to `b` over the layer's `dur`.

### `noise <filter> <freq>[><freq>] dur=<s> vol=<v> [at=<s>] [attack=<s>] [q=<n>] [verb=<v>] [wobble=<w>]`

A filtered white-noise layer. `filter` is `lowpass`, `highpass` or `bandpass`; the frequency is its
cutoff. `q` is the filter Q. The optional `a>b` form glides the cutoff over `dur`.

### `notes <wave> <note> <note>... dur=<s> vol=<v> [step=<s>] [glide=<ratio>] [at=<s>] [attack=<s>] [verb=<v>] [wobble=<w>]`

Expands to one tone layer per note. The i-th note starts at `at + i*step` and, when `glide` is
present and not 1, glides from its frequency to `frequency*glide` over `dur`. With no `glide` the
pitch is steady.

### Frequencies

A `<freq>` is a number in Hz (`440`) or a note name (`C5`, `F#4`, `Bb3`) parsed with the same pitch
parser as songs. A glide's end frequency is also range-checked.

## Options

| Option | Applies to | Default | Range |
| --- | --- | --- | --- |
| `dur` | all layers | required | greater than 0 and at most 5 seconds |
| `vol` | all layers | required | greater than 0 and at most 1 |
| `at` | all layers | `0` | 0 to 5 seconds |
| `attack` | all layers | `0.01` for `tone`/`notes`, `0` for `noise` | 0 to 1 second |
| `verb` | all layers | `0` | 0 to 1 |
| `q` | `noise` | `1` | 0.0001 to 30 |
| `step` | `notes` | `0` | 0 to 2 seconds |
| `glide` | `notes` | no glide | 0.05 to 20 |
| `wobble` | all layers | none | `<hz>:<semitones>`, 0.1 to 2000 Hz and up to 24 semitones |

Frequencies, including a glide's end frequency, must be 20 to 20000 Hz. An option that does not
apply to a layer is an unknown option, and the same option twice on one line is a duplicate.

### `wobble=<hz>[><hz>]:<semitones>`

Shakes a layer's pitch, or a noise's filter, that many times a second and that far each way. `wobble=30>5:2` slows from
30 to 5 a second over the layer. What it does depends on how fast it is:

| Rate | Heard as |
| --- | --- |
| up to 10 Hz | a waver, a siren (`wobble=1:5`) |
| 30 to 150 Hz | roughness: the bite of a laser, an alarm, something frightening |
| hundreds of Hz | a new, metallic tone, such as a shield being hit |

### `squash <dB>`

Bends the loud moments of the whole sound over, so nothing goes past this level: from −40 to below 0 dB. Quiet moments
pass unchanged. Raise the layers and the bang gets denser and its tail louder while the peak stays put, which is most
of what makes a gun or an explosion sound big. One line per sound.

### `vary [pitch=<pct>] [vol=<pct>]`

Sets per-play random variation for the sound. `pitch` and `vol` are percentages from 0 to 50 and
default to 0. Each may appear at most once per sound. One `vary` line is allowed per sound.

### `limit [voices=<n>] [gap=<s>]`

Sets the sound's repeat limit. `voices` is an integer from 1 to 32 (default 6): the maximum number
of accepted plays still sounding. `gap` is 0 to 2 seconds (default 0.015): the minimum time between
accepted starts. Each may appear at most once per sound. One `limit` line is allowed per sound.

## Limits and variation at playback

`audio.sfx(name, { when })` judges the limit at `t = when ?? ctx.currentTime`:
- drop the play when `t - lastAccepted < gap`;
- drop it when the number of accepted plays that are still sounding at `t` is at least `voices`.
  A play sounds until `start + sound.length + 0.05`, where `sound.length` is the latest layer end,
  `max(at + dur)`.
A dropped play makes no sound and returns `false`; accepted plays are never stolen.

Variation draws one random number for pitch and one for volume per accepted play:
`pitchMul = (play.pitch ?? 1) * (1 + r*pitchPercent/100)` and
`volMul = (play.volume ?? 1) * (1 + r*volPercent/100)`, where `r = random()*2 - 1`. The multipliers
apply to every layer's start frequency, end frequency and volume. A random source that always
returns 0.5 therefore means no variation. A play whose `volume`
or `pitch` is 0 or less, or not a finite number, is silent, but still counts towards the limit and
returns `true`. A `when` that is negative or not a finite number drops the play and returns `false`.

## Envelope

For each `tone`, `notes` and `noise` layer at start `s = t + at`, the gain starts at `0.0001`. If `attack > 0` it ramps linearly
to `vol` over `attack` (over half of `dur` when `attack` is not shorter than `dur`); otherwise it is
set to `vol` at `s`. It then ramps exponentially back to
`0.0001` at `s + dur`, and the source stops at `s + dur + 0.05`.

A tone sets its oscillator frequency to `from` at `s`, and if `to` differs, ramps exponentially to
`max(20, to)` at `s + dur`. A noise layer is a looping 1.5 s white-noise buffer through a biquad
filter; its cutoff is set to `from` and, if different, ramps exponentially to `max(40, to)` over
`dur`.

When `verb > 0`, the layer also rings in a hall, at that level. `GameAudio` sets the hall's length with
`reverbSeconds`.

## Light by design

Sound effects are light: 2 to 4 layers each, and at most 10 sounding at once. `npx toneweft check` and `npx toneweft sfx`
refuse more, by name. Light sounds are quick to write, easy to change and sit well beside each other in a busy fight. A game
that wants a real gunshot or a real door plays a real recording, in the game's own code: don't imitate one with dozens of
layers. That was tried, with the `band` layers of 0.12.0 to 0.15.0, and ruined a game.

## Ready sounds

`node_modules/toneweft/starter.sfx` has 23 common game sounds: `click`, `hover`, `confirm`, `back`, `error`,
`hit`, `crit`, `block`, `heal`, `powerup`, `ult`, `coin`, `pickup`, `jump`, `land`, `explode`, `laser`,
`boss`, `victory`, `defeat`, `message`, `alarm`, `drop`. Copy it into your game and change it: replace names, retune
layers or add new blocks. A repeated sound name is an error, so edit or rename a starter block instead of adding another.

`node_modules/toneweft/library/sounds/scifi.sfx` has 12 for science fiction: `blaster`, `heavy-laser`, `charge-up`,
`force-field-hit`, `force-field-up`, `force-field-down`, `teleport`, `scanner`, `computer`, `robot`, `red-alert`,
`sparks`.

Copy only the blocks the game needs into its own file: a game keeps every sound of its file in memory.

Hear them with `npx toneweft audition node_modules/toneweft/library/sounds`. A bundler can also import the
files as they are, such as `toneweft/starter.sfx` and `toneweft/library/sounds/scifi.sfx`.

A sound has no steady part ([Envelope](#envelope)), so a held tone such as a car horn or a siren isn't possible yet.

## Errors

The parser collects all errors instead of stopping at the first. Every error starts with its line:
`line <n>: <message>`. It reports an unknown keyword, an unknown or duplicate option, a missing
`dur` or `vol`, a layer/`vary`/`limit` before any `sfx`, a sound with no layers, a duplicate name and
an empty file. Out-of-range values are errors too. A game still plays every sound without a mistake.
