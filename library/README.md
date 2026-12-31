# Music library (trial)

Ready-made pieces a game can pick from, mix and change. The npm package ships the songs and sounds for a
game to copy ([docs/games.md](../docs/games.md)). The labels and sets stay here: they are a trial, and the
library will become its own package if it grows.

| Folder | What it holds |
| --- | --- |
| `pieces/` | One `<name>.song` per piece, with its labels in `<name>.json`. |
| `sounds/` | `everyday.sfx`: shots, bells and daily life, to copy one block at a time. Most are measured from recordings (`npm run measure -- effects`): never edit those by hand here. |
| | `scifi.sfx`: weapons, shields and ship sounds. Mostly written by hand; the lines under `# Measured from` are not. |
| `sets/` | Lists of pieces that go well together. A set holds no music. |
| `vocabulary.json` | The words the `use` and `mood` labels may use. |

## Labels

A label file says only what the song can't: key, tempo, loop, style and layers are read from the
`.song`, so nothing is written down twice.

- `use`: what the piece is for.
- `mood`: how it feels.
- `energy`: 1 (still) to 5 (all-out) for each layer, when it and the layers before it play. A piece
  with a `boss` layer covers a fight without a second song.

## Rules

`tests/library.test.ts` enforces the first five.

1. The engine never imports the library, and the npm package ships only `pieces/*.song` and
   `sounds/*.sfx`, as files to copy.
2. Every piece stands alone. It names no other piece, and only sets point at pieces.
3. Every piece has labels, all from the vocabulary, with an energy for each of its layers.
4. Every piece is a game cue: it has a `loop:` header and `toneweft check` gives no warnings.
5. A set names only pieces that exist.
6. A game gets copies of the pieces it picks. It never depends on the library at run time, so an
   update here can't change a shipped game.
7. Keep it light: games need the CPU. Measure with `npm run song-cpu -- <song> --tracks` before a piece
   goes in, on one machine for the whole library, and aim for about what The Ninth Bell costs, or less. What costs
   most is notes that overlap, so give fast parts an instrument with a short tail and few oscillators,
   and avoid `string-section` for them. Use measured instruments (`toneweft check <song> --detail` counts them) only for
   sparse parts: they are several times dearer in browsers without AudioWorklet.
8. A set may share a short motif between its pieces, but each must make sense without the others.

Check a piece with `npx toneweft check library/pieces/<name>.song`, then have a person listen before it goes in a set.
