# Measured instruments

Toneweft ships no samples (see AGENTS.md). For acoustic instruments whose notes are struck or
plucked and then ring and fade, it does the next best thing: free recordings of the real instrument
are measured once, and only the measurements ship, as a table of numbers per note. The engine
rebuilds every note from those numbers by additive synthesis. The recordings are downloaded for
analysis and never committed or shipped.

**Measured patches in the bank (21):** `guitar`, `fuzz-lead`, `grand-piano`, `clean-guitar`, `shimmer-guitar`, `acoustic-guitar`, `crunch-guitar`, `fm-rhodes`, `fm-bells`, `music-box`, `celesta`, `glockenspiel`, `marimba`, `vibraphone`, `xylophone`, `concert-harp`, `pizzicato`, `nylon-guitar`, `guitar-wall`, `pick-bass`, `string-bass`.

Measured is the heavy path. A measured note runs up to 24 partials (`LIVE_PARTIALS`), or up to 36
when the first 6 partials split across 3 unison strings (`LIVE_UNISON_PARTIALS` × `pianoStrings`),
each with its own sine and two fading stages, versus 1–5 native oscillators for a synth patch. The
per-track voice bank removes the per-note node overhead, not that per-partial arithmetic. Ask with
`patch.source` / `isMeasured(patch)`, budget with `patchLoad(patch, midi, velocity)`, and report a
song with `npx toneweft check <song> --detail` (mean and peak concurrent oscillators/partials, measured
tracks, per-track load). The `source` column in
[patch-levels.md](patch-levels.md) lists every bank patch's measured/synth/drums source.

| Bank id | Instrument | Measured from | Licence | Match |
|---|---|---|---|---|
| `grand-piano` | Grand piano | Salamander Grand Piano V3 (Yamaha C5, close-miked) | CC BY 3.0 | 3.5 dB |
| `marimba` | Marimba | University of Iowa, yarn mallets | Free, no restrictions | 2.1 dB |
| `vibraphone` | Vibraphone | University of Iowa, sustain | Free, no restrictions | 1.5 dB |
| `xylophone` | Xylophone (sounds an octave up) | University of Iowa, hard rubber mallets | Free, no restrictions | 2.2 dB |
| `glockenspiel` | Glockenspiel (sounds an octave up) | University of Iowa, plastic mallets | Free, no restrictions | 1.7 dB |
| `nylon-guitar` | Classical guitar (sounds an octave down) | University of Iowa, Raimundo 118, anechoic | Free, no restrictions | 2.8 dB |
| `concert-harp` | Concert harp | VCSL Concert Harp | CC0 | 5.0 dB |
| `fm-bells` | Tubular bells | VCSL Tubular Bells 2 | CC0 | 3.3 dB |
| `pizzicato` | Pizzicato strings (cello below D4, violin from D4) | University of Iowa, anechoic | Free, no restrictions | 5.5 dB |
| `string-bass` | Double bass, plucked (sounds an octave down) | University of Iowa, anechoic | Free, no restrictions | 3.8 dB |

**Match** is the median, over all measured notes, of how far a rebuilt note's partial levels are
from its recording over the first four seconds (averaged over beating). Under about 3 dB is close.
It says nothing about the attack, so listening decides; every instrument above replaced its earlier
patch only after it won a side-by-side listening test. The bank ids are the old patches' ids, so
songs and styles that used them picked up the new sound. `fm-bells` keeps its id although it is no
longer an FM sound.

`examples/listen/` holds only the listening tests still waiting for a verdict; a song is removed once
its test is decided.

Added on 2026-12-11 without a side-by-side listening test, at the owner's call (they play the same
live way as the instruments above): `acoustic-guitar` (Martin HD28 steel-string by Jeff Learman,
Discord SFZ GM Bank, CC0, 5.0 dB), `clean-guitar` and `shimmer-guitar` (Karoryfer Emilyguitar,
recorded direct, CC0, 6.8 dB), `crunch-guitar`, `guitar`, `fuzz-lead` and `guitar-wall` (that clean
electric through each patch's own drive and filter), `pick-bass` (Karoryfer Growlybass, CC0,
4.3 dB), `fm-rhodes` (jRhodes GM subset by Jeff Learman, CC0, 2.0 dB; it keeps its id like
`fm-bells`), `music-box` (derived from the glockenspiel with `npm run measure -- derive`; no usable
recording), and the new `celesta` (stamperadam's celeste via Sonatina, CC0, 1.3 dB; sounds an
octave up). `node tools/measure/fetch-github.mjs <instrument> <dir>` fetches the recorded sets.

`muted-pluck`, a muted electric guitar, replaced a plain triangle wave on 2026-12-31 (Karoryfer Black And Green Guitars, CC0,
6.7 dB). It is measured from the short stopped notes of the Gretsch, one take at every fret, because no free
set of palm mutes at many pitches was found. The recorded string holds for about 0.13 s and is then stopped; the model fades
smoothly instead, as a palm-muted string does, and both are about 25 dB down after 0.18 s. The recorded
notes start with a peak 10 to 19 dB over their body, so the sharp attack is the guitar's own.
Its filter is there because the rebuilt partials all start in step and made a sharp corner in every cycle, a buzz the
recording does not have.

The Emilyguitar has flatwound strings and was recorded direct, so it measures mellow. Brightened
derived versions (`--tilt 12 --decay-tilt 30`, then `--tilt 6 --decay-tilt 8`) gave the clean,
shimmer, crunch and wall guitars more bite but put an audible tick on held notes (Exit Sign's third
note). The tick was a measuring error, not the brightening: the old `analyze` stored a partial's
level as its decay line extrapolated back to the strike, and with the noise floor at zero (the take
is padded with digital silence) partial 29 of the soft Eb4, hiss at about -116 dB in the recording,
was stored at 0.275 of the loudest partial: a 9 kHz tone at each strike, faint in the plain model
and loud once brightened. The same fault put stray partials in the electric bass (louder than the
fundamental on some notes), pizzicato, double bass, nylon guitar, harp and piano. Every model was
re-measured after the fix (2026-12-11; see "Measuring" below), and `tests/measured-models.test.ts`
fails on a partial more than 20 dB above its neighbours. The four guitars use
the plain `clean-electric-guitar` model again, with filters that open on each pick. `pick-bass` uses
`bright-electric-bass` (`--tilt 6 --decay-tilt 15 --hammer 1.5`) with the old pick bass's sine an
octave below and its darkening filter. `music-box` is derived with `--tilt -6 --partials 2 --hammer
0.3`: brighter versions had attacks 9-11 dB above the old patch. Each was compared with the patch it
replaced in radio songs (per-track playing loudness and peak) and its gain set so its loudness
matches. After the re-measure, patches whose loudness moved 2 LU or more (clean and shimmer guitar,
celesta, xylophone, harp) had their gains set back to their earlier loudness.

Live voices start every gain at 0. A Web Audio gain starts at 1, and when a note began between two
samples the oscillators' first sample passed at that level: a one-sample spike, heard as a click on
some notes of every measured instrument (2026-12-11). The knock also rises over 1.5 ms, and no
partial falls faster than `LIVE_MIN_DECAY` (40 ms).

## Sound effects

The same idea works for noises. `npm run measure -- effects <folder> [sound ...]` downloads the recordings listed in
`tools/measure/effects.ts` and writes each sound's layers into its `.sfx` file, keeping its `vary` and `limit`:

1. `findRings()` finds the pure tones that ring on after the strike, for a bell or a sword: pitch, level and decay.
2. The rest goes through eighteen half-octave bands, and each band's level over time becomes a few points, placed
   where they are most heard.
3. The points are corrected until the sound they make measures like the recording. `src/sfx/band.ts` holds the one
   noise and filter that both the tool and the player use, so what is fitted is what is heard.

4. A gun or an explosion (`bang`) is then finished the way they are made for games, because a true copy of a
   recording was heard as thin, and the same copy squashed as echoey and compressed:
   - **Weight:** more level around 100 to 600 Hz and a falling low tone. The recorded pistol had 10 to 15 dB less between
     60 and 250 Hz than gun sounds made for games.
   - **One smooth fall:** no band may rise again after its peak, and the whole follows a set fall (`fall`). Six such game
     sounds came back up by 0 to 4 dB after the bang; the recording's echo off its surroundings came back by 7 to 10.
   - **A light `squash`**, 7 dB over the sound's loudness, with the fall corrected after it.

A recording without the part people listen for can borrow it: `bell` rings the tones of another source over a sound, as
the cash register does with the service bell.

A sound of many small pieces (`shards`), such as breaking glass, has its short tones picked out one by one, each with its
own moment, before the bands are measured. With the bands alone, glass was heard as noise. `pieces` lays several cuts of
one recording over each other first: a splash with its gap closed, or one dropped stone made into a crumbling wall.

It prints how far each result is from its recording: the average difference over all bands and 10 ms steps. The 25
sounds are 2 to 5 dB off, before step 4, about like the instruments above. The hand-written ones they replaced were 7 to 21 dB off. The
number can't tell a ring from a hiss, so listen too: `drop` stayed hand-written because bands can't make its rising
pitch.

To add one, find a recording in the public domain (CC0) with a clean start and little background, add it to the list
with its clip number, its author and the seconds to use, and run the tool. FSD50K gives each Freesound clip's own
licence. Prefer recordings whose uploader says how they made them.

The method follows published work: [NoiseBandNet](https://arxiv.org/abs/2307.08007) rebuilds footsteps, thunder, knocking
and metal from filtered noise bands.

## Names

Until 0.4.0 the models were all called pianos, though most are not: `PianoModel`, the `piano:`
patch field, `MARIMBA_PIANO`, `npm run piano`, `tools/piano/`. They are now `MeasuredModel`,
`measured:`, `MARIMBA_MODEL`, `npm run measure` and `tools/measure/`. The old exported names and
the `piano:` field still work, deprecated. `DEFAULT_PIANO` and `pianoStrings` keep their names:
they are about the piano.

## How a note is made

`src/audio/measured.ts` renders each note by additive synthesis:

- **Partials.** For a string (piano, guitar, harp), partial n sounds at n · f0 · √(1 + B·n²): a
  stiff string's overtones sit slightly above whole multiples of the fundamental. B
  (inharmonicity) is small in the low tenor and grows steeply into the treble; this stretch is most
  of what makes a piano sound like a piano. A struck bar or tube (mallets, bells) instead stores each
  partial's measured frequency ratio (`ratios` on the anchor), because its modes sit wherever its
  shape puts them (a marimba bar's near 1×, 4× and 10×).
- **Two-stage decay per partial.** Each partial fades fast at first, then much more slowly. High
  partials die sooner, so the tone darkens as it rings.
- **Unison strings (piano only).** One string in the low bass, two above it, three from the tenor
  up, slightly detuned. They start in phase (one hammer hits them all) and drift apart: the slow
  shimmer. The outer strings are kept quiet (`OUTER_STRING_LEVEL`, 0.15 of the main string): equal
  strings cancel completely at every beat, and measured pianos beat far more shallowly. Models with
  `unison: false` (guitar, harp, mallets, bells) play one body per note, with no beating.
- **Hammer or mallet knock.** A short burst of low-passed noise at the strike, hand-set (see Limits).
- **Velocity changes the tone.** Anchors are stored at up to three velocities (40, 80, 115); harder
  notes have more upper partials. Loudness still comes from the engine's velocity gain.

A `MeasuredModel` holds anchor notes, usually every third semitone; every other note and velocity is
interpolated. In a patch, `measured: { level: 1, model }` plays a model (`measured: { level: 1 }` plays
the hand-set `DEFAULT_PIANO`), and `octave` shifts it for instruments written away from where they sound
(`xylophone` and `glockenspiel` +1, `nylon-guitar` −1).

## How a note plays: the voice bank

Measured notes in `Engine` play through one AudioWorklet node per measured track,
`toneweft-measured-bank` (`src/audio/measured-worklet.ts`). One persistent processor holds every
note that track plays, so a song builds no per-note nodes: the main thread sends a note's start and
stop (live) or puts the whole offline schedule in the node's `processorOptions` (an offline render
starts before port messages are reliably delivered). Each voice builds its note from the model's
numbers inside the processor:

- the strongest 24 partials (`LIVE_PARTIALS`), each a sine with an early and a late fading stage,
  after a 2 ms rise;
- the detuned unison strings on the strongest few partials of a piano note;
- the knock: seeded noise through a one-pole low-pass, rising over 1.5 ms;
- the amp envelope (attack, decay/sustain, release), cut fade, pitch bends/vibrato and the patch's
  lowpass filter with its per-note frequency envelope.

A partial (and the knock) is dropped once its level through the amp envelope is below -60 dB of the
note's peak, and a voice stops when nothing is left. Patches that need a drive stage or native
sources mixed in (the guitar leads, crunch and wall guitars, pick-bass) still play through the
single-note worklet `toneweft-measured-note`, one node per note; direct `playSynth()` calls on an
`OfflineAudioContext` use that path too.

Per pitch and velocity step the engine keeps only the small list of partial settings
(`measuredVoice`), which becomes the bank's plan. Nothing is rendered ahead in
JavaScript and no audio is cached. Its 50 ms peak estimate rotates a unit vector per partial instead
of calling `Math.sin` per sample. Live notes match the rendered ones (`measuredSamples`, still used
by the measuring tools) within about 0–2 dB of partial level on most notes.

**Secure pages only.** Browsers offer `audioWorklet` only on HTTPS or `localhost`. Without it (a
dev server opened over plain `http://` on the LAN, an old browser), and for notes booked before the
worklet module has loaded, notes fall back to the oscillator path: one oscillator per partial with
two gain stages, plus filtered noise for the knock. It sounds the same and costs far more CPU. When
the worklet can't be used at all, the engine logs one console warning per page. To audition on a
phone, serve a secure page with `npx toneweft audition <dir> --host --https`.
`await engine.ready()` before `play()` so the first notes use the worklet; `renderSong()` and
`toneweft bake` await it.

**Why.** The oscillator path made about 70 Web Audio nodes per note. A slow pedalled piece stacked
hundreds of them (Clair de Lune: 621 oscillators at once), more than a phone's audio thread renders
in time, heard as crackles on Android. One node per note renders a dense piano score 7.6 times
faster with the same sound (levels within 0.02 dB, difference 53 dB down); the per-track voice bank
then removes that per-note node's cost too (node setup, message port, keep-alive source and the
native envelope/filter chain).

**Budget.** Every synth note, measured or not, counts against a shared budget of 200 sounding
sources (`OSCILLATOR_BUDGET` in `src/audio/voices.ts`). Past it the quietest older notes fade out
first; notes that start together are never cut, and drums are not counted. A measured note counts
its live partials (up to 24–36), so five measured tracks can mean ~96 oscillators on average and a
peak around 150 without reaching 200; `patchLoad` and `toneweft check <song> --detail` show that load before it
becomes crackle on a slow or DPC-heavy machine.

**Checks.** `npm run check:measured-cpu` renders a dense piano score both ways and fails unless the
worklet is at least 3 times faster and matches the oscillator path. `npm run check:clicks` plays
every measured patch through the worklet and fails on any click.

**History.** Until 2026-12-11 notes were rendered to buffers in JavaScript, which could make notes
late at the start of a song or on slow devices and kept every rendered note in memory. From then to
2026-12-12 (0.6.3) they played through the oscillator path. From 2026-12-17 the Engine plays
bankable measured patches through the per-track voice bank.

## The instruments

### Grand piano

`grand-piano` uses `SALAMANDER_MODEL`, measured in piano mode from layers 5, 10 and 15 of the
Salamander Grand Piano V3. The first measured piano came from the University of Iowa piano
recordings (Steinway B, 4.0 dB). It rang with a bell-like tail on some notes, which turned out to be
the Iowa recording room plus the style's own reverb (see "Listening notes"); the close-miked
Salamander did not, won the listening test, and the Iowa model was removed from the library.
`node tools/measure/fetch-standin.mjs` and `analyze` can still rebuild it.

### Mallets

`marimba`, `vibraphone`, `xylophone` and `glockenspiel` are measured in modal mode from the Iowa
recordings, chromatic at three dynamics, and thinned to every third note. The glockenspiel replaced
an FM patch of the same id and, like it, sounds an octave above the written note; the xylophone does
too, as in standard notation.

### Classical guitar

`nylon-guitar` is measured in string mode (a stiff string, one string per note) from the Iowa
recordings, one string per octave so no note repeats: the low E string for E2–B2, A for C3–B3, G for
C4–B4 and high E for C5–B5. It replaced a plucked-string (Karplus-Strong) patch of the same id.

The recorded notes ring very unevenly: in one take, A3 fades in 0.4 s and E♭3 rings for 10 s
(G3–B3 sit at the A string's 10th–14th frets, which damp fast). After thinning, the notes that
happened to be kept set the ring for their whole neighbourhood, and listening found some notes
ringing far longer than the ones next to them. So the guitar is analysed with `--smooth-decays 6`:
each partial's decay times are the median over the notes of its take within six semitones, before
thinning. The worst jump in ring (level at 1.5 s) between neighbouring notes went from 29 dB to
7 dB, with the median note's match unchanged.

### Concert harp

`concert-harp` is measured in string mode from the VCSL Concert Harp: 23 notes a third apart, E1 to
F7, at f and (mostly) mf. Its match is the weakest (5.0 dB): 16 of 45 anchors, mostly in the top
octave, were left out and come from their neighbours.

### Plucked strings and double bass

`pizzicato` and `string-bass` are measured in string mode from the Iowa pizzicato recordings
with `--in-tune --step 3 --smooth-decays 6`. Both won a listening test against the earlier
plucked-string synth patches (2026-12-10) and took over their ids. A first try failed (125
wrong-pitch warnings; every bass note about 20 dB off) and was fixed in the tools:

- **The score compared silence.** It compared at 1–4 s, after a pluck has died. It now compares
  only the moments while the recording still sounds (within 45 dB of its start), with earlier
  moments added; for a note that fades within 0.6 s it uses moments from 20 ms to 0.6 s. With the
  old score, the model build had left out 113 of 120 bass notes.
- **The cello is tuned about 50 cents flat, and its intonation wanders ±50 cents note to note.**
  The pitch-guided splitter looked only ±35 cents around each harmonic, missed the notes and shifted
  every later label. It now tries overall tuning offsets of 0, ±25 and ±50 cents, and skipping a
  strong strike costs the alignment, so a real pluck cannot be skipped for being out of tune.
- **Edited, joined files.** The fetch script records where each Iowa file starts in the joined
  take, and the analysis can split one file at a time, and split edited files (exact digital
  silence between notes) at the silences. It tries each way of splitting a take and keeps the one
  whose notes sit closest to their written pitch.
- **Short notes, short windows.** A note that fades within 0.6 s is tracked with a window of about
  a third of its length (at least three cycles of its pitch) and 5 ms hops.
- **`--in-tune`** pins every note to equal temperament, so the player's intonation is not copied
  into the instrument, and keeps notes up to 150 cents off instead of leaving them out.

None of this changes a ringing note's analysis: the guitar re-analyses to the same splits and a
2.5 dB match (the shipped models were not regenerated).

### Tubular bells

`fm-bells` is measured in modal mode from the VCSL Tubular Bells 2: 11 notes, C4 to F5, at two
strengths. Tubular bells have almost no energy at the written note: their partials sit near 2×, 3×,
4× and 5.4× it, and the ear hears a virtual pitch. So in modal mode a note whose peak at the written
frequency is more than 30 dB under its loudest partial is measured against the written note
(`cents` 0), without a fundamental of its own.

## Measuring an instrument

```bash
npm run measure -- notes                          # the piano note list to play
npm run measure -- analyze <dir> --name <id>      # measure takes, write src/audio/measured-models/<id>.ts
npm run measure -- analyze <dir> --name <id> --mode string  # single strings: stiff string, no beating
npm run measure -- analyze <dir> --name <id> --mode modal   # struck bars and tubes: measured ratios
npm run measure -- analyze <dir> --name <id> --step 3       # keep every third measured anchor
npm run measure -- analyze <dir> --name <id> --smooth-decays 6  # even out uneven ring times first
npm run measure -- analyze <dir> --name <id> --in-tune     # equal temperament instead of measured tuning
npm run measure -- thin <model-file> [--step 3] [--name <id>] [--out <file>]  # thin a generated model
npm run measure -- derive <model-file> --name <id> --as "<instrument>" [--tilt dB] [--decay x] [--decay-tilt dB] [--stiffness x] [--hammer x] [--partials n] [--ratios a,b,c]  # a related instrument from a measured one
npm run measure -- compare <dir>                  # listen: recording vs rebuilt vs hand vs shipped patch
npm run audition -- examples/listen             # the listening tests still to decide
node tools/measure/fetch-standin.mjs <dir>        # Iowa piano as three takes (needs ffmpeg)
node tools/measure/fetch-salamander.mjs <dir>     # Salamander Grand Piano V3 as three takes
node tools/measure/fetch-iowa-mallets.mjs <instrument> <dir>  # one Iowa mallet set as three takes
node tools/measure/fetch-iowa-guitar.mjs <dir>    # Iowa nylon-string guitar as three takes
node tools/measure/fetch-iowa-strings.mjs <pizzicato|double-bass> <dir>  # Iowa pizzicato as three takes
node tools/measure/fetch-vcsl.mjs <concert-harp|tubular-bells> <dir>  # a VCSL set (CC0) as takes
```

Keep recordings in `recordings/`, which is git-ignored.

1. **Get the takes:** `soft.wav`, `medium.wav` and `hard.wav` in one folder, each a long recording of
   single notes played low to high, from a fetch script or recorded yourself (checklist below). A
   take may be missing. If a take does not hold the full piano note list, `<dir>/takes.json` lists
   the notes it does hold (`{"soft": ["C1", "Eb1", …]}`); the fetch scripts write it.
2. **Analyse.** `analyze` splits each take into notes. It tries pitch-guided splitting over the
   whole take (`splitGuided`: the strikes whose pitches match the note list, at the best of several
   overall tunings), one joined file at a time when `takes.json` lists the files (`groups` and
   `starts`), and splitting at exact digital silences (edited sample sets), and keeps the split whose
   notes sit closest to their written pitch. It
   measures each note in the mode given (`piano`, `string` or `modal`), removes the instrument's
   overall tuning offset, smooths stiffness and tuning along the range, leaves out any note that
   sounds like another pitch or rebuilds more than 10 dB off (its neighbours stand in), and writes
   the model and `<dir>/analysis.json`. It prints a table per note: tuning, stiffness, partials
   measured, decay and match, with warnings. A partial's stored level is its fitted decay at the
   strike, but never more than its loudest measured level. The noise floor is at least 80 dB under
   the note's loudest partial, so digital silence in a take cannot switch it off.
   `tests/measured-models.test.ts` fails on a lone partial more than 20 dB above its neighbours, and
   a generated model's header holds the exact `analyze` command that made it.
3. **Listen.** `compare` plays each recording against its rebuild; a listening song in
   `examples/listen/` plays the instrument in music, next to the patch it would replace.
4. **Ship** by pointing a bank patch at the model in `src/audio/instruments.ts`, matching its level
   (`npm run levels`), and rerunning `npm run patch-levels -- --write`.

Only the generated model files are committed; do not edit them by hand, re-run the analysis.

**Derived models.** An instrument with no usable recording, but which works like one that was
measured, can start from that model: `derive` keeps every note's measured shape (each partial's
level and decay, across the range and velocities) and applies a few physical adjustments. `--tilt`
adds dB per octave of partial number (brighter), `--decay` scales ring times, `--decay-tilt` makes
upper partials die sooner, `--stiffness` scales inharmonicity, `--hammer` the knock, `--partials`
keeps fewer partials, and `--ratios` replaces a bar's or bell's mode ratios. The settings go into
the model's header and source. A real recording of the instrument beats a derived model; a derived
model is for filling gaps, and it replaces a patch only after a listening test like any other.

## Recording your own (optional)

The free sets above cover the instruments so far; recording is only worth it for an instrument's own
character, or where no free set exists.

- **Mic:** a clip-on/lav (e.g. DJI Mic Mini) on a small stand or taped down 30–50 cm from the
  instrument (for a piano, near the open lid or soundboard), not clipped to the player. Into a DAW
  (GarageBand is fine).
- **Turn off** noise cancellation and any automatic gain on the mic and in the DAW. Noise
  cancellation eats the quiet tails, which are half of what is measured.
- **Gain:** fixed, set so the hardest low note peaks around −6 dB and nothing clips. Keep the same
  gain for all three takes.
- **DAW:** 48 kHz, 24-bit, no effects on the track. Export each take as WAV (mono or stereo).
- **Room:** quiet and as dry as you can (the room's reverb gets measured as the instrument's ring).
  Sustain pedal off.
- **Takes:** `soft`, `medium` and `hard`, each the note list low to high (for a piano,
  `npm run measure -- notes`: A0 C1 Eb1 … C8, every third key), one note at a time. Let each note ring
  at least 4–5 s before the next.
- **Even strikes:** within a take, play every note at the same strength. That is what makes the
  velocity layers.
- **Mistakes:** the analysis warns about notes that do not match the list; re-record the take or
  list the notes it holds in `takes.json`.

About 30–45 minutes for three piano takes.

## What does not work yet

- **Electric piano.** No free, commercially usable multisampled Rhodes was found (jRhodes3 is
  CC BY-NC); `fm-rhodes` stays.
- **Music box, celesta:** no free recordings found.

## Listening notes

**Piano ring, clicks and distortion (2026-12-09).** First listening to the Iowa piano in Drumline
Radio (Clair de Lune, Ivory and Ash) found it much better than the old oscillator piano, but some
notes carried a high, bell-like ring, and some clicks and distortion were heard.

The measured late-stage decays were long (272 of 1,244 upper partials hit the 60 s cap in the fit;
treble fundamentals rang 7–20 s), but the rebuilds did not ring longer than the recordings. Rebuild
minus recording, mean partial level over the Iowa notes:

| Register | 0.3 s | 1 s | 2 s | 3 s | 4 s |
|---|---|---|---|---|---|
| Bass (< C3) | −1.2 | +0.2 | −1.3 | −2.4 | −3.7 dB |
| Middle (C3–B4) | +0.5 | −0.3 | −0.8 | −2.0 | −1.5 dB |
| Treble (C5 up) | −0.9 | −1.1 | −1.6 | −1.9 | −2.2 dB |

So the ring was in the Iowa recordings themselves, made in a room, with the style's reverb on top
(Cinematic sends `grand-piano` to reverb at 1). The options were less reverb, a pitch-dependent cap
on the late decay, or a drier, close-miked set. The Salamander piano sounded better and did not have
the ring, and replaced the Iowa model; the other options were not needed.

The clicks and distortion were not reproduced. An offline render of Clair de Lune (299 s, up to 16
piano notes at once) peaked at 0.93 with no clipping and showed 2 click-like spikes, against 4 for
the old piano (Toneweft 0.1.1). Played live, the only late sounds were 2 at the very start of the
song, which 0.1.1 has too. Clicking heard later on the audition page went away by itself and was
probably the page streaming over the network. If clicks come back, note the song and time; the
checks used were an offline render (peak, clipping, spikes in the sample-to-sample difference) and a
live play counting sounds booked after their start time.

**Guitar ring (2026-12-09).** Some notes of the measured guitar rang far longer than their
neighbours; see "Classical guitar" for the cause and the fix (`--smooth-decays`).

## Credits

The mallets and the guitar are measured from University of Iowa Electronic Music Studios recordings,
free to use for any project, without restrictions. `grand-piano` is measured from the Salamander
Grand Piano V3 (Yamaha C5) by Alexander Holm, licensed
[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The harp and tubular bells are measured
from the Versilian Community Sample Library by Versilian Studios, released as CC0 (public domain;
credit not required, given here). The steel-string guitar and electric piano are measured from
Jeff Learman's samples in the Discord SFZ GM Bank, the clean electric guitar and electric bass from
Karoryfer Samples' Emilyguitar and Growlybass, the muted guitar from their Black And Green Guitars
(recorded by Brian Wood), and the celesta from stamperadam's celeste samples
(Freesound, through the Sonatina Symphonic Orchestra), all released as CC0 (credit given here).

## Limits

- The analysis rebuilds rendered test notes within about 1 dB across the keyboard, and real
  recordings at a median of 1.5–5 dB.
- Unison-string beating (piano) is measured roughly, from what the decay fits leave over, and capped
  at 2 cents; treat it as a starting point to tune by ear.
- The hammer or mallet knock is not measured: separating it from the partials at the strike proved
  unreliable, so measured models take it from the hand-set piano model. Tune it by ear. What the
  attack noise is, from the literature: a piano's action thump has a dominant low peak around
  90 Hz (the soundboard mode) on top of broadband hammer-contact noise, with contact lasting about
  0.5–5 ms (Cella, AES 2010); a marimba's is a broadband mallet "thwack" across the spectrum before
  the bar's modes dominate (Haaheim & Merkle 1999); a guitar's is bright, short pick noise. A
  deterministic partial model plus a noise residual modelled as filtered white noise is the
  standard sines-plus-noise decomposition (SMS; Serra & Smith 1990). Measuring the knock by
  subtracting the analyzer's partials left about 20 % of the note's amplitude as tonal residue on
  the marimba takes (the anchor's modal partial list doubles up a mode or misses modes), and a
  peak list detected from the note itself broke on the bar's coupled-resonator doublets (peaks
  3–6 Hz apart, which need an analysis frame long enough to smear the onset). Measuring it
  properly needs an adaptive sinusoidal tracker (SMS aHM/eaQHM-style per-partial AM/FM), not a
  different envelope fit.
- Not modelled: sympathetic resonance, the sustain pedal, soundboard or body resonance, damper noise
  and key or string release sounds. Reverb comes from the style's effects.
- The extreme top of some ranges (the piano's top octave, the harp above about A6) measures poorly;
  those anchors come from their neighbours.
