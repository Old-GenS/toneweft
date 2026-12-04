## Goal

Toneweft (browser-first text-score music engine) can bend a single note only to whole semitones,
and each bend point glides for at most 0.1 s. Add three general song-format features to bends so
that guitar music (and anything else) can express real bend curves:

1. **Cents on bend targets.** A bend target pitch may carry a cents offset written right after the
   octave, `[+-]N c`, N 1 to 99: `G4/8^ G4+50c/4` bends a quarter tone, `B4/8^ C5-25c/4` bends to 25
   cents flat of C5. Allowed only on a note that is the target of a `^`/`^^` bend, and on tie
   continuations of that target (which must repeat the same cents). Anywhere else it is an error.
2. **Slow glides with `^^`.** `^^` after a note is a bend whose glide lasts the whole written
   duration of the next token: `G4/16^^ A4/4~ A4/4` starts G, glides to A across the A4 quarter
   note (arriving at its end), then holds A for a quarter. `^` keeps its current meaning (glide over
   `min(0.1 s, segment / 2)`). `^` and `^^` may be mixed in one chain.
3. **Chord bends.** A chord may bend to a chord with the same number of notes as written:
   `[G4 B4]/8^ [A4 B4]/4` bends G4 to A4 while B4 holds. Voices pair lowest to lowest by sorted
   pitch; the target is sorted but **not** deduplicated, so a unison bend works:
   `[A4 B4]/8^ [B4 B4]/4`. Cents and `^^` work on chord bends too. A chord bending to a single note,
   or a single note to a chord, or chords of different sizes, stays an error.

Existing songs must parse to exactly the same `Song` as before (same keys, same values).

Read `AGENTS.md`, `README.md`, `docs/song-format.md` ("Notes and durations", "Ties and bends"),
`docs/plan.md` (5.3), `src/music/song.ts` (`Note`, `parseSuffixWithPitches`, `parseNoteToken`, the
pending tie/bend state machine around `addBend`), `src/music/timing.ts`, `src/audio/curves.ts`
(`bendGlide`), `src/audio/voices.ts` (`scheduleBends` in `playSynth`), `src/audio/engine.ts`
(`scheduleNote`), `tests/song.test.ts` ("bends"), `tests/timing.test.ts`,
`tests/engine-options.test.ts` (`FakeContext`), `tests/curves.test.ts`, and
`skills/toneweft/SKILL.md`. AGENTS.md's rules apply.

## Files to touch

- `src/music/song.ts`: parsing and the `Note` bend shape
- `src/music/timing.ts`: `ScheduledNote` bend shape
- `src/audio/curves.ts`: new pure `bendRamp()`
- `src/audio/voices.ts`: use `bendRamp()`, take per-voice bends
- `src/audio/engine.ts`: pass each pitch its own bend targets
- `tests/song.test.ts`, `tests/timing.test.ts`, `tests/curves.test.ts`,
  `tests/engine-options.test.ts`: new cases (existing cases must keep passing unchanged, except the
  `scheduleEight` helper may be adapted to the new `ScheduledNote` shape)
- `docs/song-format.md`, `README.md` (if it documents `Note` or bends), `docs/plan.md` (5.3
  current state, one bullet), `skills/toneweft/SKILL.md` (the one-line syntax summary)
- `examples/` only if `npm run check:songs` needs a sample; prefer none

## Steps

1. Run `npm ci`.
2. Types (`src/music/song.ts`): the `Note` bend point becomes

   ```ts
   bends?: {
     at: number;          // ticks from the note start, as now
     pitch: number;       // target MIDI pitch of the lowest voice; fractional with cents (69.5)
     pitches?: number[];  // only for chord bends: one target per note pitch, lowest first
     glide?: number;      // only for ^^: glide length in ticks (the target token's written ticks)
   }[];
   ```

   Keys `pitches` and `glide` are present only when they apply, so existing songs produce
   identical objects. `ScheduledNote.bends` (`src/music/timing.ts`) becomes
   `{ time: number; pitch: number; pitches?: number[]; glide?: number }[]` with `glide` in seconds
   (`tickToSeconds(song, note.tick + at + glideTicks) - tickToSeconds(song, note.tick + at)`), and
   the same presence rule. Doc comments on both.
3. Parsing (`src/music/song.ts`):
   - Pitch spelling: a pitch is `[A-G](#|b)?[0-8]` optionally followed by `[+-]\d{1,2}c` (1..99,
     `+0c`/`-0c` and 100+ are errors with a clear message). Accept it in single notes and inside
     chord brackets. The cents become a fraction of the MIDI pitch (`+50c` -> +0.5). Make sure a
     cents suffix is never confused with a tick offset (`G4/8+18` is still an offset; `G4+50c/8` is
     cents then duration). Drum tracks never take cents.
   - The parsed note token keeps, besides `pitches` (sorted, deduplicated, as now), `written`:
     the pitches sorted but not deduplicated, and `cents: boolean` (any pitch had cents).
   - Suffix: after the duration/staccato/offset/velocity, `~` is a tie, `^^` a slow bend, `^` a
     bend. `~^`, `^~`, `^^^` are unrecognised tokens.
   - Error `cents only on a bend target in track <id>` when a token with cents is neither the
     target of a pending bend nor a tie continuation of a pending tie whose `tiePitches` match it
     exactly (cents included). The note is still parsed without the cents (rounded pitch) so later
     errors stay sensible.
   - Chord bends: remove the `bend from a chord` error for chords. When the pending bend's source
     note has more than one pitch, the target must be a chord whose `written.length` equals the
     source `pitches.length`; otherwise error `bend between chords of different sizes in track
     <id>`. Single note -> chord stays `bend to a chord`; chord -> single note gets the new
     different-sizes error. The bend point gets `pitch: written[0]` and `pitches: written`.
   - `^^`: the bend point added for the next token gets `glide: <that token's ticks>`.
   - Ties after a bend target compare deduplicated sorted pitches including cents (so `[B4 B4]`
     continues as `[B4 B4]~` or `[B4]`; document that either spelling works); `tiePitches` for a
     chord target is its deduplicated `written`.
   - Bends to the same pitch (a hold point) keep working, including with `^^`.
4. `src/audio/curves.ts`: add pure

   ```ts
   export function bendRamp(
     bends: readonly { time: number; pitch: number; glide?: number }[],
     midi: number,
     duration: number,
     baseDetune: number,
   ): { time: number; value: number; ramp: boolean }[]
   ```

   returning the automation events the voices apply in order: first `{ time: 0, value: baseDetune,
   ramp: false }`, then per bend point a hold `{ time: bend.time, value: previous, ramp: false }`
   and a ramp `{ time: bend.time + glide, value: (bend.pitch - midi) * 100 + baseDetune, ramp: true
   }`, where `glide` is `bendGlide(segment)` for a point without `glide`, and
   `Math.max(0.005, Math.min(bend.glide, segment))` for a point with it (`segment` = time to the
   next point or to `duration`, as now). Times are relative to the note start. With no `glide`
   keys the events must equal what `scheduleBends` does today.
5. `src/audio/voices.ts`: `scheduleBends` applies `bendRamp()` events (`setValueAtTime` for
   `ramp: false`, `linearRampToValueAtTime` for `ramp: true`, each at `time + event.time`). The
   `bends` parameter of `playSynth` stays per voice: `{ time; pitch; glide? }[]`.
6. `src/audio/engine.ts` `scheduleNote`: for pitch index `i` of `note.pitches`, pass that voice
   `note.bends.map(b => ({ time: b.time, pitch: b.pitches ? b.pitches[i] : b.pitch, glide:
   b.glide }))` (omit `glide` when undefined). Single-note behaviour is unchanged.
7. Tests (new cases; all existing ones must pass as they are):
   - `tests/song.test.ts`: quarter-tone `G4/8^ G4+50c/8 r/4 r/2` gives `bends: [{ at: 480, pitch:
     67.5 }]`; `B4/8^ C5-25c/8~ C5-25c/4 r/2` gives pitch 71.75 and ticks 1440; cents on a plain
     note, on a bend source, on a tie continuation that changes the cents, `G4+0c`, `G4+100c`, and
     in a drums track are errors; `G4/8+18` still parses as an offset; `^^` gives
     `glide: 960` for `G4/8^^ A4/4 r/8 r/2` and no `glide` key for `^`; mixed chain
     `G4/16^^ A4/8^ G4/8 ...`; chord bend `[G4 B4]/8^ [A4 B4]/4` gives `pitches: [67, 71]` and
     `bends: [{ at: 480, pitch: 69, pitches: [69, 71] }]`; unison `[A4 B4]/8^ [B4 B4]/8~ [B4]/4`;
     chord with cents and `^^`; different sizes and chord -> single note are errors; single -> chord
     is still `bend to a chord`.
   - `tests/timing.test.ts`: `glide` converted to seconds at a known tempo, including across a
     tempo change if the file already has a tempo-change helper; `pitches` passed through.
   - `tests/curves.test.ts`: `bendRamp` with no glide keys matches today's schedule for two
     points; a `glide` point ramps over the given seconds; `glide` longer than the segment is cut
     to the segment; fractional pitch gives 50 cents.
   - `tests/engine-options.test.ts`: extend `FakeContext`'s param fake only if needed to record
     detune events, then check that a chord bend schedules a ramp to +200 cents on the bent voice
     and none on the held voice. If the fake cannot be extended without large changes, skip this
     case and say so in the report.
8. Docs: `docs/song-format.md` "Notes and durations" mentions the cents suffix (bend targets only)
   and "Ties and bends" documents cents, `^^` and chord bends with the examples from **Goal**,
   including that voices pair lowest to lowest and what a crossing bend does (pairing by sorted
   order). `skills/toneweft/SKILL.md` syntax line gains `^^` slow bend, chord bends, `+50c` cents on
   bend targets. `docs/plan.md` 5.3: one bullet. README only if it documents the `Note` shape.
   `tests/docs.test.ts` must pass.
9. Run the Acceptance commands and write the report, including the parsed `bends` of the Goal's
   examples printed with a small `node -e` / `npx tsx`-free script (use the built
   `dist/toneweft.js` from `npm run build:lib`).

## Acceptance

- `npm test` exits 0.
- `npm run typecheck` exits 0.
- `npm run build` exits 0.
- `npm run build:lib` exits 0.
- `npm run check:songs` exits 0.
- `git diff --stat -- src/audio/instruments.ts src/audio/styles.ts src/audio/patch-levels.ts`
  prints nothing.

## Parallel work

None — do it sequentially.

## Constraints

- Do not commit, push, or switch branches.
- A step may touch a file outside **Files to touch** when it has to, but list every such file in
  the report under "outside the plan", one line each saying why.
- No runtime dependencies; `src/music/` stays free of DOM and audio, `bendRamp` is pure.
- Every existing song must parse to an identical `Song` (no new keys on unbent notes or plain
  bends). Don't change any instrument, style, gain, `BEND_GLIDE`, or the sound of existing songs.
- Code style as the repo: TypeScript strict, LF, UTF-8, 2-space indents, prose at 100 columns.
- The only checks to run are the Acceptance commands (plus the report's `node` print of parsed
  bends); don't write or run extra end-to-end tests, and don't run a script against a server or
  service the plan doesn't set up for it. `npm run check:game-api` has known pre-existing failures:
  don't run it. If something outside Acceptance fails, note it in the report and finish.

## Out of scope

- Cents on notes that are not bend targets (general microtonal pitches).
- Vibrato, whammy bar, slides between separate attacks, pitch curves other than linear ramps.
- Tabweft changes (planned separately once this lands).

## If blocked

If the tie/bend state machine cannot take chord bends without a large rewrite, implement cents and
`^^` fully, leave chord bends as an error, and explain in the report exactly what blocked it. If a
grammar rule above clashes with an existing token form (a test in `tests/song.test.ts` breaks),
keep the existing form working, change the new syntax minimally, and say which spelling you used.
