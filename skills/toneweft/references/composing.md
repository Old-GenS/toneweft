# Composing with Toneweft

Practical craft notes for writing `.song` files that sound good, not just parse. The syntax is in
`node_modules/toneweft/docs/song-format.md`.

## Build it as a script

This is how Drumline Radio's songs are built, and a game's are no different. A script states the chords once and builds
every part from them, so the parts agree and a change is one line. `toneweft/compose` has the tools: chord symbols,
voicings that move as little as possible, drum grids, sections, the file. It runs on your machine and never ships.

```js
import { drumGrid, formHeader, heldBar, noteName, outDir, parseChord, saveSong, voiceLeader, writeBlock } from 'toneweft/compose';
const form = formHeader([{ name: 'tune', bars: 'Dm Am/C Bb F/A' }, { name: 'answer', bars: 'Gm Dm/F Gm A' }]);
const lead = ['v=92 D5/4. E5/8 F5/2', 'E5/4. D5/8 C5/2', 'D5/4. C5/8 Bb4/2', 'A4/2. r/4', 'v=96 Bb4/4. C5/8 D5/2', 'F5/4. E5/8 D5/2', 'G4/4. A4/8 Bb4/2', 'A4/2. r/4'];
const voice = voiceLeader([53, 57, 62], 50, 67);
const pad = form.chords.map((chord) => `v=76 ${heldBar(chord, voice)}`);
const bass = form.chords.map((chord) => `${noteName(36 + parseChord(chord).bass)}/1:84`);
const drums = form.chords.map(() => drumGrid({ k: '9.......6.......', tl: '............5.6.' }, 240, (level) => 40 + level * 8));
saveSong(outDir('public/music'), 'title.song', `title: Title
composer: <your model> & <the owner>
year: 2026
source: original
category: originals
style: cinematic
key: D minor
tempo: 68
time: 4/4
loop: 1-8

${form.chordLines.join('\n')}

track piano role=lead inst=bank:grand-piano vol=0.6
${writeBlock(lead)}

track strings role=pad inst=bank:string-pad vol=0.9
${writeBlock(pad)}

track basses role=bass inst=bank:low-strings vol=0.5
${writeBlock(bass)}

track drums role=drums inst=bank:orchestra-kit vol=0.3
${writeBlock(drums)}
`);
```

Run it with `npx toneweft compose tools/songs/title.mjs public/music --watch`, which checks the song after every save. Edit the script and never the `.song` it writes, and keep both in the game's
repo. Write every musical choice fresh: melody, chords, voicings, grooves. Write a short song without repeats by hand.

`npx toneweft midi <file.mid>` turns a score's MIDI into bars for a script, and `npx toneweft groove <file.mid>` prints the
swing, hits and velocities of a beat you like, to write into `drumGrid`.

## What the radio's songs taught

The whole guide, with the reasons, is `node_modules/toneweft/docs/composing.md`. `docs/song-prompt.md` beside it is the brief to
fill in before a song, with notes for each style, and `docs/sound.md` describes every instrument and style.

- **Start on the first beat**, with something at full level. Silence or a slow fade sounds like a broken game.
- **A singable tune is mostly steps**, with a leap saved for the top of a phrase. A tune made of chord tones alone leaps
  about and sounds like every other one; passing notes on the off-beats carry the line.
- **Give each part its own register and rhythm.** A counter line answers the lead in its gaps.
- **A repeat shorter than the chord progression** is the usual cause of wrong notes. Build each bar from its chord.
- **Choose the lead's instrument on purpose**, and one other main part, from outside what the game's other songs use:
  `npx toneweft check <dir> --siblings <style>` lists them.
- **Vary micro-timing**: a whole part pushed late by the same amount is a delay, not feel.
- **Start from measured volumes** (`node_modules/toneweft/docs/patch-levels.md`): the patches span 30 LU.
- **Never set a song's overall volume by hand.** `bake` brings every song in a game to one loudness, and `song-levels`
  does it for a music app.
- **A clean check is not the same as sounding good.** The person listens and decides.

## Draft order

1. **Harmony first**: write the pad (or chords) and bass for the whole loop, one chord per bar or
   two. Add a `# chords:` line with the same progression so `check` can flag off-chord notes.
2. **Melody**: the lead where it should be present. Leave bars without a lead; a melody that never
   rests tires the ear, and `check` lists it.
3. **Rhythm**: drums at the density the game state needs. A menu or map often needs none or a soft
   pulse; a battle needs a kit; a boss needs more.
4. **Layers**: put everything that should come and go with intensity on a named layer.
5. **Shape**: vary the loop. Change the drum pattern or lead every 4–8 bars, drop a part for a few
   bars, add a fill before the loop wraps. `check --detail` shows how many bars of each track are
   different; a very low number means a loop that will grate after a minute.

## Voicing and ranges

- Keep the bass alone below about C3 and the pad mostly in C3–C5, so the low end stays clean.
- Put the lead above the pad. A counter or lead2 line in the same octave as the lead gets masked.
- Spread chords: root and fifth low, third higher (`[D3 A3 F4]`) sounds fuller than a close triad.
- Stay inside each role's range; the parser rejects notes outside it.

## Boss / intensity layers

The game fades the layer in over a second or two while the base keeps playing, so the layer must be
written to fit on top of every bar of the loop.

- Add energy, not decoration: double-time hats or toms, crash on bar 1 of each phrase, low brass
  or power stabs on the chord changes, a high line above the lead.
- Test it both ways: the base alone must still work, and base + boss must not mask the lead.
  `check` plays every layer at full volume, so its levels show the boss-on mix, and its energy table shows
  the loop without and with the layer.

## Loops and seams

- The loop region is whole bars, written as a `loop: <from>-<to>` header. A pickup bar (bar 0) is
  never part of a loop.
- Keep it short: a 30–60 s loop is normal for a game, and `check` warns past 60 s, an intro or
  ending past 15 s, or a song past 90 s. For a game, keep the loop to a minute or less: each
  layer takes about 21 MB of the player's memory a minute, and `npx toneweft bake` refuses a song over 50 MB.
- Make the last bar of the loop lead into its first: a turnaround chord, a drum fill, a melodic
  pickup into the downbeat.
- Notes that start before the loop end ring out across the seam; they are not cut. A long reverb
  pad over the seam is fine, but a note held or tied past the loop end plays over the next pass's
  first bar; `check` lists each one as a warning.
- An intro outside the loop (for example bars 1–4, loop 5–32) plays once, then the loop repeats.

## Levels

- Default track `vol` is 0.8. Get a starting value from the instrument's measured loudness in
  `node_modules/toneweft/docs/patch-levels.md`; set `vol=` per track to fix a part that is lost or too loud;
  `vol.<style>=` changes one style only.
- `vol@N=X` / `vol@N-M=A..B` automate a track over bars (fade a pad in, drop the drums for a break).
- Use velocity (`v=80`, `:120`) for accents and dynamics inside a part; a flat velocity everywhere
  sounds mechanical.

## Reading the check

`npx toneweft check <song>` ends with a list of things to fix. What the entries mean:

- **A semitone above the pad or bass:** a long note that grinds. Move it, unless it is a passing note or a major
  seventh you want; then explain it with the `# ok` line it prints.
- **Not in the chord:** a long note on a beat outside the `# chords:` map. Either the note or the map is wrong.
- **Lost, covers the lead, buried:** set the `vol=` it gives. Do not add `# balance-ok` unless you can say in
  musical terms why the part should be that quiet or loud.
- **Silence, or a start far quieter than the song:** nobody hears it. Start a part on beat one. Explain a silence you mean
  with `# balance-ok @<from>-<to> song: <reason>`.
- **The layer adds only … LU:** nobody will notice the fight begin. Add drums and low brass, not only volume.
- **Energy table:** a loop whose sections all have the same numbers doesn't go anywhere. Thin one out.
