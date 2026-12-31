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

## `type <name> [voices=<n>] [duck=<dB>]`

Sorts sounds by what they are for, with rules that all sounds of the type share. Types go above the sounds that use them:

```text
type danger duck=6
type attack voices=4

sfx hurt type=danger
  tone sawtooth 110>45 dur=0.25 vol=0.25

sfx slash type=attack
  noise bandpass 1000>320 dur=0.13 vol=0.09
```

- `voices` is an integer from 1 to 32 (default 32): how many sounds of the type may be heard at once, whichever they are.
  Another one is dropped, as with a sound's own `limit`, which still applies.
- `duck` is 0 to 40 dB (default 0): how far every sound outside the type drops while one of its sounds plays. They come
  back over 0.6 s. It leaves the music alone; `audio.sfx(name, { duck: true })` turns that down.

## `sfx <name> [type=<type>]`

Starts a sound. The name matches `^[a-z0-9][a-z0-9_-]*$` and must be unique in the file. A block
contains one or more layer lines, then optional `squash`, `vary` and `limit` lines. A sound with no layers is
an error.

## Layers

### `tone <wave> <freq>[><freq>] dur=<s> vol=<v> [at=<s>] [lowpass=<l>] [<option>...]`

An oscillator layer. `wave` is `sine`, `triangle`, `square` or `sawtooth`. The optional `a>b` form
is an exponential glide from `a` to `b` over the layer's `dur`.

### `noise <filter> <freq>[><freq>] dur=<s> vol=<v> [at=<s>] [<option>...]`

A filtered white-noise layer. `filter` is `lowpass`, `highpass` or `bandpass`; the frequency is its
cutoff. `q` is the filter Q. The optional `a>b` form glides the cutoff over `dur`.

### `notes <wave> <note> <note>... dur=<s> vol=<v> [step=<s>] [glide=<ratio>] [at=<s>] [lowpass=<l>] [<option>...]`

Expands to one tone layer per note. The i-th note starts at `at + i*step` and, when `glide` is
present and not 1, glides from its frequency to `frequency*glide` over `dur`. With no `glide` the
pitch is steady.

### `band <freq> <ms>:<dB> <ms>:<dB> ...`

Noise half an octave wide around `freq`, whose level follows the points: milliseconds from the start of the
sound, and dB of full scale (0 is as loud as it gets, −120 is silence), joined by straight lines. It takes no
options. Eighteen of them, half an octave apart from 40 Hz to 14.5 kHz, can stand in for a recording:

```text
sfx thud
  band 57 0:-30 8:-14 120:-34 400:-70
  band 160 0:-34 5:-20 60:-38 200:-72
  band 1280 0:-28 3:-24 20:-52 80:-80
```

Nobody writes these from nothing: they are measured ([Real sounds](#real-sounds)). They are easy to change by hand,
though: take 6 dB off the low bands for a smaller gun, or bring the last points in for a drier room.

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
| `decay`, `sustain` | all layers | no fall | up to 5 seconds, and more than 0 up to 1; used together |
| `hold` | all layers | `0` | 0 to 5 seconds; `attack` + `decay` + `hold` must be shorter than `dur` |
| `lowpass` | `tone`, `notes` | no filter | `<freq>[><freq>]`, 20 to 20000 Hz |
| `q` | `noise`; `tone` and `notes` with `lowpass` | `1` | 0.0001 to 30 |
| `sweep` | `noise`; `tone` and `notes` with `lowpass` | the whole `dur` | up to 5 seconds |
| `drive` | all layers | `0` | 0 to 1 |
| `fm` | `tone`, `notes` | none | `<ratio>:<index>[><index>]`, 0.05 to 20 and up to 20 |
| `step` | `notes` | `0` | 0 to 2 seconds |
| `glide` | `notes` | no glide | 0.05 to 20 |
| `wobble` | all layers | none | `<hz>:<semitones>`, 0.1 to 2000 Hz and up to 24 semitones |

"All layers" leaves out `band`, which takes no options. Frequencies, including a glide's end frequency, must be 20 to 20000 Hz. An option that does not
apply to a layer is an unknown option, and the same option twice on one line is a duplicate.

### `hold=<s>`

Keeps a layer at full level for that long after its attack, before it dies away in what is left of `dur`. Without it a
layer starts dying at once. `dur` is still the whole length.

### `decay=<s> sustain=<share>`

A hard start over a quieter body: after its attack a layer falls to that share of `vol` in `decay` seconds, stays there
for `hold`, and dies away in the rest of `dur`. `dur=0.8 decay=0.05 sustain=0.3 hold=0.4` hits, hums and fades over 0.35 s.

### `lowpass=<freq>[><freq>]`

Takes the brightness off a tone, as the filter of a music instrument does. `lowpass=400` keeps a sawtooth dark.
With two numbers it moves over the layer's `dur`, as a noise's filter does: `lowpass=2600>300` closes like a plucked
string, `lowpass=200>1300` opens like a horn. `q` makes the edge ring.

### `sweep=<s>`

How long a filter takes to get from its first frequency to its second, when that is quicker than the layer:
`lowpass=4000>300 sweep=0.06` snaps shut and leaves the dark tone ringing.

### `drive=<amount>`

Distortion, the same as a music instrument's: a little (`0.1`) adds grit, a lot (`0.6`) growls. It comes before a tone's
`lowpass`, which can take its harsh edge off again.

### `fm=<ratio>:<index>[><index>]`

Makes a tone metallic, as FM instruments do. `ratio` is where the added tones lie: whole numbers sound like one richer note,
others (`1.4`, `3.5`) like metal or a bell. `index` is how much; with two numbers it moves over the layer, so
`fm=1.4:4>0` strikes bright and rings out pure.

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
- drop it when the number of accepted plays that are still sounding at `t` is at least `voices`, of the sound or,
  counting all its sounds, of its type.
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
set to `vol` at `s`. With `decay` it falls exponentially to `vol * sustain`. It stays there for `hold`, then ramps exponentially back to
`0.0001` at `s + dur`, and the source stops at `s + dur + 0.05`.

A tone sets its oscillator frequency to `from` at `s`, and if `to` differs, ramps exponentially to
`max(20, to)` at `s + dur`. A noise layer is a looping 1.5 s white-noise buffer through a biquad
filter; its cutoff is set to `from` and, if different, ramps exponentially to `max(40, to)` over
`dur`.

When `verb > 0`, the layer also rings in a hall, at that level. `GameAudio` sets the hall's length with
`reverbSeconds`.

## Does it fit the game?

`npx toneweft sfx <file.sfx>` holds every new or changed sound against the file's last git commit, and fails with
`DOES NOT FIT` when one rings much longer, is much heavier, or never stops in a busy fight. A measured sound in place
of a written one is refused too. A new sound only gets a `NOTE`, if it is long or measured in a game whose sounds are not. `--against <commit | file.sfx>` compares with something else, such as `main`.

It can't tell whether a sound is good. It catches the ones that are out of place before anyone has to listen: realistic
sounds can be no louder than the short ones they replace and still drown a fight, because they ring several times as long.
So change one sound at a time, and hear it in the game.

## Ready sounds: written and measured

Toneweft keeps measured sounds apart from written ones, as it does with instruments:

- **Written** (`starter.sfx`, `library/sounds/scifi.sfx`): a few `tone` and `noise` lines each, short, light and easy to
  change. Start here.
- **Measured** (`library/sounds/measured.sfx`): rebuilt from recordings, 10 to 90 lines each. They ring several times as
  long, drown a busy fight and can't be cut down to fit one. Only for a game that sounds real, chosen on purpose.

`node_modules/toneweft/starter.sfx` has 23 common game sounds: `click`, `hover`, `confirm`, `back`, `error`,
`hit`, `crit`, `block`, `heal`, `powerup`, `ult`, `coin`, `pickup`, `jump`, `land`, `explode`, `laser`,
`boss`, `victory`, `defeat`, `message`, `alarm`, `drop`. Copy it into your game and change it: replace names, retune
layers or add new blocks. A repeated sound name is an error, so edit or rename a starter block instead of adding another.

`node_modules/toneweft/library/sounds/scifi.sfx` has 12 for science fiction: `blaster`, `heavy-laser`, `charge-up`,
`force-field-hit`, `force-field-up`, `force-field-down`, `teleport`, `scanner`, `computer`, `robot`, `red-alert`,
`sparks`.

`node_modules/toneweft/library/sounds/measured.sfx` has 32 real ones: `pistol`, `shotgun`, `rifle`, `rifle-burst`,
`rail-gun`, `explosion`, `reload`, `sword`, `swing`, `heavy-swing`, `shield-hit`, `arrow`, `ding`, `doorbell`,
`church-bell`, `school-bell`, `cash-register`, `knock`, `door-close`, `airlock`, `footstep`, `footstep-gravel`,
`switch`, `camera`, `tick-tock`, `glass`, `splash`, `thunder`, `wind`, `fire-whoosh`, `ice-crack`, `rock-crumble`. Copy
only the blocks the game needs into its own file: a game keeps every sound of its file in memory.

## Real sounds

A gunshot, a door or breaking glass can't be guessed with a `noise` line or two. A real shot peaks within 10 ms and
takes a second or more to die away, in every band at its own pace, and without that tail it sounds like a toy. So
the sounds in `measured.sfx` are rebuilt from recordings in the public domain:
`band` lines hold the noise and `tone` lines what rings. Each names its source. No recording ships.

Guns and explosions need two things a small recorder misses, as every sound designer adds them: a low falling tone
under the bang (`tone sine 140>50`), and a light `squash`. Squash hard and the tail and any echo come up with the bang:
if a gun sounds echoey, bring the later points of its bands down.

To use one, copy its block. For a sound that isn't there, start from the nearest one. To measure a recording of
your own, see `npm run measure -- effects` in the Toneweft repo
([measured-instruments.md](measured-instruments.md#sound-effects)).

Hear them with `npx toneweft audition node_modules/toneweft/library/sounds`. A bundler can also import the
files as they are, such as `toneweft/starter.sfx` and `toneweft/library/sounds/scifi.sfx`.

## Errors

The parser collects all errors instead of stopping at the first. Every error starts with its line:
`line <n>: <message>`. It reports an unknown keyword, an unknown or duplicate option, a missing
`dur` or `vol`, a layer/`vary`/`limit` before any `sfx`, a sound with no layers, a duplicate name, a type that is not
defined above and an empty file. Out-of-range values are errors too. A game still plays every sound without a mistake.
