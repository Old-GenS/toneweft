# Sound

> How the instruments, styles and master chain are built. It came from Drumline Radio, which plays them all.

Drumline Radio plays every song with a small Web Audio synth. There are no samples: oscillators,
noise buffers, filters, and effects are built from the browser's audio nodes.

The synth is [Toneweft](https://github.com/Old-GenS/toneweft), a package this repo depends on, so
every file named below lives in Toneweft (its source ships in `src/`).
Patches, styles and voices are changed in the Toneweft repo and published, then this repo moves to the new version.

## Scheduling

The audio clock is the master clock. `src/audio/engine.ts` turns the parsed score into a timeline of
seconds (`buildTimeline` in `src/music/timing.ts`), then every 25 ms (a tick from an AudioWorklet clock, or a timer until that loads) it looks 0.5 s ahead and schedules
the notes that start in that window on the `AudioContext` clock. The long window rides out the timer
delays browsers add to windows that aren't focused (Safari on macOS). If a tick still comes late, a
missed note that is at most 0.3 s late plays at once (too little to hear); notes missed by more,
after a real freeze, are skipped so they don't all start together in a burst. The Web Audio engine
plays scheduled notes at the exact time they were given. Changing style cancels the notes booked
but not yet started and books them again with the new style's patches, so a switch is instant. Pausing, seeking, or
loading another song stops every live voice, so the next `play()` starts a fresh schedule from the
current position. A stopped voice fades out over 30 ms (drums too, through a per-hit gain), a voice
booked but not yet started never sounds, and the old song's channels stay connected for 200 ms so
those fades finish. Each fresh schedule starts 0.3 s ahead of the clock, so its first notes are
booked in the future and keep their attack instead of starting late with a click.

Each track gets its own channel: volume and pan from the song file, plus reverb and delay sends.
Every voice connects to that channel, never straight to the master chain, so the track's volume,
pan, and effects cover all of its notes.

## Patches and styles

A style is a set of patches plus the settings of the shared effects. A patch is either a synth
(oscillators, a plucked string, formants, breath, envelope, filter,
vibrato, FM, drive, and send levels) or a drum kit
(kick, snare, hats, cymbals, and toms). `src/audio/instruments.ts` is the instrument bank: every
patch, once, under a unique id, grouped into leads, keys, pads, basses, and kits.
`src/audio/styles.ts` holds the nine styles as recipes: each picks the bank instruments it uses,
under its own local names, and sets its role map and effects.

A track picks its patch in this order:

1. `inst=bank:<id>` names a bank instrument: the track uses it in every style, unless that style
   swaps it for one of its own patches (`bankSwaps` in `src/audio/styles.ts`). Alt rock, Orchestral
   and Cinematic play the vox lead on their own lead: the fuzz lead, the strings, and the guitar.
2. `inst=<name>` and the current style has an instrument with that local name: the track uses it.
3. Otherwise the patch for the track's `role`.

That is what makes remixes work. The score stores roles, not instruments, so switching the style
(by pressing a band button) re-reads the same notes with the new style's patches. The readout adds
`(remix)` when the style differs from the one named in the song file.

A track with `inst=bank:` keeps its sound in every remix, so use it only when that sound is the
point of the part. Plain `inst=` and roles let each style supply its own sound, which keeps styles
distinct.

The tables below use each style's local names. Three of them differ from the bank id, because two
styles had different patches under one name: Chiptune's `square-lead` is `chip-square` in the bank,
Techno's `sub-bass` is `techno-sub`, and Cinematic's `strings` is `string-section`.

A synth patch can set `drive` from 0 to 1. That puts a tanh wave shaper between the oscillators and
the filter, so the patch distorts; the Cinematic lead guitar and the Lo-fi dusty sample and radio
lead use it.

A synth patch can also set `chorus`: two short delay lines (18 ms base) modulated in opposite
directions by one sine LFO, panned left and right and summed under a dry centre. `rate` is the LFO in
Hz, `depth` is the peak delay swing in milliseconds, and `mix` is the wet level. It is opt-in, so
patches without it sound exactly as before. `warm-pad`, `choir-aah`, and `choir-ooh` use it; the
lead patches leave it off so their balance stays put. Keep `depth` around 2–5 ms for a chorus; above
that it reads as a wobble. The dry attack stays sharp; only the wet side is delayed. The engine builds one
chorus per track and feeds every note on that track through it, rather than one per note, so a
busy choir track costs one chorus.

A patch can set `highpass: { hz, q }` to put a high-pass before its main filter. It is opt-in and
clears low-mid build-up; `poly-stab` uses 320 Hz so the chord stabs sit above the bass instead of
competing with it. Use it when a part has too much root weight, not as a general brightener.

A patch can set `velFilter` from 0 to 1 to let note velocity open its filter envelope. At 0 the
envelope is fixed, as before; at 1 a soft note gets no filter sweep and a hard note gets the full
`envAmount`. `pluck`, `poly-stab`, and `synth-bass` use it, so their soft notes are darker as well as
quieter.

A synth patch can also set `string` to add a plucked string (Karplus-Strong): a burst of fixed-seed
noise, shaped by the pick position, circulates in a delay line one period long and is softened on
each pass, so it rings and decays like a string. `decay`, `brightness`, and `pick` shape it, `octave`
and `level` work as for an oscillator, and it goes through the patch's drive, filter, and envelope.
Each pitch is rendered once (2.5 s, `src/audio/strings.ts`) and reused. Guitar patches set
`octave: -1`, because guitar music is written an octave above where it sounds.

An oscillator that would sound below 30 Hz is not created: that low it is felt as rumble rather than
heard, and it only eats headroom, so a sub-octave layer drops out under very low notes.

A bent note in the score (`^`, see [song-format.md](song-format.md)) automates each oscillator's
detune, and the FM modulator's when the patch has FM. The pitch glides to each bend target over
`BEND_GLIDE` (0.1 s), or less when the next bend is close. The vibrato LFO stays connected and adds
on top.

### Synthwave

| Role | Patch |
| --- | --- |
| lead | Saw lead |
| lead2 | Square lead |
| counter | Square lead |
| pad | Warm pad |
| chords | Poly stab |
| bass | Synth bass |
| arp | Pluck |
| drums | Gated kit |

Synthwave also has an extra clean `sub-bass` patch, a sine sub with a little triangle at the octave,
that no role maps to. Midnight Arcade's `sub` track reaches it with `inst=sub-bass`. A brighter FM
pluck is available as `inst=fm-pluck-bright`; Afterglow Avenue's arp uses it, while Techno keeps
the softer `fm-pluck`. The synth bass layers a clean sine an octave down and a little drive.

### Chiptune

| Role | Patch |
| --- | --- |
| lead | Pulse lead |
| lead2 | Square |
| counter | Square |
| pad | Square pad |
| chords | Pulse chords |
| bass | Triangle bass |
| arp | Pulse arp |
| drums | Noise kit |

### Orchestral

| Role | Patch |
| --- | --- |
| lead | Strings |
| lead2 | FM brass |
| counter | Concert flute |
| pad | String pad |
| chords | Concert harp |
| bass | Low strings |
| arp | Glockenspiel |
| drums | Timpani & cymbals |

Songs can also reach `inst=tubular-bells` (tubular bells measured from recordings, which ring long),
`inst=pizzicato` (short plucked cello and violin strings, measured from recordings), and `inst=oboe` (a formant oboe, more cutting than the flute). The counter-line
is the concert flute (`concert-flute`): Lo-fi's breathy flute (`woodwind`) with more triangle body
and only a touch of breath, so it doesn't sound lo-fi in a hall. The strings lead has a quiet
bow-noise `breath` band at 5 kHz, so the section has some rosin under the bowed tone.

### Techno

| Role | Patch |
| --- | --- |
| lead | Acid |
| lead2 | Square stab |
| counter | FM pluck |
| pad | Dark pad |
| chords | Chord stab |
| bass | Sub bass |
| arp | Acid arp |
| drums | 909 kit |

For a club track that shouldn't share every Techno song's low end, `inst=electro-kit` is an
electro-house kit (a big kick with a deep pitch drop and a long, slightly driven boom, a wide clap,
and crisp white-noise hats, level-matched to the 909), and `inst=dx-bass` is a punchy FM bass in
place of the smooth sub. Hot Wire uses both.

### Lo-fi

The Lo-fi style is a muted trumpet lead (a saw and square through nasal formant bands), a breathy
flute counter-line (the `woodwind` bank patch), mellow keys (an electric piano measured from Rhodes
recordings), a round bass, and a dusty swung kit. Its tape wobble comes from the
slow vibrato on its patches, and its vinyl bed is a looping crackle buffer whose level is the style's
`fx.crackle`. Songs can reach the extra `Dusty sample` patch with `inst=dusty-sample`: a detuned saw
and triangle through drive and a short low-passed envelope, with no vibrato, for a chopped-record
lead. Last Stop uses one more extra, `inst=upright-bass`: a plucked double bass, measured from recordings,
that sounds an octave below the written note, so
a lead track can play the melody on it. Shortwave's melody uses `inst=radio-lead`: a saw and a narrow
pulse, plucked so it decays instead of holding, driven hard, and band-passed wide around 1.8 kHz,
like a lead through a small radio speaker. It has no vibrato on purpose: in a lead's register, a
smooth held tone with slow wobble and few harmonics is what a flute sounds like, and the Lo-fi
master filter already takes off the top. No role maps to these three.

### Cinematic

The Cinematic style is a grand piano, an overdriven lead guitar (a measured electric guitar through drive), a solo cello, a warm bass, a string
section, an analog synth, and an organic studio kit. The guitar's `drive` gives it the distortion,
and its long delay send and the style's 3.2 s reverb give it a big hall. Songs can reach the extra
`Glass pad` patch with `inst=synth-pad` (FM sines that swell into a soft, bell-like shimmer); no
role maps to it.

### Alt rock

The Alt rock style is guitar-band rock: punk, pop punk, and indie. Its twelve instruments are all new
in the bank.

| Role | Patch |
| --- | --- |
| lead | Fuzz guitar |
| lead2 | Clean guitar |
| counter | Clean guitar |
| pad | Guitar wall |
| chords | Power chords |
| bass | Pick bass |
| arp | Clean guitar |
| drums | Rock kit |

The fuzz lead and both rhythm guitars use heavy `drive`; Power chords is short and palm-muted for
chugging, and Guitar wall holds for a chorus. Clean guitar is a measured electric guitar, with a filter that opens on each pick, for arpeggios
and counter-lines, an octave below the written note. Pick bass is a measured electric bass, picked bright, over a sine an octave below and a darkening filter, with a little drive for driving eighth notes. The fuzz lead, Guitar wall and the crunch guitar are the measured electric guitar through their drive and filters. The style has a small
room (1.4 s reverb), little delay, and no crush.

Alt rock has six extras that no role maps to. `inst=indie-lead` is an old name that now plays the
shimmer guitar. `inst=acoustic-guitar` is a steel-string acoustic measured from recordings, an
octave below the written note, and `inst=plugged-acoustic` is a plucked string
heard through a pickup and an amp: a wide band-pass for the direct, mid-forward piezo tone, light
drive for compression, a soft fingerpicked attack that fades in over 50 ms, and an open ring into
some reverb and echo, and `inst=crunch-guitar` is the measured electric
guitar, driven, for crunchy parts. `inst=shimmer-guitar` is a shimmering clean guitar for
indie arpeggios: the measured electric guitar at the written pitch, with a slow
wobble and a moderate reverb and delay send that makes its notes echo on the style's
dotted-eighth delay. `inst=clean-electric` is the Cinematic lead guitar made
clean: no drive, a triangle in place of its buzzy square, less saw, a softer and lower filter, a
milder vibrato, less sustain, and small reverb and delay sends, an octave
below the written note. Porch Light uses `clean-electric` and `shimmer-guitar`.

### Ambient

The Ambient style is slow, chill music: a washed pad, a music box, and a soft sub in a long, dark
reverb (5 s) with a slow dotted-half delay, over a bed of air.

| Role | Patch |
| --- | --- |
| lead | Music box |
| lead2 | FM Rhodes |
| counter | Concert flute |
| pad | Washed pad |
| chords | Glass pad |
| bass | Soft sub |
| arp | Music box |
| drums | Dusty kit |

The washed pad (`ambient-pad`) swells in over 2.5 s and releases over 4 s, so held chords drift into
each other; write it whole bars at a time. The music box (`music-box`, derived from the measured glockenspiel) rings out and fades with no
sustain, so sparse notes with space between them suit it. The soft sub (`ambient-sub`) swells in
under the pad. The style's `air` effect is a soft pink-noise bed that slowly swells and settles,
like wind or distant rain, playing under the whole song (`fx.air`, 0 in every other style). Songs
can also reach `inst=grand-piano`, `inst=fm-bells`, and `inst=choir-ooh`.

### Studio

The Studio style is the open one: it lists every bank instrument under its bank id, so a song whose
home style is Studio can pick any instrument with plain `inst=` (`inst=radio-lead`, `inst=909-kit`).
A new instrument in the bank appears in Studio by itself. Its effects are clean and neutral: a 2 s
reverb, a light delay, no crush, no crackle, and no high cut. Tracks without `inst=` use neutral
defaults: Saw lead (lead), Grand piano (lead2 and chords), Concert flute (counter), Warm pad (pad), Warm
bass (bass), Pluck (arp), and Studio kit (drums). A Studio song remixed into another style falls back
to that style's patch for each role, so give every track a fitting role.

## Master chain

All tracks meet at the mix bus and pass through:

mix -> crush crossfade -> lowpass -> song trim -> compressor -> limiter -> soft clip -> volume -> speakers

- **Crush** is a dry/wet crossfade with a bit-crush wave shaper. The wet level is applied after the
  shaper, so quiet music still uses enough of its steps not to buzz. Only Chiptune uses it.
- **Lowpass** is the style's ceiling for the whole mix.
- **Song trim** sets each song's level, per style, so every song plays at about -14 LUFS (the
  streaming norm) without being squashed: `engine.setTrim()` with the dB from `src/song-levels.ts`,
  applied whenever a song loads or the style changes. `npx toneweft song-levels <song folder> --table <file> --write` measures every
  song in every style through the real engine and writes the table; run it after adding or
  rearranging a song, or after a Toneweft sound change. A song missing from the table plays at 0 dB.
- **Compressor** is gentle glue (2:1 above -14 dBFS, 20 ms attack): it only catches peaks, so songs
  keep their dynamics. The **limiter** (-1 dBFS) is the safety ceiling.
- **Soft clip** is a final safety net: it leaves the signal untouched below 0.85 and never lets the
  output exceed 0.95.
- **Volume** follows the volume slider: the slider's 0–100 is squared into a gain of 0 to 1, so
  it feels even to the ear, and mute sets it to 0. The default is 100.

The soft clip output also feeds two analysers, one per channel, which is where the VU meters get
their levels.

## Building a patch

Start from the closest bank patch in `src/audio/instruments.ts` and change one thing at a time. Every
bank patch has a one-line comment saying what it is for, and every `SynthPatch` field is commented in
`src/audio/patches.ts` with what it does and its unit (seconds, Hz, cents, 0–1, octaves).

For a measured audit of the bank's timbres and the proposed changes, see
[sound-audit.md](sound-audit.md).

| Sound | Technique | Start from |
| --- | --- | --- |
| Leads, pads, synth basses | oscillators + filter | `saw-lead`, `warm-pad`, `synth-bass` |
| Brass | FM with an index swell | `fm-brass` |
| Slap and DX bass | FM | `dx-bass` |
| Piano, guitars, electric bass, harp, pizzicato, double bass, mallets, bells, electric piano, music box, celesta | measured from recordings, played live through an AudioWorklet | `grand-piano`, `nylon-guitar`, `clean-guitar`, `pick-bass`, `marimba`, `fm-rhodes` |
| A plucked acoustic through a pickup | plucked string | `plugged-acoustic` |
| Choir, wordless vocals, reeds | formants | `choir-aah`, `choir-ooh`, `vox-lead`, `garage-vox`, `vox-chop`, `oboe` |
| Flute, breathy parts | oscillators + breath | `woodwind`, `concert-flute` |
| Stereo width | chorus | `warm-pad`, `choir-aah`, `choir-ooh` |

### Measured instruments

Most acoustic and electric instruments in the bank are measured: Toneweft measures free recordings
into tables of numbers (each partial's pitch, level and two-stage decay) and plays every note live
from them through one AudioWorklet node per note (the audio thread sums the partials). No samples
ship. A patch uses one with `measured: { level, model, octave }`. The worklet needs a secure page
(HTTPS or localhost); on plain `http://` (a dev server opened over the LAN) notes fall back to an
oscillator per partial, which sounds the same but costs far more CPU. Toneweft also caps how many
synth sources sound at once (200): past it the quietest older notes fade out, so a pedalled piece
like Clair de Lune stays within what a phone renders. How the instruments are measured, the sources
and their licences are in Toneweft's
[docs/measured-instruments.md](https://github.com/Old-GenS/toneweft/blob/main/docs/measured-instruments.md).

### FM

`fm` makes the patch two-operator FM: a sine modulator at the note frequency × `ratio` wobbles the
pitch of the oscillators, so it stays in tune with the note but grows sidebands. `ratio` sets the
character: whole numbers sound harmonic (an organ, a horn), and non-integer ratios such as 1.4 or 3.5
sound bell-like or metallic. `index` is the peak modulation depth, so it sets the brightness. `decay`
is how many seconds the index takes to fall toward its floor, and `sustain` is that floor as a
fraction of the peak, so the tone can settle instead of going silent. `velocity` (0 to 1) makes soft
notes mellower by lowering the peak with the note's velocity, the DX7 electric-piano trick: at 1 a
velocity-zero note gets no FM, at 0 velocity has no effect. `attack` adds seconds for the index to
swell from the floor to the peak, which is what makes `fm-brass` open up like a horn. `targets` names
which oscillators the modulator drives (indexes into `oscs`), so a patch can keep an oscillator
unmodulated as a clean layer under the FM, as `fm-rhodes` does with its second sine. The modulator
never drives the plucked string. The defaults keep older FM patches unchanged, so `fm-pluck` sounds
exactly as before.

### Plucked string

`string` renders a Karplus-Strong plucked string: a burst of fixed-seed noise shaped by the pick
position circulates in a delay line one period long and is softened on each pass, so it rings and
decays like a string. `decay` sets how long it rings, `brightness` how mellow or metallic it is, and
`pick` how thin or round the strike sounds; `octave` and `level` work as for an oscillator, and guitar
patches use `octave: -1` because guitar music is written an octave above where it sounds. Each pitch
is rendered once by `src/audio/strings.ts` and cached. The string goes through the patch's drive,
filter, and envelope, and it can sit under oscillators. A patch
with an empty `oscs` list is a pure plucked string.

### Formants

`formants` is a list of band-pass bands at fixed frequencies that the oscillators and the plucked
string pass through in parallel (the bands are summed) before drive, filter, and envelope. The fixed
peaks are what make a vowel, so the vowel stays the same whatever note is played. `VOWELS` in
`src/audio/patches.ts` holds `ah`, `oh`, `oo`, and `ee` (use as `formants: VOWELS.ah`). A reed or a
body is one or two broad bands (low `q`, as in `oboe`). `choir-ooh` keeps the three `oo` bands and
adds a broad 1.8 kHz band, so the dark vowel still carries under a mix. Start from a bright source (saws, a
square, a pulse), since a band-pass only takes away. Narrow bands remove most of the energy, so
formant patches need a higher `gain` than plain ones and should be level-matched with
`npx toneweft levels`. It sounds like a synth choir, not real singers. Keep bands wide for a high
part: a narrow band passes only the one harmonic that falls inside it, so above about C5 the
`VOWELS` bands leave one or two harmonics and the part sounds like a flute. `vox-lead` uses wide
(low `q`), soprano-placed bands for that reason; the narrow `VOWELS` suit pads and lower parts. `garage-vox` is
the R&B counterpart: wide, mid-placed "eh" bands with a little breath, a 12 ms onset so swung
sixteenths speak, and a short, late vibrato. `vox-chop` is a chopped vocal sample: its bands sit
higher, as if the sample were sped up, and its envelope cuts each note short with no vibrato.

### Breath

`breath` adds a band of noise mixed in with the oscillators and the plucked string. The noise is
band-passed at a fixed `hz` (whatever note is played) with sharpness `q`, mixed in at `level` (0 to 1,
like an oscillator's), and it passes through the same formants, drive, filter, and envelope, so it
breathes with the note instead of hissing beside it. A low `q` is wide and airy; a high one is a thin
whistle. A flute is a near-sine plus a little breath around 2–3 kHz: `woodwind` sets
`{ level: 0.25, hz: 2500, q: 0.8 }`.

### Drum kits

A kit (`drums({...})` in `src/audio/instruments.ts`) sets each drum's body: the kick's `hz`,
`sweep`, and `sweepTime` (a pitch drop from `sweep` × `hz` down to `hz` over `sweepTime`), `decay`,
and `click` (a short noise burst over the beater), plus an optional `body` — a second, fixed sine
under the sweep for the shell's thud; the snare's noise `noise` and `filter` band at `hz`, its `toneHz`
or list of `tones` (one triangle each, fading over `toneDecay`), and an optional `gate` that adds an
80s gated-reverb tail under the crack (darker noise, 400 Hz to 3.5 kHz, that blooms in, holds a little
under the crack for that many seconds, then is cut in 40 ms), the way a gate cuts a big reverb; the
hat's `noise` and `decay`; optional `toms` (low, mid, and high pitches for GM 41, 45, and 50, with a
shared `sweep`, `sweepTime`, `decay`, and `wave`); an optional `clap` (band `hz`, `q`, `decay`); the
crash's `crashDecay`; and the kit's own `drive` (0 to 1, a tanh wave shaper on every hit, with a
makeup gain that keeps quiet hits at their level, so it adds grit and squashes peaks without making
the kit louder; keep it small, 0.05 to 0.1) and `lowpassHz` (a low-pass on every hit). Level a kit
by a whole groove, not single hits: drive and gates change how loud a pattern sounds. Every new field is optional, and the defaults are the old
sound: a kit that sets none of them schedules exactly what it did before.

Each kit is voiced for its style: `gated-kit` has an 80s gated snare and big sweeping toms;
`909-kit` has a clicky kick and a snappy two-tone snare; `dusty-kit` is dark and saturated like a
sampled record; `studio-kit` is clean and natural, with a little shell in the kick; and `rock-kit`
is driven, with long snare wires and resonant toms.

### Hearing and levelling a patch

The instrument page, `instruments.html` (`npm run dev`, then `/drumline-radio/instruments.html`;
the radio doesn't link it), lists every bank patch with its techniques and the styles that use it.
Clicking one plays a short phrase in its family's register through a style's effects and master
chain. Its data is Toneweft's `instrumentCatalog()`, so a new bank patch shows up there by itself.

Before a style swaps a new patch in for an old one, level-match them with
`npx toneweft levels old-id:60,new-id:60` and set the new patch's
`gain` so its RMS is within about 1 dB, so the songs that use the style keep their mix. Compare the
energy split it prints too, not just the RMS: a patch can match another by RMS and still be buried if
more of its energy sits under 300 Hz than the one it replaces. The string pad and tape pad re-voices
matched by RMS but moved energy under 300 Hz or into a darker band, and the cellos, piano, or bass
masked them.

## Saving a song

`renderSong` in Toneweft's `engine.ts` renders a song offline with an `OfflineAudioContext` at 44.1 kHz stereo,
through the same engine, voices, and master chain as live play, plus a 3 s tail for reverb and delay.
It books notes 2 s ahead in steps while rendering, so a long song never holds every voice at once.
`src/audio/wav.ts` encodes the result as 16-bit PCM WAV.

## Removed patches

When a patch is replaced by a better one, the old one leaves the bank and its name keeps working:
`REPLACED` in `src/audio/styles.ts` points it at the replacement in Studio (and the styles that used
the name point at it too). So far: `brass` → `fm-brass`, `harp` → `concert-harp`, `bells` →
`glockenspiel`, `tine-keys` → `fm-rhodes`, `upright-bass` → `string-bass`, `indie-lead` →
`shimmer-guitar`, and `soft-flute` → `woodwind`.

## Adding a patch or a style

All of these except the CSS are Toneweft changes; move this repo to the new Toneweft version afterwards.

- Add a synth patch with `synth({...})` or a drum kit with `drums({...})` to its family in
  `src/audio/instruments.ts` under a new unique id, with a one-line `//` comment saying what it is
  for. A style uses it by adding `localName: 'bank-id'` to its `instruments` and pointing a role or
  `inst=` at the local name; any song can reach it with `inst=bank:<id>`.
- Add a style by adding a `StyleRecipe` to `RECIPES` in `src/audio/styles.ts` (pick instruments from
  the bank), a colour token block for `:root[data-style='<id>']` in `src/ui/style.css`, and the id to
  `STYLES` in `src/music/roles.ts`. Toneweft's `tests/styles.test.ts` checks that every style covers every role.
- Voice recipes live in `src/audio/voices.ts`. The scheduling and mix graph live in `src/audio/engine.ts`. Both
  stay free of the DOM so the rest of the app can be tested without Web Audio.
