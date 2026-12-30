# Composing with Toneweft

Practical craft notes for writing `.song` files that sound good, not just parse. The syntax is in
`node_modules/toneweft/docs/song-format.md`.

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
- **The layer adds only … LU:** nobody will notice the fight begin. Add drums and low brass, not only volume.
- **Energy table:** a loop whose sections all have the same numbers doesn't go anywhere. Thin one out.
