# Sound effects

Toneweft sound effects live in `.sfx` files and play through `Sfx`, separate from the music
`Engine`. A game usually routes them to its own SFX bus.

## Example

```text
sfx hit
  noise bandpass 900>450 dur=0.1 vol=0.16
  tone triangle 160>80 dur=0.1 vol=0.16 verb=0.25
  vary pitch=6 vol=10
  limit voices=4 gap=0.03

sfx heal
  notes sine C5 E5 G5 step=0.06 dur=0.35 vol=0.08 glide=1.15 verb=0.25

sfx click
  tone triangle 700>630 dur=0.06 vol=0.06 verb=0.25
  vary pitch=3
  limit voices=2 gap=0.04
```

## Starter bank

`STARTER_SFX` (exported from `toneweft`) is a ready `.sfx` text with 20 common game sounds: `click`,
`hover`, `confirm`, `back`, `error`, `hit`, `crit`, `block`, `heal`, `powerup`, `ult`, `coin`,
`pickup`, `jump`, `land`, `explode`, `laser`, `boss`, `victory`, `defeat`. Parse it with
`parseSfx(STARTER_SFX)` and load the bank, or copy the blocks you need into the project's `.sfx`
file and retune them.

## Workflow

1. Read the installed `node_modules/toneweft/docs/sfx-format.md` before writing a bank. It lists
   every keyword, option, default and range.
2. Put the `.sfx` file next to the project's songs, usually in `music/`.
3. Run `npx toneweft check music`. A `.sfx` parse error fails the command with line numbers.
4. Run `npx toneweft sfx music/<file>.sfx`. It prints length, peak, RMS loudness, the peak of eight
   rapid repeats and how many repeats the `limit` accepted. Fix every `clip` (single peak over
   −1 dBFS) and `spam-clip` (repeat peak over −1 dBFS).
5. Ask the person to audition the bank with `npx toneweft audition music`. Each `.sfx` card has a
   button per sound and a **×8** button that reports `played k/8`, so both the sound and its repeat
   limit can be judged.
6. Wire the bank with one `Sfx` player per page or scene, on the game's SFX bus.

## Craft notes

- Start with a short attack on impacts; the default `0.01` is already short, but a click or UI
  sound may want `attack=0`.
- Use `vary` on any sound heard often, so repeated footsteps, hits or pickups do not sound
  mechanical. Keep pitch variation small (a few percent) for UI sounds.
- Use `limit` on anything that can fire many times per frame or per input event. `voices` caps the
  number still sounding and `gap` stops the same sound from stacking.
- Mix UI sounds quieter than combat sounds. `npx toneweft sfx` reports loudness so the bank can be
  matched without guessing.
- Build stingers and pickups with `notes` and `step`; build impacts and whooshes with `noise` and a
  frequency glide.
- A long sound (over 3 s) is flagged. Boss or ambience beds belong in music, not in one-shot SFX.

## Wiring

```ts
import { Sfx, parseSfx } from 'toneweft';

const parsed = parseSfx(sfxText);
if (!parsed.ok) throw new Error(parsed.errors.join('; '));

const sfxBus = ctx.createGain();
const sfxReverb = ctx.createGain(); // the host's reverb input, or a convolver
sfxBus.connect(ctx.destination);
sfxReverb.connect(ctx.destination);

const sfx = new Sfx(ctx, { destination: sfxBus, reverb: sfxReverb });
sfx.load(parsed.bank);

sfx.play('hit');
sfx.play('hit', { pitch: 0.9, volume: 0.8 });

// Scene teardown: stop the sounds, keep the shared context.
sfx.dispose();
```

Call `play` only after the host has resumed its `AudioContext` on a user gesture. `Sfx` never
creates a context and never closes one.
