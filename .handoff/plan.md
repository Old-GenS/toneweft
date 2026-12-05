## Goal

Toneweft (browser-first text-score music engine) plays each note for exactly its written length
(half of it when staccato). Instruments such as guitar (let ring), harp and sustained piano need a
note to keep sounding after the next note starts. Add a general **ring** mark: `=` and a duration
right after a note's duration sets how long the note sounds, measured from its own start, without
changing the time it takes in the bar:

```text
C4/8=/2 E4/8=/4. G4/4 r/2
[C4 E4]/4=/1 r/2.
```

`C4/8=/2` takes an eighth of the bar, sounds for a half note and overlaps the notes after it. A
ring shorter than or equal to the written length changes nothing. Existing songs must parse to
exactly the same `Song` as before.

Read `AGENTS.md`, `README.md`, `docs/song-format.md` ("Notes and durations", "Ties and bends"),
`docs/plan.md` (5.3), `src/music/song.ts` (`Note`, `parseSuffixWithPitches`, the pending tie/bend
state machine), `src/music/timing.ts` (`buildTimeline`), `src/audio/engine.ts` (`scheduleNote`,
voice bookkeeping), `tests/song.test.ts`, `tests/timing.test.ts` and `skills/toneweft/SKILL.md`.
AGENTS.md's rules apply.

## Files to touch

- `src/music/song.ts`: parse `=`, `Note.ring`
- `src/music/timing.ts`: sounding duration from `ring`
- `src/audio/engine.ts`: only if voice bookkeeping assumes a note ends before the next one starts
- `tests/song.test.ts`, `tests/timing.test.ts`: new cases
- `docs/song-format.md`, `docs/plan.md` (5.3, one bullet), `skills/toneweft/SKILL.md` (syntax
  line)

## Steps

1. Run `npm ci`.
2. Parsing (`src/music/song.ts`): in the note suffix, after the duration and before the staccato
   mark, accept `=` followed by a duration in the same syntax as note durations (`/1` to `/64`,
   `.`, `..`, `t`). The suffix order becomes duration, ring, staccato, offset, velocity, tie/bend.
   Errors: `=` without a valid duration (`invalid ring in '<token>'`), a ring with staccato
   (`ring and staccato on one note in track <id>`), a ring in a drums track (`ring in a drums track
   <id>`). A ring works on single notes and chords.
3. `Note` gets `ring?: number`: how many ticks the note sounds from its start, present only when a
   ring longer than the note's written ticks was given. For a tie or bend chain (merged into one
   `Note`), a ring on a token counts from that token's start: the merged note's `ring` is
   `tokenStartTick - note.tick + ringTicks`, kept only when larger than the merged note's ticks
   (when several tokens of a chain have rings, the largest result wins). A ring on a token that is
   not the last of its chain still counts that way. Doc comment on the field.
4. `src/music/timing.ts`: a note with `ring` sounds from its start to
   `tickToSeconds(song, note.tick + note.ring)` (respecting tempo changes) instead of its written
   end; offsets shift the start as now. `ScheduledNote` keeps its shape (`duration` is the sounding
   length). Notes without `ring` are unchanged.
5. `src/audio/engine.ts`: check that overlapping voices of one track (same or different pitch) each
   play and release on their own and are stopped correctly by `stop()`, seeking and loop restarts;
   change only what is needed for that, and say what in the report.
6. Tests:
   - `tests/song.test.ts`: `C4/8=/2 ...` gives `ring: 1920` and `ticks: 480`; `[C4 E4]/4=/1` gives
     `ring: 3840`; `C4/2=/4` has no `ring` key; `C4/8=/2'`, `C4/8=` and `k/8=/2` (drums) are errors;
     a tie chain `C4/4~ C4/4=/2 r/2` gives ticks 1920 and ring 2880; a bend chain with a ring on its
     last token; a ring with offset and velocity `C4/8=/2+10:90`; notes without a ring have no
     `ring` key.
   - `tests/timing.test.ts`: a ring's sounding duration in seconds at a known tempo and across a
     tempo change; the next note still starts at its written time.
7. Docs: `docs/song-format.md` documents the ring mark with the examples above (in "Notes and
   durations", after staccato), including how it counts in tie and bend chains and that it cannot
   combine with staccato or appear in drums. `skills/toneweft/SKILL.md` syntax line gains
   `=/2 ring (sounds a half note, takes its written time)`. `docs/plan.md` 5.3: one bullet.
   `tests/docs.test.ts` must pass.
8. Run the Acceptance commands and write the report, including the parsed notes of the Goal's
   examples printed from the built `dist/toneweft.js` with a small `node --input-type=module`
   script.

## Acceptance

- `npm test` exits 0.
- `npm run typecheck` exits 0.
- `npm run build` exits 0.
- `npm run build:lib` exits 0.
- `npm run check:songs` exits 0.
- `git diff --stat -- src/audio/instruments.ts src/audio/styles.ts src/audio/patch-levels.ts
  src/audio/voices.ts` prints nothing.

## Parallel work

None — do it sequentially.

## Constraints

- Do not commit, push, or switch branches.
- A step may touch a file outside **Files to touch** when it has to, but list every such file in
  the report under "outside the plan", one line each saying why.
- No runtime dependencies; `src/music/` stays free of DOM and audio.
- Every existing song must parse to an identical `Song` (no new keys on notes without a ring).
  Don't change any instrument, style, gain or the sound of existing songs.
- Code style as the repo: TypeScript strict, LF, UTF-8, 2-space indents, prose at 100 columns.
- The only checks to run are the Acceptance commands (plus the report's `node` print); don't write
  or run extra end-to-end tests, and don't run a script against a server or service the plan
  doesn't set up for it. `npm run check:game-api` has known pre-existing failures: don't run it.
  If something outside Acceptance fails, note it in the report and finish.

## Out of scope

- A track-wide or bar-wide sustain pedal, damping rules, release-time changes.
- Tabweft changes (planned separately once this lands).

## If blocked

If `=` clashes with an existing token form (a test in `tests/song.test.ts` breaks), keep the
existing form working, pick the nearest unused mark, and say which spelling you used. If the
engine cannot run overlapping voices of one track without a large change, stop and report what
blocks it.
