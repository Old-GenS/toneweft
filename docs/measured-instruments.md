# Measured instruments

Toneweft ships no samples (see AGENTS.md). For acoustic instruments whose notes are struck or
plucked and then ring and fade, it does the next best thing: free recordings of the real instrument
are measured once, and only the measurements ship, as a table of numbers per note. The engine
rebuilds every note from those numbers by additive synthesis. The recordings are downloaded for
analysis and never committed or shipped.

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

**Match** is the median, over all measured notes, of how far a rebuilt note's partial levels are
from its recording over the first four seconds (averaged over beating). Under about 3 dB is close.
It says nothing about the attack, so listening decides; every instrument above replaced its earlier
patch only after it won a side-by-side listening test. The bank ids are the old patches' ids, so
songs and styles that used them picked up the new sound. `fm-bells` keeps its id although it is no
longer an FM sound.

With all the models, the library bundle is about 256 KB (68 KB gzipped).

## How a note is made

`src/audio/piano.ts` renders each note by additive synthesis:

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

A `PianoModel` holds anchor notes, usually every third semitone; every other note and velocity is
interpolated. In a patch, `piano: { level: 1, model }` plays a model (`piano: { level: 1 }` plays the
hand-set `DEFAULT_PIANO`), and `octave` shifts it for instruments written away from where they sound
(`xylophone` and `glockenspiel` +1, `nylon-guitar` −1).

Notes are rendered once per pitch and velocity step (at most 5 s long; the release ends held notes)
and cached, like the plucked string. Rendering takes about 10–100 ms a note (most in the bass), so
`Engine.load()` and `setStyle()` render the song's measured notes in the background, a few ms at a
time, earliest first; a note that plays before its turn renders when it is scheduled.

## The instruments

### Grand piano

`grand-piano` uses `SALAMANDER_PIANO`, measured in piano mode from layers 5, 10 and 15 of the
Salamander Grand Piano V3. The first measured piano came from the University of Iowa piano
recordings (Steinway B, 4.0 dB). It rang with a bell-like tail on some notes, which turned out to be
the Iowa recording room plus the style's own reverb (see "Listening notes"); the close-miked
Salamander did not, won the listening test, and the Iowa model was removed from the library.
`node tools/piano/fetch-standin.mjs` and `analyze` can still rebuild it.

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

### Tubular bells

`fm-bells` is measured in modal mode from the VCSL Tubular Bells 2: 11 notes, C4 to F5, at two
strengths. Tubular bells have almost no energy at the written note: their partials sit near 2×, 3×,
4× and 5.4× it, and the ear hears a virtual pitch. So in modal mode a note whose peak at the written
frequency is more than 30 dB under its loudest partial is measured against the written note
(`cents` 0), without a fundamental of its own.

## Measuring an instrument

```bash
npm run piano -- notes                          # the piano note list to play
npm run piano -- analyze <dir> --name <id>      # measure takes, write src/audio/piano-models/<id>.ts
npm run piano -- analyze <dir> --name <id> --mode string  # single strings: stiff string, no beating
npm run piano -- analyze <dir> --name <id> --mode modal   # struck bars and tubes: measured ratios
npm run piano -- analyze <dir> --name <id> --step 3       # keep every third measured anchor
npm run piano -- analyze <dir> --name <id> --smooth-decays 6  # even out uneven ring times first
npm run piano -- thin <model-file> [--step 3] [--name <id>] [--out <file>]  # thin a generated model
npm run piano -- compare <dir>                  # listen: recording vs rebuilt vs hand vs shipped patch
npm run audition -- examples/listen             # the listening songs, one per instrument
node tools/piano/fetch-standin.mjs <dir>        # Iowa piano as three takes (needs ffmpeg)
node tools/piano/fetch-salamander.mjs <dir>     # Salamander Grand Piano V3 as three takes
node tools/piano/fetch-iowa-mallets.mjs <instrument> <dir>  # one Iowa mallet set as three takes
node tools/piano/fetch-iowa-guitar.mjs <dir>    # Iowa nylon-string guitar as three takes
node tools/piano/fetch-vcsl.mjs <concert-harp|tubular-bells> <dir>  # a VCSL set (CC0) as takes
```

Keep recordings in `recordings/`, which is git-ignored.

1. **Get the takes:** `soft.wav`, `medium.wav` and `hard.wav` in one folder, each a long recording of
   single notes played low to high, from a fetch script or recorded yourself (checklist below). A
   take may be missing. If a take does not hold the full piano note list, `<dir>/takes.json` lists
   the notes it does hold (`{"soft": ["C1", "Eb1", …]}`); the fetch scripts write it.
2. **Analyse.** `analyze` splits each take at the strikes, choosing the strikes whose pitches match
   the note list (`splitGuided`), so a stray noise or extra note with the wrong pitch is skipped. It
   measures each note in the mode given (`piano`, `string` or `modal`), removes the instrument's
   overall tuning offset, smooths stiffness and tuning along the range, leaves out any note that
   sounds like another pitch or rebuilds more than 10 dB off (its neighbours stand in), and writes
   the model and `<dir>/analysis.json`. It prints a table per note: tuning, stiffness, partials
   measured, decay and match, with warnings.
3. **Listen.** `compare` plays each recording against its rebuild; a listening song in
   `examples/listen/` plays the instrument in music, next to the patch it would replace.
4. **Ship** by pointing a bank patch at the model in `src/audio/instruments.ts`, matching its level
   (`npm run levels`), and rerunning `npm run patch-levels -- --write`.

Only the generated model files are committed; do not edit them by hand, re-run the analysis.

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
  `npm run piano -- notes`: A0 C1 Eb1 … C8, every third key), one note at a time. Let each note ring
  at least 4–5 s before the next.
- **Even strikes:** within a take, play every note at the same strength. That is what makes the
  velocity layers.
- **Mistakes:** the analysis warns about notes that do not match the list; re-record the take or
  list the notes it holds in `takes.json`.

About 30–45 minutes for three piano takes.

## What does not work yet

- **Short plucks.** Iowa cello, violin and double bass pizzicato were tried (2026-12-09) and failed:
  the plucked strings gave 125 wrong-pitch warnings, and the double bass labels were right but every
  note rebuilt about 20 dB off. The analysis is built for notes that ring for seconds: its windows
  (up to 0.34 s in the bass) blur a note that is gone in half a second, and the match score compares
  at 1–4 s, after the note has died, mostly measuring room noise. Short-decay instruments need
  shorter windows and a score over the note's own length first. `pizzicato` and `string-bass` stay
  as they are.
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
credit not required, given here).

## Limits

- The analysis rebuilds rendered test notes within about 1 dB across the keyboard, and real
  recordings at a median of 1.5–5 dB.
- Unison-string beating (piano) is measured roughly, from what the decay fits leave over, and capped
  at 2 cents; treat it as a starting point to tune by ear.
- The hammer or mallet knock is not measured: separating it from the partials at the strike proved
  unreliable, so measured models take it from the hand-set piano model. Tune it by ear.
- Not modelled: sympathetic resonance, the sustain pedal, soundboard or body resonance, damper noise
  and key or string release sounds. Reverb comes from the style's effects.
- The extreme top of some ranges (the piano's top octave, the harp above about A6) measures poorly;
  those anchors come from their neighbours.
