# Composing a song

> What Drumline Radio's 77 songs taught: experience to draw on, not rules to follow. It helps with a game's songs too. Examples name the radio's songs, whose
> files and scripts are in [its repo](https://github.com/Old-GenS/drumline-radio) under `src/songs` and `tools/arranger`.
> A game keeps its own in `public/music` and `tools/songs`. The short version is
> [the skill's](../skills/toneweft/references/composing.md).

How to write a song that sounds good in this app, and what to check before committing it. For the
notation itself, see [song-format.md](song-format.md); for the instruments, see [sound.md](sound.md).
This file holds the lessons from earlier songs, so a new song doesn't repeat their mistakes.
To ask another model for a song, fill in the template in [song-prompt.md](song-prompt.md).

## Before writing

- **Listen to (read) the songs in the same style first,** and make the new one different on paper:
  key, tempo, form, drum feel, the lead instrument and the lineup, the build-up shape (the order in
  which parts enter and the sections grow), and the melody's motion (the share of steps and leaps
  that `npx toneweft check <song>.song --detail` prints). Print the originals' basics with:

  ```bash
  grep -l "^category: originals" src/songs/*.song | xargs grep -E "^(style|key|tempo):"
  ```

  Shortwave first came out with Third Rail's key, tempo, 64-bar form, boom-bap drums and nearly the
  same hook chords, and had to be reworked. Two songs in one style should not be twins. A style's
  role defaults give every song in it the same sound, so a new song picks at least its lead and one
  other main part from outside what its style-mates use: run `npx toneweft check <song folder> --siblings <style>`
  to see each song's kit, bass, lead and parts, then choose with `inst=` or `inst=bank:`.
- **A singable melody is mostly stepwise,** with a leap saved for emphasis (a phrase's high point,
  or its turn). Melodies built from chord tones alone come out leap-heavy and sound alike; let
  passing notes on the off-beats carry the line between the chord tones.
- **Pick a form that fits the idea,** not a default verse/hook/verse/hook. A song can be a loop
  (Last Stop), a club track with drops (Night Shift), or a classical form (Lantern Ward). Then pick
  how to build it (below).
- **The user's taste so far:** simpler and grittier over jazzy in Lo-fi; character over realism;
  bass parts that still hit hard when the song is remixed into Techno.

## Pick how to build it

A song is built one of three ways. Which one is a practical choice, not a musical one: all three
produce the same kind of `.song` file, and every musical decision is yours in each. Go down this
list and take the first that fits.

1. **Its own script (the default).** Write `tools/arranger/<song>.mjs`, a script that writes
   `src/songs/<song>.song`. Use it for every new song unless 2 or 3 below clearly fits better. A
   script states the chords once, builds each repeated section from one definition, and can be
   reworked later by changing one line instead of every copy. Half the originals are built this
   way (Night Shift, Riverfront, Sunliner, Velvet Freeway, Night Bus Home and more).
   - Start the file from `toneweft/compose`, which does the plumbing: note names, chord
     symbols, writing bars and sections, saving the file. `tools/README.md` lists what it has.
   - Write every musical choice fresh in your script: melody, chords, voicings, grooves, drum and
     stab patterns, velocities. Read two or three existing scripts to see how one is laid out, but
     never copy one as a starting point; that is how one song's hook and groove end up in the next.
   - If your script needs a plumbing helper that another script already has, move it into
     `toneweft/compose` in the same change, as AGENTS.md says. Never move musical choices there.
     `npx toneweft scripts <script folder>` lists any helper you copied (see "Before committing").
   - Add the script to `tests/drift.test.ts` and give it a paragraph in `tools/README.md`. Edit
     the script and regenerate, never the generated `.song` file.
2. **A recipe for the shared arranger,** in `tools/arranger/songs.mjs`. Only for a public-domain
   tune whose melody, chords and form the arranger already handles, like the short classics. (The
   carols started as recipes and sounded alike, so each now has its own script.) `arrangeForm()` adds verse/chorus/breakdown shape; see
   [tools/README.md](../tools/README.md).
3. **A hand-written `.song` file.** Only when a script would be overkill: a short or
   through-composed piece with no repeated sections.

Say in the song's first comment and in its [model-notes.md](https://github.com/Old-GenS/drumline-radio/blob/main/docs/model-notes.md) entry which way it was
built, and why if it is not a script.

## Writing the parts

- **Write the chord progression once,** as a comment at the top of the song or as a constant in its
  script, and make every pitched part follow it bar by bar. Lantern Ward's harp and bells first
  repeated a 2-bar `{ Dm | Bb }*4` loop over an 8-bar progression, so they played Bb major against
  the strings' A major at every cadence. A repeat that is shorter than the progression is the usual
  cause of wrong notes. A hand-written song should declare the progression as `# chords:` comment
  lines: one symbol per bar, cycling, `# chords @N:` to change from bar N, and `-` for no chord.
  `npx toneweft check <song folder>` then also counts long on-beat notes outside the bar's chord ("off-chord").
  Like clashes, that is a report: a held 9th or a suspension is fine if the chord symbol says so
  (`Dm9`, `Asus4`) or the commit explains it.
- **Bar lengths outside 4/4.** A whole note is 3840 ticks, so a bar of time `n/d` is `3840 * n / d`
  ticks. A 3/4 bar is 2880 ticks, filled by `/2.` (a dotted half), while `/2` is only two beats. A
  6/8 bar is also 2880 ticks, felt as two dotted quarters (`/4.` each), and 12/8 is 5760. In a
  script, pass `barTicks` to `sectionBuilder` so a wrong-length bar fails with its bar number.
- **Repeated sections are copies.** In a hand-written song, a change to the hook has to be made in
  every copy of it. That is the main reason a song with repeats is built as a script (see
  "Pick how to build it").
- **Give each part its own register and rhythm.** Lead on top, chords in the middle, bass at the
  bottom; a counter-line answers the lead in its gaps instead of doubling it.
- **Use micro-timing for feel, sparingly** (see [song-format.md](song-format.md#micro-timing)).
  What has worked: snare or rim dragged +10 to +30 ticks, off-beat hats -6 to -8, a lead or guitar
  +10 to +20 behind the beat, chord stabs +25. Some songs stay on the grid on purpose (Night Shift,
  Save Point). Vary it: a whole part pushed late by the same amount is just a delay, not
  feel (Wayfarer's Rest's first version pushed every phrase start +8 to +14). An early offset (-N)
  on a bar's first note starts it under the previous bar's pad or bass, which may still be holding
  the old chord, so the clash check can flag it even when the written harmony is clean (Dusk Over
  Dunmere's first run had 9 such clashes). Make those first notes late instead.
- **Keep the pad open when the melody holds colour tones.** A pad on just the root and fifth, with
  the arp or chords spelling the full triad, leaves room for a held 9th, 4th, or 6th in the lead
  without a half-step clash against a pad third. Dusk Over Dunmere uses this to keep long melody
  notes clash-free.
- **Move a track for a section, not just its notes.** `v=NN` changes note velocity, which is right
  for phrase-level accents and also changes velocity-sensitive timbre. For a clean level move, use
  `vol@`: `vol@9=0.55 vol@33=1` drops a track through the verse and brings it back for the chorus,
  and `vol@61-64=1..0` fades it out. These multiply the track's `vol`/`vol.<style>`, so remixes keep
  their balance. Ramps are also the only way to swell or fade a held note.

## Picking instruments

Each style maps every role to a patch ([sound.md](sound.md) has the tables). Choose the lead's
patch on purpose rather than taking the default. Every patch lives once in the instrument bank,
`src/audio/instruments.ts`, grouped into leads, keys, pads, basses, and kits, and a track can pick
one in two ways:

- **`inst=<name>`** picks the current style's instrument of that name. When the song is remixed
  into a style without it, the track falls back to that style's patch for its role. Prefer this:
  each style keeps its own sound.
- **`inst=bank:<id>`** picks a bank instrument in every style, so the part sounds the same in every
  remix, except where a style swaps it (the vox lead plays the lead in Alt rock, Orchestral and
  Cinematic). Use it only when that sound is the point of the part, for example a signature lead. If
  every song reaches for the same favourite this way, the styles start to sound alike.

A song whose home style is Studio can use any bank instrument with plain `inst=`, and its remixes
still change sound with each style. That makes Studio the place for a song that mixes instruments
from several styles; give each track the role it plays, since remixes fall back to it.

Read the bank before picking: every patch in `src/audio/instruments.ts` has a one-line comment saying
what it is for, and many are in no style's role map, so a song only gets them by asking. Among them:
choirs (`choir-aah`, `choir-ooh`), a wordless vocal lead (`vox-lead`), `oboe`, `tubular-bells`
(as `fm-bells`), `pizzicato`, `nylon-guitar`, and `dx-bass`. Orchestral also reaches `oboe`, `tubular-bells`, and
`pizzicato` by plain `inst=`.

A new instrument goes into the bank under a new unique id (see
[sound.md](sound.md#adding-a-patch-or-a-style)). The bank is in Toneweft, so add it there and measure
it with Toneweft's `npx toneweft timbre` before a song depends on it; a song here can use it once a Toneweft
version with it is published and installed here. `npx toneweft timbre` (below) measures the patches of the
installed version.

- **The flute problem.** A held, smooth tone with few harmonics and slow wobble, in a lead's
  register (about G4 to E5), sounds like a flute whatever it was meant to be. Lo-fi is prone to it:
  its patches are dark and its master chain cuts the highs. The user has flagged the old `soft-lead`
  (now a formant muted trumpet) and a first version of `radio-lead` for this. Fixes that work: a
  plucked envelope (a hard attack that decays), real buzz from drive or a pulse wave, no vibrato, or
  a lower octave (Last Stop's upright bass).
- **Measure a lead before using it:**

  ```bash
  npx toneweft timbre lofi soft-lead,radio-lead,dusty-sample
  ```

  It prints how many harmonics sit within 30 dB of the loudest. One to three, with a centroid near
  the fundamental, is a near-sine; a lead that cuts through has eight or more (`saw-lead` 8,
  `radio-lead` 17). The Lo-fi lead (`soft-lead`) is now a formant muted trumpet, and its counter
  (`soft-flute`, playing `woodwind`) is the breathy flute.
- **Lo-fi notes:** `round-bass` reads as rounded and jazzy, so it suits a walking line more than a
  boom-bap one. `tine-keys` plays both lead2 and chords, so a tine-keys lead blurs into the chords.
  The extras are `dusty-sample` (a chopped-record lead), `upright-bass` (a plucked string bass, an octave below
  the written note) and `radio-lead` (a buzzy plucked lead).
- **Low notes:** an oscillator below 30 Hz is skipped, so a patch's sub-octave layer drops out under
  very low notes. Check a low bass line in every style it might be remixed into, Techno above all.

## Before you hand it over

- `npx toneweft compose <script> <song folder> --watch` rebuilds the song and checks it on every save.
- `npx toneweft check <song>.song` says what is broken, and which notes clash or sit outside the chord. Read those for slips, such as a
  repeat shorter than the chords. Keep the ones you like.
- `--detail` has how loud each part plays while it plays. What the radio learned with it: a counter-line shares the lead's range and is masked
  sooner than a bright arp or stab, which cuts through far under the lead; a bass as loud as the drums sounds boomy and hides the
  chords; patches differ by 30 LU, so a first `vol=` from [patch-levels.md](patch-levels.md) saves guessing.
- `npx toneweft check <song folder> --siblings <style>` shows whether it is a twin of another song.
- Someone listens, and decides.

## Credits

- `composer:` names who wrote it, the user last. Credit yourself by your own model name, not by a
  name copied from another song or from this file: `<your model> & SZ` for a song you wrote, or
  `<first model>, <second model> & SZ` when one model wrote the first version and another reworked
  it. Every name in angle brackets here is a placeholder: replace it, brackets and all, with the
  real name of the model doing the work, so the line reads like `Some Model 2 & SZ`. Never write
  `<` or `>` in a credit. If you are not sure of your exact name, look for the model id your harness
  gives you (an environment variable such as `PI_MODEL`, or the run's config) and use that; only if
  you find nothing, write your best guess and say in your report that you were not sure. Most songs
  here say Claude because Claude wrote them; that is not a template.
- Write the exact model, family and version (`<family> <version> & SZ`). The app shows only the
  family (`<family> & SZ`): it drops everything from the first token with a version number in it.
  That is a rule, not a list, so a model released tomorrow needs no code change — and no test
  fails if you write one it has never seen.
- Public-domain pieces keep the real composer and add an arranger line in the same form, such as
  `arranger: Claude & SZ`.
- Start the file with a comment that says what the song is, who wrote it (the same names as
  `composer:`), and how it is built, and give it an `about:` line for the song card.
