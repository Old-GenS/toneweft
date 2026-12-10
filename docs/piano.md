# Modelled piano

A piano that sounds like a recorded one, still synthesized from numbers. Toneweft ships no samples
(see AGENTS.md), so recordings of a real piano are measured once and only the measurements ship:
a table of numbers per note that the engine rebuilds every note from. The recordings can be any
set of single notes: the `grand-piano` patch uses free ones (University of Iowa), so recording our own is
optional.

## How the sound is made

`src/audio/piano.ts` renders each note by additive synthesis:

- **Partials, slightly sharp.** A stiff string's overtones sit above whole multiples of the
  fundamental: partial n sounds at n · f0 · √(1 + B·n²). B (inharmonicity) is small in the low
  tenor and grows steeply into the treble. This stretch is most of what makes a piano sound like a
  piano.
- **Two-stage decay per partial.** Each partial fades fast at first (the "prompt sound"), then much
  more slowly (the "aftersound"). High partials die sooner, so the tone darkens as it rings.
- **Unison strings.** One string in the low bass, two above it, three from the tenor up, slightly
  detuned. They start in phase (one hammer hits them all) and drift apart: the slow shimmer. The
  outer strings are kept quiet (`OUTER_STRING_LEVEL`, 0.15 of the main string): equal strings
  cancel completely at every beat, and measured pianos beat far more shallowly than that.
- **Hammer knock.** A short burst of low-passed noise at the strike.
- **Velocity changes the tone.** Each anchor note is stored at three velocities; harder notes have
  more upper partials. Loudness still comes from the engine's velocity gain.

A `PianoModel` holds anchor notes (every third semitone, A0 to C8, at velocities 40, 80 and 115);
every other note and velocity is interpolated. Notes are rendered once per pitch and velocity step
(at most 5 s long; the release ends held notes) and cached, like the plucked string. Rendering
takes about 10–100 ms a note (most in the bass), so `Engine.load()` renders the song's piano notes
in the background, a few ms at a time, earliest first; a note that plays before its turn renders
when it is scheduled.

Use it in a patch with `piano: { level: 1 }` (the hand-set model) or `piano: { level: 1, model }`.
The bank instrument is `grand-piano`, used for chords and second lead by the Cinematic, Ambient
and Studio styles. It replaced an oscillator patch of the same name.

## Measured ratios (struck bars)

A piano anchor may carry measured `ratios`: partial n then sounds at f0 · ratios[n − 1] instead of
the stiff-string formula. A model with `unison: false` plays every note on one body, with one string
and no beating, so the whole partial level sits on that oscillator. The shipped piano models set
neither, so they render exactly as before.

For instruments whose modes are not a stretched string series, `analyze --mode modal` finds partials
by peak-picking the measured spectrum, tracks and fits each one, and writes the ratios and a
single-body model. `--mode piano` remains the default.

The mallet models use this mode and are used by the bank ids `marimba` and `vibraphone` at the
written pitch, and `xylophone` and `glockenspiel` an octave above it. Fetch their recordings with
`node tools/piano/fetch-iowa-mallets.mjs <instrument> <dir>`. Against the Iowa takes they rebuild
with a median match of 2.1 dB (marimba), 1.5 dB (vibraphone), 2.2 dB (xylophone) and 1.7 dB
(glockenspiel).

`--mode string` fits a stiff string exactly like the piano, but on one string per note: no unison
strings and no beating. The measured classical guitar uses it, as bank id `nylon-guitar`, sounding
an octave below the written note like the other guitars. Fetch its takes with
`node tools/piano/fetch-iowa-guitar.mjs <dir>`; against the Iowa recordings it rebuilds with a
median match of 2.8 dB. It replaced a plucked-string (Karplus-Strong) patch of the same id after
listening.

The recorded guitar notes ring very unevenly: in one take, A3 fades in 0.4 s and E♭3 rings for
10 s (C3–B3 come from the A string, so G3–B3 sit at the 10th–14th frets, which damp fast). After
thinning, the notes that happen to be kept set the ring for their whole neighbourhood, so some notes
rang on far longer than the ones next to them. The guitar is therefore analysed with
`--smooth-decays 6`: each partial's decay times are the median over the notes of its take within six
semitones, before thinning. The jump in ring (level at 1.5 s) between neighbouring notes went from
29 dB at worst to 7 dB, with the median note's match to the recordings unchanged.

The concert harp (`--mode string`) and tubular bells (`--mode modal`) come from the Versilian
Community Sample Library (VCSL, CC0), fetched with
`node tools/piano/fetch-vcsl.mjs <concert-harp|tubular-bells> <dir>`. They sit beside the patches
they may replace as `concert-harp-measured` and `tubular-bells-measured`, for comparison by ear.
Median match: 5.0 dB for the harp (16 of 45 anchors left out, mostly the top octave) and 3.3 dB for
the bells. Tubular bells have almost no energy at the written note (their partials sit near 2×, 3×,
4× and 5.4× it, and the ear hears a virtual pitch), so in modal mode a note whose peak at the
written frequency is more than 30 dB under its loudest partial is measured against the written
note instead (`cents` 0), without a fundamental of its own.

**Short plucks do not measure yet.** Iowa cello, violin and double bass pizzicato were tried
(2026-12-09) and failed: the plucked strings gave 125 wrong-pitch warnings, and the double bass
labels were right but every note rebuilt about 20 dB off. The analysis is built for notes that ring
for seconds: its windows (up to 0.34 s in the bass) blur a note that is gone in half a second, and
the match score compares at 1–4 s, after the note has died, mostly measuring room noise. Short-decay
instruments need shorter windows and a score over the note's own length first.

The mallet and guitar models are thinned to every third note with `npm run piano -- thin` (or
`analyze --step`), keeping the lowest and highest measured anchor of each velocity; the notes in
between are interpolated exactly as on the piano.

## Models

| Model | Source | Status |
|---|---|---|
| `DEFAULT_PIANO` (`hand`) | Set by hand from piano acoustics | Default for a `piano:` patch with no model |
| `MARIMBA_PIANO` (`marimba`) | Measured from the University of Iowa marimba recordings (yarn mallets, free to use) | Used by `marimba` |
| `VIBRAPHONE_PIANO` (`vibraphone`) | Measured from the University of Iowa vibraphone recordings (sustain, free to use) | Used by `vibraphone` |
| `XYLOPHONE_PIANO` (`xylophone`) | Measured from the University of Iowa xylophone recordings (hard rubber mallets, free to use) | Used by `xylophone` |
| `GLOCKENSPIEL_PIANO` (`glockenspiel`) | Measured from the University of Iowa glockenspiel recordings (plastic mallets, free to use) | Used by `glockenspiel` |
| `CLASSICAL_GUITAR_PIANO` (`classical-guitar`) | Measured from the University of Iowa nylon-string guitar recordings (Raimundo 118, anechoic, free to use) | Used by `nylon-guitar` |
| `CONCERT_HARP_PIANO` (`concert-harp`) | Measured from the VCSL Concert Harp (CC0) | Used by `concert-harp-measured`, for comparison |
| `TUBULAR_BELLS_PIANO` (`tubular-bells`) | Measured from the VCSL Tubular Bells 2 (CC0) | Used by `tubular-bells-measured`, for comparison |
| `SALAMANDER_PIANO` (`salamander`) | Measured from the Salamander Grand Piano V3 (Yamaha C5, close-miked, by Alexander Holm, CC BY 3.0) | Used by `grand-piano` |

Against its recordings, `SALAMANDER_PIANO` rebuilds notes with a median match of 3.5 dB. The first
measured piano came from the University of Iowa piano recordings (Steinway B, 4.0 dB); it rang with
a bell-like tail (see "Open tuning questions") and was dropped from the library after listening.
`node tools/piano/fetch-standin.mjs` and `analyze` can rebuild it. The library bundle is about
256 KB (68 KB gzipped) with all the measured models.

## Workflow

```bash
npm run piano -- notes                          # the note list to play
npm run piano -- analyze <dir> --name <id>      # measure takes, write src/audio/piano-models/<id>.ts
npm run piano -- analyze <dir> --name <id> --mode modal  # struck bars: peak-pick partial ratios
npm run piano -- analyze <dir> --name <id> --mode string # single strings: stiff string, no beating
npm run piano -- analyze <dir> --name <id> --step 3      # keep every third measured anchor
npm run piano -- analyze <dir> --name <id> --smooth-decays 6  # even out uneven ring times first
npm run piano -- thin <model-file> [--step 3] [--name <id>] [--out <file>]  # thin a generated model
npm run piano -- compare <dir>                  # listen: recording vs rebuilt vs hand vs old patch
npm run audition -- examples/listen             # listen to all the listening songs
node tools/piano/fetch-standin.mjs <dir>        # download the Iowa recordings as three takes (needs ffmpeg)
node tools/piano/fetch-iowa-mallets.mjs <instrument> <dir>  # download one Iowa mallet set as three takes
node tools/piano/fetch-iowa-guitar.mjs <dir>    # download the Iowa nylon-string guitar as three takes
node tools/piano/fetch-salamander.mjs <dir>     # download the Salamander Grand Piano V3 as three takes
node tools/piano/fetch-vcsl.mjs <concert-harp|tubular-bells> <dir>  # download a VCSL set (CC0) as takes
```

1. **Get three takes**, `soft.wav`, `medium.wav` and `hard.wav`, in one folder: from a free set (the
   Iowa script does this) or recorded yourself (checklist below).
2. **Analyse.** `analyze` splits each take at the strikes by pitch (`splitGuided`), so a stray noise
   or extra note with the wrong pitch is skipped; it then labels the strikes from the note list,
   measures each note and writes the model and `<dir>/analysis.json`. It prints a table: tuning, stiffness,
   partials measured, decay, and a **match** score per note: how far the rebuilt note's partial
   levels are from the recording over its first four seconds. Under 3 dB is close; over 6 dB is
   flagged. Warnings name notes that sound like a different pitch (a skipped or doubled note) or
   that were too quiet to measure. If a take leaves notes out, list the notes it does hold in
   `<dir>/takes.json` (`{"soft": ["C1", "Eb1", …]}`).
3. **Compare.** The page plays each recording, its rebuild (A/B), the hand-set model and the
   `grand-piano` patch as shipped, plots recorded vs rebuilt partials, and plays a short chord
   progression with each.
4. **Tune** what sounds off (in the analysis, or the synthesis), re-run, compare again.
5. **Ship** by pointing `grand-piano` at the measured model in `src/audio/instruments.ts`, and
   rerun `npm run patch-levels -- --write`.

Only the generated model file is committed. Recordings and `analysis.json` stay out of the repo.

## Next steps

1. `grand-piano` uses the Salamander measurement, chosen by ear over the Iowa one (2026-12-09).
2. Tune by ear if something stands out (hammer knock, top octave).
3. Record our own piano only to get that piano's character, or if no free set is good enough.

## Recording checklist (optional)

- **Mic:** a clip-on/lav (e.g. DJI Mic Mini) on a small stand or taped down 30–50 cm from the piano,
  near the open lid or soundboard, not clipped to the player. Into a DAW (GarageBand is fine).
- **Turn off** noise cancellation and any automatic gain on the mic and in the DAW. Noise
  cancellation eats the quiet tails, which are half of what is measured.
- **Gain:** fixed, set so the hardest low note peaks around −6 dB and nothing clips. Keep the same
  gain for all three takes.
- **DAW:** 48 kHz, 24-bit, no effects on the track. Export each take as WAV (mono or stereo).
- **Room:** quiet; no fans, fridge, traffic if you can help it. Sustain pedal **off**.
- **Takes:** three of them, `soft`, `medium` and `hard`, each the full note list from
  `npm run piano -- notes` (A0 C1 Eb1 Gb1 A1 C2 … C8, every third key), low to high, one note at a
  time. Let each note ring at least 4–5 s (until it has mostly faded) before the next; a little
  silence between notes helps but is not needed.
- **Even strikes:** within a take, play every note at the same strength. That is what makes the
  velocity layers.
- **Mistakes:** if you hit a wrong or extra note, either start the take again or note it; the
  analysis warns about notes that do not match the list.

About 30–45 minutes for all three takes.

## Open tuning questions

First listening (2026-12-09, Clair de Lune and Ivory and Ash in Drumline Radio): much better than the
old oscillator piano, but some notes seem to carry a high, bell-like ring, and some clicks and
distortion were heard. Left as is for now; this is what was checked.

**Bell-like ring.** The measured late-stage decays are long: 272 of 1,244 upper partials hit the
60 s cap in the fit, and treble fundamentals ring 7–20 s in the model. But the rebuilds do not ring
longer than the recordings. Rebuild minus recording, mean partial level over the Iowa notes:

| Register | 0.3 s | 1 s | 2 s | 3 s | 4 s |
|---|---|---|---|---|---|
| Bass (< C3) | −1.2 | +0.2 | −1.3 | −2.4 | −3.7 dB |
| Middle (C3–B4) | +0.5 | −0.3 | −0.8 | −2.0 | −1.5 dB |
| Treble (C5 up) | −0.9 | −1.1 | −1.6 | −1.9 | −2.2 dB |

So the long ring is in the Iowa recordings themselves, which were made in a room (not anechoic).
The likely cause is two rooms: the recorded one, plus the style's reverb on top (Cinematic sends
`grand-piano` to reverb at 1). Not confirmed by ear.

**Clicks and distortion.** Not reproduced. An offline render of Clair de Lune (299 s, up to 16
piano notes at once) peaks at 0.93 with no clipping and shows 2 click-like spikes, against 4 for the
old piano (Toneweft 0.1.1). Played live, the only late sounds were 2 at the very start of the song,
which 0.1.1 has too (not the piano). Only one note in the song is held past the 5 s render limit.

**To try next, by ear on the audition page:**
1. As now.
2. Less reverb: lower `grand-piano`'s reverb send, since the recordings already carry a room.
3. Shorter ring: cap the late-stage decay by pitch (for example
   T60 ≤ 40 · (f / 27.5 Hz)^−0.55 s) when measuring, mostly trimming the treble.
4. A drier, close-miked free set measured the same way (Salamander Grand Piano).

**Resolved (2026-12-09).** On the listening page, the Salamander piano (option 4) sounded better
and did not have the ring, which supports the two-rooms explanation. `grand-piano` now uses it.
Options 2 and 3 were not needed.

If clicks come back, note the song and time: the scratch checks used to look for them were an offline
render (peak, clipping, spikes in the sample-to-sample difference) and a live play that counts
sounds booked after their start time.

## Credits

The piano, mallet and guitar models are measured from University of Iowa Electronic Music Studios
recordings, which are free to use for any project, without restrictions. `grand-piano` is
measured from the Salamander Grand Piano V3 (Yamaha C5) by Alexander Holm, licensed
[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The harp and tubular bells are
measured from the Versilian Community Sample Library by Versilian Studios, released as CC0 (public
domain; credit not required, given here). The recordings are downloaded for analysis and never
ship.

## Status and limits

- Synthesis, analysis, splitting, match scores, the comparison page, background rendering and tests
  are built. The analysis rebuilds rendered test notes within about 1 dB across the keyboard, and
  real recordings at a median of 1.5–3.5 dB.
- The match score compares partial levels averaged over beating; it says nothing about the attack
  or the hammer. Listen on the comparison page before trusting a number.
- Unison-string beating is measured roughly (from what the decay fits leave over) and capped at
  2 cents; treat it as a starting point to tune by ear.
- The hammer knock is not measured: separating it from the partials at the strike proved
  unreliable, so measured models take it from the hand-set model. Tune it by ear.
- Not modelled: sympathetic resonance, the sustain pedal, soundboard body resonance, damper noise
  and key release sounds. Reverb comes from the style's effects.
- The top octave (A7, C8) measures poorly from the Iowa set; those anchors come from neighbours.
