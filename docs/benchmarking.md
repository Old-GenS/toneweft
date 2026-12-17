# Benchmarking playback

Toneweft has three measurement layers. They answer different questions:

| Layer | Command | Answers | Does not answer |
|---|---|---|---|
| Offline work | `npm run bench:playback` | How much CPU work does a song's graph take per audio second? Did a change make measured instruments slower? | Will it glitch in real time, especially on Windows/DPC? |
| Live render | `npm run bench:realtime` | What does live playback cost on this machine: browser CPU, main-thread jank, audio-clock drift, callback interval jitter? | What happens on a different machine/audio driver? |
| Target machine | `npm run bench:target` (browser page) | What does the target machine report while playing the same fixture: render load, underruns (when the API is available), clock drift, main-thread jank? | A clean bill of health if the browser does not expose render capacity — use DevTools → Web Audio there too. |

Offline render is the right tool for **CPU work** and CI-style regression checks: it runs the real `Engine`, AudioWorklet and native Web Audio graph with fixed input, no audio device and no OS scheduler in the way. It is **not** a real-time glitch test: it has no deadlines, no driver/DPC stalls, and renders as fast as it can. A song can be 2× faster than realtime offline and still crackle live; slower than realtime offline is a clear warning sign, not a proof by itself. Keep the layers separate.

## Fixtures

`tools/bench/fixtures/` holds the fixture songs shared by all three layers:

| Fixture | What it is |
|---|---|
| `rest.song` | silent baseline (fixed engine graph + effects, no notes) |
| `guitar-1.song` / `guitar-5.song` | one vs five clean-guitar tracks, 3-note chords every beat |
| `piano-1.song` / `piano-5.song` | one vs five grand-piano tracks, same chords |
| `carol-5.song` | a 5-measured-track hymn-like mix (piano, clean guitar, concert harp, pizzicato, string bass) |
| `synth-5.song` | five native saw-lead lines — the cheap control |

Fixtures loop (`loop: 1-4`), so the real-time layers can play them continuously. Use the same fixtures when adding a case, so numbers stay comparable.

## Offline work benchmark

```bash
npm run bench:playback
npm run bench:playback -- --runs 3 --json tools/bench/baseline.json
npm run bench:playback -- --compare tools/bench/baseline.json
npm run bench:playback -- --only guitar-5,carol-5,synth-5 --runs 1
```

For each fixture it renders a 44.1 kHz stereo `OfflineAudioContext` through the real `Engine` (including the default master chain and a 2 s tail, like `renderSong`) one warm-up render plus `--runs` recorded renders (default 3), and reports the median:

- **ms/audio s** — render wall milliseconds per rendered audio second; lower is better.
- **× realtime** — rendered seconds ÷ wall seconds; higher is better.
- **vs synth-5** — median ÷ `synth-5` median; the hardware-independent ratio used for baseline comparisons.
- **load mean/peak** and **tracks** — written-duration `patchLoad` load and measured-track count from `tools/analysis/report.ts`. This does not yet include measured release tails (a known gap — see the playback CPU review plan).

`--json <file>` saves the full result. `--compare <file>` compares each measured fixture's **vs synth-5** ratio with a saved baseline and exits 1 if it regressed by more than `--threshold` percent (default 15). Only fixtures with measured tracks are gated; `rest` is information and `synth-5` is the reference. Ratios travel better between machines than absolute milliseconds; for strict absolute gates run both revisions on the same runner. The checked-in `tools/bench/baseline.json` was recorded on the Hetzner VPS/headless Chromium and is meant as a relative reference.

## Live real-time benchmark (headless)

```bash
npm run bench:realtime
npm run bench:realtime -- --fixture guitar-5 --seconds 12 --json out/realtime.json
```

This plays a fixture through a real `AudioContext` and the live `Engine`, sampling for `--seconds` after the 0.7 s start lead:

- **Browser CPU** — CPU seconds used by the browser process tree ÷ wall seconds (Linux `/proc`; includes main thread, audio thread and renderers). Subtract the `rest` fixture to estimate the incremental playback cost.
- **Main thread** — worst `requestAnimationFrame` gap during the window; spikes point at main-thread graph construction or warming stalls.
- **Audio clock** — `AudioContext.currentTime` advance vs wall time; a ratio away from 1 means the context clock is not keeping up with the wall clock in this environment.
- **Callback interval** — Chrome's CDP WebAudio `callbackIntervalMean` / `Variance`; jitter grows when the audio thread is under pressure.
- **CDP `renderCapacity`** — recorded for reference only. In headless Chromium it did not scale with added worklet nodes (one node reported more than thirty), so it is **not** used as a gate. Do not build thresholds on it.

Caveats: this is still this machine's headless Chromium (no Windows DPC, no device/driver-specific behaviour). Headless Chromium reported `performance` as undefined inside AudioWorklet code, so per-block CPU timing inside a worklet is not reliable; use the process CPU and DevTools metrics instead.

## Target-machine test page

For the machine that actually crackles (the Windows/DPC box, a phone, a Mac):

```bash
npm run bench:target
```

That starts Vite and opens `tools/bench/target.html`. Click **Run 30 s test**; it plays `carol-5` and records:

- `AudioContext.renderCapacity` (`averageLoad`, `peakLoad`, `underrunRatio`) when the browser exposes it (Chrome/Edge 146+ where the AudioRenderCapacity API is enabled). Underruns are flagged; a nonzero `underrunRatio` means audible glitches are possible.
- Audio-clock vs wall-clock ratio and main-thread worst rAF gap.
- A copyable JSON block with all readings and the user agent.

If the browser does not expose `renderCapacity` (it was absent in our Chromium headless shell, Chrome 158/159), the page still runs and reports clock drift and rAF jank, and tells you to watch **DevTools → More tools → Web Audio** while it plays for render capacity and callback interval. Nothing is uploaded; the JSON can be copied back.

## Sound parity stays separate

Performance work must not be allowed to change the sound silently. Keep these beside the benchmarks:

- `npm run check:measured-cpu` — worklet matches the oscillator fallback (levels/difference) and is at least 3× faster.
- `npm run check:clicks` — measured notes start/end without clicks.
- `npm run check:cut` — mid-note cuts fade cleanly.
