# Song format

A song is one plain-text file: a header, optional directives, and one or more note tracks.
`parseSong()` turns it into a `Song`. Errors start with `line <n>: ` and the parser reports as many
as it can at once.

`#` starts a comment (at the start of a line or after whitespace). Blank lines are ignored.

## Header

The header is a list of `key: value` lines before the first `track` line. Every key may appear once.

| Key | Required | Rules |
| --- | --- | --- |
| `title` | yes | Any non-empty text. |
| `composer` | yes | Any non-empty text. |
| `arranger` | no | Any non-empty text. |
| `about` | no | One line of plain text, for a host app to show. |
| `hidden` | no | `true` marks the song as hidden for a host app. |
| `year` | yes | Any non-empty text, for example `1856` or `traditional`. |
| `source` | yes | `public-domain` or `original`. |
| `category` | yes | `carols`, `classics`, or `originals`; metadata for a host app. |
| `style` | yes | One of `synthwave`, `chiptune`, `orchestral`, `techno`, `lofi`, `cinematic`, `altrock`, `ambient`, `studio`. |
| `key` | yes | Any non-empty text, for example `C major`. |
| `tempo` | yes | Number from 20 to 400, quarter notes per minute. |
| `time` | yes | `N/D`, with N an integer 1 to 32 and D one of 1, 2, 4, 8, 16. |
| `pickup` | no | A duration such as `/4` or `/4.`. |
| `loop` | no | `from-to`, two bar numbers with `1 <= from <= to <= the last bar`, for example `9-24`. See [Loop](#loop). |

A bar of `N/D` lasts `N * 3840 / D` ticks. The header time signature applies at the start.

### Loop

`loop: 9-24` makes the song a game cue: bars before the loop (1–8) are the **intro** and play once,
the loop's bars (9–24, inclusive) repeat, and bars after it (25 to the end) are the **ending**,
which a game never plays. A cue may have no intro (`loop: 1-24`) and no ending (the loop reaching the last bar). A pickup bar
is never part of the loop.

`Engine.load()` loops live playback over these bars; `setLoop()` changes or clears it. An offline
render (`renderSong()`) ignores it and plays the song straight through.

`npx toneweft check` prints each cue's parts, layers and the memory it takes in a game, and warns (without
failing) when the loop is over 60 s, the intro or ending over 15 s, the whole song over 90 s, or a
note that starts in the loop still sounds after it ends.

A pickup is a short first bar. Its length is the `pickup` duration, and it must be shorter than a
full bar of the starting time signature.

## Directives

Directives appear before the first track or between tracks. Both forms may share a line:

```text
@bar 5 tempo=90
@bar 7 time=3/4
@bar 9 tempo=90 time=6/8
```

`@bar N` changes a value from bar N onward. `@bars N-M tempo=A..B` ramps the tempo across those
bars. Bars before the first directive use the header values.

## Tracks

Each track starts with a `track` line:

```text
track lead role=lead inst=saw-lead vol=0.7 pan=-0.25
```

- The id after `track` matches `^[a-z0-9-]+$` and is unique.
- `role` is required: `lead`, `lead2`, `counter`, `pad`, `chords`, `bass`, `arp`, or `drums`.
- `inst` is optional. A plain name picks the current style's instrument; `inst.<style>` overrides
  one style; `bank:<id>` picks a bank instrument in every style.
- `layer` is optional and matches `^[a-z][a-z0-9-]*$`, default `base`. Tracks with the same layer
  share a layer fader, which the engine can fade with `setLayerVolume()`.
- `vol` is optional, 0 to 1, default 0.8. `vol.<style>` overrides one style.
- `vol@N=X` and `vol@N-M=A..B` automate the track's level by bar.
- `pan` is optional, -1 to 1, default 0.

Every non-blank line after the `track` line, until the next `track` line, holds that track's notes.
Every track must have the same number of bars.

Pitched roles have ranges:

| Role | Lowest | Highest |
| --- | --- | --- |
| `lead` | C3 | C7 |
| `lead2` | C3 | C7 |
| `counter` | F2 | G6 |
| `pad` | C2 | C6 |
| `chords` | C2 | C6 |
| `bass` | C1 | C4 |
| `arp` | C2 | C7 |

Drum tracks use GM names: `k`, `rim`, `s`, `cl`, `tl`, `h`, `tm`, `oh`, `cr`, `th`, `rd`, `cb` (cowbell).

## Notes and durations

A note is a pitch, optional duration, optional staccato mark, offset, velocity, and tie or bend:

```text
C4/4      F#5/8'      G5/2:120      F5/2~      E5
```

A pitch can carry a cents offset when it is a bend target: `G4+50c` is 50 cents above G4. Cents are
only valid on a bend target; on a plain note they are an error. See
[Ties and bends](#ties-and-bends).

Durations are a slash and a number:

| Duration | Ticks | Duration | Ticks |
| --- | --- | --- | --- |
| `/1` | 3840 | `/8` | 480 |
| `/2` | 1920 | `/16` | 240 |
| `/4` | 960 | `/32` | 120 |
| `/64` | 60 | | |

`.` multiplies by 1.5, `..` by 1.75, and `t` by 2/3.

A note with no duration inherits the last duration written in that track. Every track starts at
`/4`. A `v=NN` token sets velocity for the following notes; `:NN` sets one note. The default is 100.

A `'` after the duration makes the note staccato: it sounds for half its written length.

A `=` after the duration, followed by another duration, sets how long the note rings from its own
start without changing the time it takes in the bar:

```text
C4/8=/2 E4/8=/4. G4/4 r/2
[C4 E4]/4=/1 r/2.
```

`C4/8=/2` takes an eighth of the bar and sounds for a half note, overlapping the notes after it. The
ring uses the same duration syntax as a note (`/1` to `/64`, `.`, `..`, `t`). A ring that is no
longer than the written note changes nothing. A ring cannot combine with staccato, and drums tracks
cannot ring.

In a tie or bend chain, a ring counts from the start of the token that carries it, and the chain
sounds until the latest such ring end:

```text
C4/4~ C4/4=/2 r/2
G4/4^ A4/4=/2 r/2
```

## Micro-timing

A `+N` or `-N` after the duration shifts the start by N ticks. One tick is 1/960 of a quarter note,
and the range is -240 to 240.

```text
k/8+18      s/8-10      [C4 E4 G4]/2+24:88
```

The shift moves the start only; the note still ends at its written end.

## Chords, rests, repeats

Square brackets group notes that start together:

```text
[C4 E4 G4]/2.
[k h]/8
```

`r` is a rest: `r/4`, `r/2`.

Bars are separated by `|` and must add up to the time signature. `%` repeats the previous bar, and
`{ ... }*n` repeats a group of bars, 1 to 64 times; groups can't be nested. `R` alone in a bar is a
whole-bar rest and `R*n` is `n` of them. A repeat that would make a track longer than 9999 bars is an
error.

## Ties and bends

`~` ties a note or chord to the next one, which must have the same pitches:

```text
C4/4~ C4/4~ C4/2
```

`^` bends a note to the next note. The next token must be a note, or a chord of the same written
size when the source is a chord; a rest is an error:

```text
G4/8^ A4/4
G4/8^ A4/8^ G4/4
```

The first note starts, holds through the chain, and glides to each bend pitch. A tie and a bend can
combine: `G4/4~ G4/4^ A4/2` holds G and then bends to A.

A bend target may add or subtract 1 to 99 cents, written right after the octave:

```text
G4/8^ G4+50c/4
B4/8^ C5-25c/4
```

Cents are only allowed on a bend target and on its tie continuations, which must repeat the same
cents.

`^^` is a slow bend: it glides for the whole written duration of the next token, arriving at its
end. `^` glides for `min(0.1 s, half the time to the next bend point)`. The two can be mixed in one
chain:

```text
G4/16^^ A4/4~ A4/4
G4/16^^ A4/8^ G4/8
```

A chord may bend to a chord with the same number of written notes. Voices pair lowest to lowest by
sorted pitch; the target is sorted but not deduplicated, so a unison bend works:

```text
[G4 B4]/8^ [A4 B4]/4
[A4 B4]/8^ [B4 B4]/4
```

The first example bends G4 to A4 while B4 holds. A crossing target such as `[G4 B4]/8^ [C5 F4]/4`
is sorted before pairing, so G4 bends down to F4 and B4 bends up to C5. Cents and `^^` work on
chord bends too. A chord bending to a single note, a single note bending to a chord, and chords of
different sizes are errors.

## Check annotations (comments)

These are comments to the parser. Only `npm run check:songs` and `npm run balance` read them.

A song may declare its chord progression in `# chords:` comment lines: one symbol per bar,
cycling, with `# chords @N:` to change from bar N. `-` means no chord. The supported qualities are
major, `m`, `dim`, `aug`, `sus2`, `sus4`/`sus`, `7`, `maj7`, `m7`, `m7b5`, `dim7`, `6`, `m6`,
`add9`, `madd9`, `9`, `m9`, and `maj9`, with an optional `/` bass note. The song checker uses the
progression to count long notes that start on a beat with a pitch outside the bar's chord.

A deliberate clash or off-chord note can be explained with a line of its own:

```text
# ok @<bar> <track> <note>: <reason>
```

Every counted note whose bar, track id and pitch match counts as explained; one line covers a held
note that clashes with both the pad and the bass. The song checker prints these as
`(+N explained)` and lists them with `ok: <reason>`, never as a failure. With `--detail`, an
`# ok` line that matches nothing is listed as `unused ok @<bar> <track> <note>`.

A deliberate balance exception is written in the song as:

```text
# balance-ok [@<from>-<to>|@<bar>] <track>: <reason>
```

`@<from>-<to>` covers those bars, `@<bar>` one bar, and no `@` the whole song. The balance check
prints the flag under `Explained (balance-ok):` with its reason instead of under `Flags:`, does not
count against `BALANCE_STRICT`, and gives no volume suggestion for it.

## Example

```text
title: Example
composer: SZ
year: 2026
source: original
category: originals
style: synthwave
key: C major
tempo: 112
time: 4/4

track lead role=lead
| C5/4 E5/4 G5/2 | F5/4 E5/4 C5/2 |

track bass role=bass
| C2/4 r/4 C2/4 r/4 | F2/4 r/4 G2/4 r/4 |

track drums role=drums
| [k h]/8 h/8 h/8 h/8 [s h]/8 h/8 h/8 h/8 |
| [k h]/8 h/8 h/8 h/8 [s h]/8 h/8 h/8 h/8 |
```
