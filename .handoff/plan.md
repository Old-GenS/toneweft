## Goal

Add sound effects to Toneweft: a plain-text `.sfx` format, a parser, an `Sfx` one-shot player
separate from the music `Engine`, `toneweft check` support for `.sfx` files, a browser levels tool
(`npx toneweft sfx <file>`), an SFX section on the audition page, and docs plus agent-skill
updates. A game routes `Sfx` to its own SFX bus and calls `sfx.play('hit')`.

## Files to touch

- `src/sfx/parse.ts` — new: types and `parseSfx` (pure, no Web Audio)
- `src/audio/sfx.ts` — new: `Sfx` player
- `src/index.ts` — export both
- `examples/demo.sfx` — new (content in step 1)
- `tests/sfx.test.ts` — new
- `tools/cli/check.ts`, `tests/cli.test.ts`
- `tools/browser/sfx-api.mjs` — new (player check)
- `tools/browser/sfx-levels.mjs` — new (levels tool)
- `bin/toneweft.mjs` — `sfx` command
- `package.json` — scripts `check:sfx`, `sfx`
- `tools/audition/server.mjs`, `tools/audition/audition.ts`, `tools/audition/index.html`,
  `tools/browser/audition.mjs`
- `docs/sfx-format.md` — new
- `README.md`, `AGENTS.md`, `tools/README.md`, `docs/workflow.md`, `docs/plan.md`
- `skills/toneweft/SKILL.md`, `skills/toneweft/references/sfx.md` — new
- `tests/docs.test.ts`

## Steps

1. Run `npm ci`. Create `examples/demo.sfx` with exactly this content:

   ```text
   # Toneweft sound-effect demo: one block per sound.
   sfx hit
     noise bandpass 900>450 dur=0.1 vol=0.16
     tone triangle 160>80 dur=0.1 vol=0.16 verb=0.25
     vary pitch=6 vol=10
     limit voices=4 gap=0.03

   sfx crit
     noise bandpass 1200>480 dur=0.16 vol=0.24
     tone square 220>77 dur=0.18 vol=0.2 verb=0.25
     tone triangle 110>55 dur=0.22 vol=0.18 verb=0.25
     vary pitch=5 vol=8

   sfx heal
     notes sine C5 E5 G5 step=0.06 dur=0.35 vol=0.08 glide=1.15 verb=0.25

   sfx click
     tone triangle 700>630 dur=0.06 vol=0.06 verb=0.25
     vary pitch=3
     limit voices=2 gap=0.04

   sfx boss
     tone sawtooth 70>56 dur=1.2 vol=0.2 verb=0.25
     tone triangle 140>126 dur=1.0 vol=0.1 at=0.1 verb=0.25
     noise lowpass 300>150 dur=1.0 vol=0.15
     limit voices=1

   sfx levelup
     notes sine C5 E5 G5 C6 E6 step=0.08 dur=0.4 vol=0.09 glide=1.02 verb=0.25
     limit voices=1
   ```

2. **Format and parser** `src/sfx/parse.ts`. Grammar, line by line (leading whitespace ignored;
   blank lines and lines whose first non-space character is `#` ignored; a `#` after content is
   NOT a comment and is an error):
   - `sfx <name>` starts a sound. Name matches `^[a-z0-9][a-z0-9_-]*$`, unique per file.
   - `tone <wave> <freq>[><freq>] dur=<s> vol=<v> [at=<s>] [attack=<s>] [verb=<v>]`;
     wave ∈ `sine triangle square sawtooth`.
   - `noise <filter> <freq>[><freq>] dur=<s> vol=<v> [at=<s>] [attack=<s>] [q=<n>] [verb=<v>]`;
     filter ∈ `lowpass highpass bandpass`. Frequencies are the filter cutoff.
   - `notes <wave> <note> <note>... dur=<s> vol=<v> [step=<s>] [glide=<ratio>] [at=<s>]
     [attack=<s>] [verb=<v>]` expands to one tone per note, the i-th at `at + i*step`, each
     gliding from its frequency to `frequency*glide` (no glide when `glide` absent or 1).
   - `<freq>` is a number in Hz or a note name parsed with `parsePitch` + `midiToFreq` from
     `src/music/pitch.ts`. `a>b` = exponential glide from a to b over the layer's `dur`.
   - `vary [pitch=<pct>] [vol=<pct>]` and `limit [voices=<n>] [gap=<s>]` set sound options; each
     at most once per sound.
   - Ranges (out of range = error): freq 20–20000, dur > 0 and ≤ 5, vol > 0 and ≤ 1, at 0–5,
     attack 0–1, q 0.0001–30, verb 0–1, step 0–2, glide 0.05–20 and every glided end frequency
     20–20000, vary pct 0–50, voices integer 1–32, gap 0–2.
   - Defaults: at 0; attack 0.01 for tone/notes, 0 for noise; q 1; verb 0; step 0; vary 0/0;
     voices 6; gap 0.015.
   - Errors: unknown keyword, unknown or duplicate option, missing `dur`/`vol`, a layer/vary/limit
     line before any `sfx`, a sound with no layers, duplicate name, an empty file (no sounds).
     Each error is `line <n>: <message>`; collect all errors, don't stop at the first.
   - Types and API (export all):
     ```ts
     export type SfxWave = 'sine' | 'triangle' | 'square' | 'sawtooth';
     export type SfxFilter = 'lowpass' | 'highpass' | 'bandpass';
     export interface SfxLayer { kind: 'tone' | 'noise'; wave?: SfxWave; filter?: SfxFilter;
       from: number; to: number; at: number; dur: number; vol: number; attack: number;
       q: number; verb: number; }            // notes are already expanded to tone layers
     export interface SfxSound { name: string; line: number; layers: SfxLayer[];
       vary: { pitch: number; vol: number }; voices: number; gap: number; length: number; }
       // length = max(at + dur) over layers
     export interface SfxBank { sounds: SfxSound[]; }
     export type SfxParseResult = { ok: true; bank: SfxBank } | { ok: false; errors: string[] };
     export function parseSfx(text: string): SfxParseResult;
     ```

3. **Player** `src/audio/sfx.ts`:
   ```ts
   export interface SfxOptions { destination: AudioNode; reverb?: AudioNode;
     random?: () => number; }               // random defaults to Math.random
   export interface SfxPlayOptions { volume?: number; pitch?: number; when?: number; }
   export class Sfx {
     constructor(ctx: BaseAudioContext, options: SfxOptions);
     load(bank: SfxBank): void;             // replaces the bank, resets limit state
     has(name: string): boolean;
     get names(): string[];                 // in file order
     play(name: string, options?: SfxPlayOptions): boolean;
     dispose(): void;                       // stops every playing voice; does not close ctx
     get disposed(): boolean;
   }
   ```
   - `play` returns false (no throw, no sound) for an unknown name, after `dispose`, or when a
     limit drops it; true otherwise. Never touches any `Engine`.
   - Time `t = options.when ?? ctx.currentTime`. Limits are judged at `t` per sound name: drop if
     `t - lastAccepted < gap`, or if the number of accepted plays still sounding at `t` (each
     sounds until `start + length + 0.05`) is ≥ `voices`. Drop the new play; never steal.
   - Variation: `r() = random()*2 - 1`; `pitchMul = (options.pitch ?? 1) * (1 + r()*vary.pitch/100)`;
     `volMul = (options.volume ?? 1) * (1 + r()*vary.vol/100)`. One draw each per play, applied to
     every layer's from/to/vol. `random` returning 0.5 means no variation.
   - Tone layer (matches Emberfall's current sfxTone exactly): oscillator of `wave`;
     `frequency.setValueAtTime(from, s)`; if `to !== from`
     `exponentialRampToValueAtTime(max(20, to), s + dur)`; gain `setValueAtTime(0.0001, s)`, then
     if attack > 0 `linearRampToValueAtTime(vol, s + attack)` else `setValueAtTime(vol, s)`; then
     `exponentialRampToValueAtTime(0.0001, s + dur)`; start `s`, stop `s + dur + 0.05`, where
     `s = t + at`.
   - Noise layer (matches sfxNoise): looping buffer source of a 1.5 s mono white-noise buffer
     (created once per `Sfx`) → biquad `filter` with `Q = q`, frequency set/ramped like the tone
     (floor 40) → gain with the same envelope as the tone → output; start `s`, stop
     `s + dur + 0.05`.
   - Each layer's gain connects to `destination`; if `verb > 0` and `reverb` is given, also
     through a new GainNode of value `verb` to `reverb`. Disconnect a voice's nodes in its
     source's `onended`. `dispose` stops and disconnects everything still playing.

4. `src/index.ts`: `export * from './sfx/parse';` and
   `export { Sfx } from './audio/sfx'; export type { SfxOptions, SfxPlayOptions } from './audio/sfx';`

5. **`tests/sfx.test.ts`** (Vitest, parser only): `examples/demo.sfx` parses with 6 sounds in
   order `hit crit heal click boss levelup`; `heal` has 3 tone layers at 0, 0.06, 0.12 with
   `to ≈ from*1.15` and `from ≈ 523.25`; `hit` vary/voices/gap as written and defaults applied
   to `heal` (voices 6, gap 0.015); `boss` length 1.2; errors with line numbers for: unknown
   keyword, `vol=2`, a duplicate name, a layer before `sfx`, a missing `dur`, a trailing `# note`
   on a layer line, an empty file.

6. **`tools/cli/check.ts`**: also pick up `*.sfx` files (folder: directly in it, sorted after the
   songs; a single target may be a `.sfx` file). Per sfx file one line:
   `${file.padEnd(30)} ${N} sounds` or `${file}: PARSE ERROR ${errors.join('; ')}`; parse
   errors count in the parse-error total. Summary line: unchanged
   (`N songs, M parse errors`) when there are no sfx files, else
   `N songs, K sfx files, M parse errors`. Code 1 if any parse error, a chord-map error, or no
   songs and no sfx files. Output for song-only folders must not change.
   `tests/cli.test.ts`: keep existing tests passing; add: `examples` output contains `demo.sfx`
   and `6 sounds` and `1 songs, 1 sfx files, 0 parse errors`; a temp folder with only a valid
   `.sfx` → code 0; a temp folder with a broken `.sfx` → code 1 and `PARSE ERROR`; target
   `examples/demo.sfx` → code 0.

7. **`tools/browser/sfx-api.mjs`** (`npm run check:sfx`): same structure as
   `tools/browser/game-api.mjs` (`startServer` from `./server.mjs`, `openEdge` from `./cdp.mjs`,
   import `src/` modules in the page, print one JSON line per check, last line `{"ok":true}` or
   `{"ok":false}` with exit 1; close browser and server in `finally`). Use `OfflineAudioContext`
   renders. Checks:
   - `names`: demo bank loads; `names` is the 6 names; `has('hit')` true, `has('nope')` false;
     `play('nope')` returns false without throwing.
   - `output`: `play('hit', {when: 0})` into destination → rendered peak > 0.01.
   - `reverb`: with destination = a gain of 0 and `reverb` = a gain to ctx.destination: `hit`
     (has a verb tone) renders peak > 0.001; a bank with one noise-only sound (verb 0) renders
     peak < 1e-6.
   - `limits`: a bank `sfx a\n tone sine 440 dur=0.2 vol=0.1\n limit voices=2 gap=0` → plays at
     when 0,0,0 return true,true,false; and at 0.3 → true. A bank with `limit voices=8 gap=0.05`
     → when 0 true, 0.01 false, 0.06 true.
   - `vary`: `hit` rendered with `random: () => 0` vs `random: () => 1` gives peaks that differ
     by > 5%.
   - `dispose`: after `dispose()`, `disposed` true, `play('hit')` false, and the context is not
     closed (use a real `AudioContext` here, then close it yourself).
   - `load`: loading a second bank replaces `names`.

8. **`tools/browser/sfx-levels.mjs <file.sfx>`** (`npm run sfx -- <file>`, CLI `sfx`): same
   server/browser setup as `balance.mjs`. Read the file in Node, send its text to the page,
   parse there (exit 1 with the line-numbered errors on failure). For each sound render in an
   `OfflineAudioContext` (44100 Hz, mono, length = sound length + 0.5 s), `random: () => 0.5`,
   no reverb, one play at 0. Then a spam render: 8 plays at `when = i*0.012`, seeded random
   (mulberry32, seed 1), limits applied. Print a table, one row per sound:
   `name  length  peak  loudness  spam-peak  played  flags` where length = seconds until the last
   sample with |x| ≥ 0.001, peak and spam-peak in dBFS (one decimal), loudness = RMS dBFS over
   that length, played = accepted plays of 8. Flags: `clip` (peak > −1 dBFS), `spam-clip`
   (spam-peak > −1 dBFS), `long` (length > 3 s). After the table print the loudest and quietest
   sound by loudness and the dB spread. Exit 1 if any `clip` or `spam-clip`, else 0.

9. **`bin/toneweft.mjs`**: add `sfx <file.sfx>   Render each sound and report peak, loudness and
   repeat stacking` to USAGE and a `sfx` command that does what `balance` does (requireVite,
   spawn `tools/browser/sfx-levels.mjs` with the absolute path, inherit stdio, exit with its
   code). Update the `check` usage line to `<dir|song|sfx>`. package.json scripts:
   `"check:sfx": "node tools/browser/sfx-api.mjs"`, `"sfx": "node tools/browser/sfx-levels.mjs"`.

10. **Audition**:
    - `server.mjs`: `GET /__audition/sfx` → `[{ file, text }]` for every `*.sfx` directly in the
      folder, sorted. The watcher also sends `audition:changed` for `.sfx` files.
    - `audition.ts`: after the song cards, one card per `.sfx` file (class `card sfx-card`,
      `data-file`): file name, parse errors in the card's `.error` element, one button per sound
      (`data-sfx="<name>"`, label = name) that calls `play(name)`, and per sound a `×8` button
      (`data-spam="<name>"`) that plays it 8 times 12 ms apart and shows `played k/8` in the card's
      `.status`. One `Sfx` per page on the same `AudioContext` the page already uses, connected to
      the context destination (no reverb). Live reload re-renders an sfx card when its file
      changes. Expose `window.__audition.sfx` (the `Sfx`, or null before first use is fine if
      created lazily on first click) and `window.__audition.sfxCards` (`[{ file, names }]`).
    - `index.html`: header text mentions `.song` and `.sfx` files.
    - `tools/browser/audition.mjs`: also copy `examples/demo.sfx` into the temp folder; check the
      sfx card exists with a `data-sfx="hit"` button, `__audition.sfxCards[0].names.length === 6`,
      clicking `hit` leaves `window.__audition.sfx` non-null, and clicking `×8` on `hit` shows a
      status matching `/played [1-8]\/8/`. Existing checks keep passing.

11. **Docs**:
    - `docs/sfx-format.md`: the full format from step 2 (every keyword, option, default and
      range), the envelope behaviour, variation and limits from step 3, and `examples/demo.sfx`
      as the example.
    - `README.md`: a **Sound effects** section: the format in brief with a link to
      `docs/sfx-format.md`, the `Sfx` API (constructor options, `load`, `play` and its options,
      `has`, `names`, `dispose`, `disposed`) with a short game example routing to an SFX bus and
      a reverb send, and `npx toneweft sfx <file>` in the Command line section; `check` now
      accepts `.sfx`. Add `check:sfx` and `sfx` to the Scripts table.
    - `docs/workflow.md`: a short **Sound effects** section (write `.sfx`, `npx toneweft check`,
      `npx toneweft sfx`, audition, wire `Sfx`).
    - `tools/README.md`: the two new tools.
    - `AGENTS.md`: Commands (`check:sfx`, `sfx`), Layout (`src/sfx/`, `src/audio/sfx.ts`), Current
      state (sound effects).
    - `docs/plan.md`: a new section `## 17. Sound effects` (format, player, tools, decisions:
      separate `.sfx` format, separate `Sfx` class, drop-not-steal limits, Emberfall port next),
      add it to Next steps, and add `check:sfx`/`sfx` to section 14 Commands.
    - `skills/toneweft/SKILL.md`: description also covers writing or revising game sound effects
      or `.sfx` files and playing them with `Sfx`; add a short **Sound effects** section pointing
      to `references/sfx.md` and listing `npx toneweft check <dir>` and `npx toneweft sfx <file>`.
    - `skills/toneweft/references/sfx.md`: workflow (read `docs/sfx-format.md`, write, check, run
      `sfx` and fix any `clip`/`spam-clip`, ask the person to audition with `×8`), craft notes
      (short attacks for impacts, `vary` on frequent sounds, `limit` on anything that can fire
      many times per frame, UI sounds quieter than combat sounds, stingers with `notes`), one
      example `.sfx` block in a ```text fence that parses, and the wiring example.
    - `tests/docs.test.ts`: require `npx toneweft sfx` in `README.md` and in `SKILL.md`; require
      each of `load`, `play`, `has`, `names`, `dispose`, `disposed` and `Sfx` in README's Sound
      effects section; require the scripts `check:sfx` and `sfx` in README; require the first
      ```text block in `skills/toneweft/references/sfx.md` to parse with `parseSfx`.

## Acceptance

From the repo root, bash, in order:

1. `npm test` exits 0 and the output includes `tests/sfx.test.ts`.
2. `npm run typecheck` exits 0.
3. `npm run build` exits 0.
4. `node bin/toneweft.mjs check examples` exits 0 and prints a line containing `demo.sfx` and
   `6 sounds`, and the line `1 songs, 1 sfx files, 0 parse errors`.
5. `node bin/toneweft.mjs sfx examples/demo.sfx` exits 0 and prints a row for each of
   `hit crit heal click boss levelup`.
6. `npm run check:sfx` exits 0 with last line `{"ok":true}`.
7. `npm run check:audition` exits 0 with last line `{"ok":true}`.
8. `npm run check:game-api` exits 0 with last line `{"ok":true}`.
9. `node bin/toneweft.mjs --help` prints a line containing `sfx <file.sfx>`.

## Parallel work

None — do it sequentially.

## Constraints

- Do not commit, push, or switch branches.
- A step may touch a file outside **Files to touch** when it has to; list each such file in the
  report under "outside the plan" with one line saying why.
- The only checks to run are the Acceptance commands; don't write or run extra end-to-end tests
  or run scripts against servers the plan doesn't set up.
- Do not change the music `Engine`, the song format, or any existing check's thresholds or output
  (except the `check` summary line when `.sfx` files are present, as in step 6).
- No new runtime `dependencies`.
- Browser checks: one browser at a time. If `openEdge` does not find a browser, set
  `BROWSER_PATH=/usr/lib64/chromium-browser/chromium-browser`.
- Delete temp folders the checks create.

## Out of scope

- Any change to Emberfall or other consumer projects.
- Publishing to npm; version bump.
- Sample/audio-file playback, spatial/pan options, music ducking.

## If blocked

Stop and write `.handoff/report.md` with what was done, the failing command and its output, and
the exact blocker. Do not weaken a check or change thresholds to pass.
