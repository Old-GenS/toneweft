# Composing workflow

This is the practical path from an idea to a song that a game can play. It works the same whether a
person or an agent writes the song; the audition page is where both listen and leave notes.

## 1. Write a cue sheet first

A cue sheet is one short brief per piece of music. Fill it in before writing notes, so the song has
a job instead of only a mood. Every cue gets its own `.song` file later.

```text
Cue name:
Game state:
Mood:
Tempo (BPM):
Key / mode:
Bars:
Loop bars:
Layers:
  base —
  boss —
Style:
Notes:
```

- **Cue name** becomes the song title and the file name, for example `ashen-gate` and
  `ashen-gate.song`.
- **Game state** is when the cue plays: menu, map, a realm, a boss fight, a victory screen.
- **Mood** is a few concrete words, not a genre. “Cold, exposed, waiting” is more useful than
  “dark fantasy”.
- **Tempo and key/mode** set the identity. Reuse a realm's tempo and key across its cues so the
  realm stays recognisable.
- **Bars** is the full length; **loop bars** is the part a game repeats. A loop should start and end
  on bar boundaries. Keep cues short: a loop of 30–60 s, and an intro and ending of a few bars at
  most (`check` warns past 60 s, 15 s and a 90 s song).
- **Layers** name what enters and leaves. `base` always plays; `boss` is the common second layer, but
  any lowercase name works. Say what each layer adds, for example “boss: low brass and double kick”.
- **Style** is one of the built-in styles. Pick the closest one; the audition page can preview the
  others without changing the file.
- **Notes** holds constraints such as “leave room for SFX” or “no lead in the first four bars”.

## 2. Write the `.song` files

Use [song-format.md](song-format.md) as the syntax reference. Start with the header, then one
`track` line per part. Keep the parts in a stable order, usually lead or pad, bass, drums, then
layers, so diffs are easy to read.

A useful first draft:

1. Write the pad and bass for the whole loop. They define the harmony and the low end.
2. Write the lead or melody for the bars where it should be present.
3. Add drums at the density the game state needs. A menu cue usually needs less than a boss cue.
4. Put movable parts on a named layer, for example `track brass role=lead2 layer=boss`.
5. Mark the loop with a `loop: <from>-<to>` header. Bars before it are the intro and bars after it
   the ending. `npx toneweft check` prints the cue's parts and size and warns when it is too long.

Keep each track's bars the same length. The parser rejects a bar that does not add up to the time
signature, and it reports the line and the tokens in that bar.

## 3. Check the songs

From the game repository, run the installed CLI against the folder that holds the `.song` files:

```bash
npx toneweft check music
npx toneweft report music/ashen-gate.song
npx toneweft balance music/ashen-gate.song
```

- `check` parses every `.song` directly in the folder (or one song) and reports long semitone
  clashes and, when the song has a `# chords:` map, off-chord notes. Parse errors fail the command.
  Use `--detail` for every detail line. It exits nonzero on a parse error or an empty folder.
- `report` prints one song's per-track density, register, velocity spread and energy map.
  `npx toneweft report music/ashen-gate.song --verbose` also lists the track order.
- `balance` renders the song offline in a browser and compares each track's playing loudness with
  the lead per section. It reports flags rather than failing unless `BALANCE_STRICT=1` is set. Fix a
  flag with `vol=` on the track or `vol.<style>=` for one style; use a `# balance-ok` comment when
  the imbalance is deliberate. For a starting `vol`, read the instrument's measured playing
  loudness in `node_modules/toneweft/docs/patch-levels.md` (or `docs/patch-levels.md` in the
  Toneweft repo): two patches that differ by d LU need volumes in the ratio 10^(d/20).

Inside the Toneweft repo itself, the equivalents are `npm run check:songs`,
`npm run report:song -- <song>`, and `npm run balance -- <song>`.

A clash or off-chord count is a report, not a failure. If a note is intentional, explain it in the
song with a `# ok @<bar> <track> <note>: <reason>` line. The reason should say what the note is
doing, not just “intentional”.

## 4. Listen in the audition page

From the game repository:

```bash
npx toneweft audition music
```

Inside the Toneweft repo, `npm run audition -- examples` does the same for the example songs.

Open the printed `Audition:` URL, or the one it prints when port 5180 is busy. The page lists every
`.song` directly in the folder as a cue card. For each card:

- **Play/Stop** starts and stops that song. Playing another card stops the first one.
- **Style** switches the instrument bank and effects while the page plays.
- **Loop** takes `from` and `to` bar numbers. A song with a `loop:` header opens with Loop ticked on
  those bars; any other song defaults to the whole song, unticked. **Seam** turns the loop
  on, seeks to two bars before its end and plays, so the loop point can be judged quickly.
- **Layer checkboxes** fade a layer in or out. Unchecking a layer is the same as a game fading it
  out with `setLayerVolume(layer, 0, 1.5)`.
- **Position** shows the current bar and time.
- **Run balance** runs the balance check for that song and shows its output on the card.
- **Notes** saves a note to `<songs dir>/notes.md` when **Save note** is clicked.

The page watches the folder. When a `.song` file changes, its card reloads; if that song is playing,
the page keeps its position, loop and layer volumes, then resumes. This makes the edit-listen loop
short without a separate editor.

## 5. Write notes, then revise

The notes box is for listening notes, not a second song file. Write what you hear and what to change:

```text
Too bright in bars 5-8; the lead sits above the pad.
Boss layer needs to enter more slowly; try a longer fade in game.
Bar 7 feels empty after the drums drop out.
```

`notes.md` is plain Markdown with one section per song file name:

```markdown
# Audition notes

## ashen-gate.song

Too bright in bars 5-8; the lead sits above the pad.
Boss layer needs to enter more slowly; try a longer fade in game.

## frost-hall.song

Bar 7 feels empty after the drums drop out.
```

An agent reads `notes.md` after the listening pass, changes the named bars or tracks, runs
`npx toneweft check music` and `npx toneweft balance music/<song>.song`, and then asks for another
listen. Keep the
section heading exactly the file name so the page and the agent agree on which song a note belongs
to.

## 6. Hand-editing tips

- Keep the header keys in the documented order; the parser rejects unknown keys.
- Keep one track's bars on the same line count as the others. Long lines are fine, but a newline
  does not start a new bar.
- Use `|` at every bar boundary. Let `check:songs` report a bar that does not add up.
- Write the duration on the first note of a phrase and let later notes inherit it, unless the
  rhythm changes.
- Put a `# chords:` line above the tracks when the harmony is deliberate. It makes the off-chord
  report useful.
- Explain deliberate clashes where they happen, with `# ok`, so the next check run does not
  re-report them as new.
- Change one layer or one section per listening pass. A large rewrite makes the notes useless.

## 7. Wire the songs into a game

Load the parsed song once per cue and reuse the engine. Route it through the host music bus and
disable Toneweft's master chain when the game already limits its mix:

```ts
const engine = new Engine(ctx, { destination: musicBus, masterChain: false });
engine.load(parsed.song); // applies the song's loop: header
engine.setLayerVolume('boss', 0);
engine.play();

// The boss enters. Fade the layer instead of loading a second song.
engine.setLayerVolume('boss', 1, 1.5);

// The boss leaves.
engine.setLayerVolume('boss', 0, 1.5);
```

Call `engine.dispose()` when the scene tears down. Do not close the host `AudioContext`; the game
owns it and its SFX. Start playback only after the first user gesture has resumed the context.

### Ship audio files

Playing songs live is right while you write them. Before the game ships, bake them to audio files, so
players' devices don't run the synth:

```bash
npx toneweft bake music --out public/music   # again after every edit; unchanged songs are skipped
npx toneweft bake music --out public/music --check   # in the game's tests: fails if one is out of date
```

Play them with `loadBakedCue()` and `BakedPlayer`: [baked-files.md](baked-files.md).

## 8. Sound effects

Sound effects have their own format and player; they are not tracks in a song. Write one `.sfx`
file in the music folder, with one `sfx <name>` block per sound. The full syntax is in
[sfx-format.md](sfx-format.md).

```text
sfx hit
  noise bandpass 900>450 dur=0.1 vol=0.16
  tone triangle 160>80 dur=0.1 vol=0.16 verb=0.25
  vary pitch=6 vol=10
  limit voices=4 gap=0.03
```

Then:

```bash
npx toneweft check music                 # songs and .sfx files
npx toneweft sfx music/hit.sfx           # length, peak, loudness and repeat stacking
npx toneweft audition music              # listen to sounds and try ×8
```

Fix any `clip` or `spam-clip` flag from `sfx`, and use `limit` on sounds that can fire many times
in one frame. On the audition page, an `.sfx` card has one button per sound and a `×8` button that
plays it eight times 12 ms apart and reports how many plays the limit accepted.

Wire the bank into an `Sfx` player on the game's SFX bus. Keep the music `Engine` separate:

```ts
const sfx = new Sfx(ctx, { destination: sfxBus, reverb: sfxReverb });
sfx.load(parsedSfx.bank);
sfx.play('hit');
```

Call `sfx.dispose()` when the scene tears down; it stops its voices and leaves the shared context
open.
