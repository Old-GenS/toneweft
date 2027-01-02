// Renders a song offline through the real engine, in headless Chromium, and measures how loud each
// track plays in every section of it. `toneweft check <song>` judges the numbers
// (tools/check/levels.ts) and `patch-levels` tabulates them.
//
// Playing loudness is BS.1770-4 gated loudness over the K-weighted signal (400 ms blocks, absolute and
// relative gates), so the silence between notes doesn't drag a sparse part down: it answers how loud a
// part sounds while it plays. Beside it come the K-weighted average and peak, and for the bass and
// drums the plain RMS level below 150 Hz.
import { openEdge } from './cdp.mjs';
import { gatedLoudness } from './gated-loudness.mjs';
import { kWeighting } from './k-weighting.mjs';
import { startServer } from './server.mjs';

// A browser can hang mid-render (a crashed network thread never answers), so each render gets a
// deadline: RENDER_TIMEOUT seconds, or 180, about three times a five-minute song's render. Past it, or
// on a browser error, the render starts again in a fresh browser, three times in all.
const TIMEOUT_MS = (Number(process.env.RENDER_TIMEOUT) || 180) * 1000;
const TRIES = 3;

/**
 * Measures `text` in each of `styles` (the song's own when null), in sections of `bars` bars. Gives one
 * `{ style, home, tracks, sections, levels }` per style, with `levels[track][section]`.
 */
export async function measureTracks(text, { styles = [null], bars = 8 } = {}) {
  const server = await startServer();
  const base = new URL(server.url).pathname;
  let page;
  const stop = async () => {
    await page?.close().catch(() => {});
    page = undefined;
  };
  const renderOnce = async (style) => {
    if (!page) {
      page = await openEdge();
      await page.goto(server.url, 2500);
    }
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`the render took over ${TIMEOUT_MS / 1000} s`)), TIMEOUT_MS);
    });
    return Promise.race([page.ev(pageCode(base, text, style, bars)), deadline]).finally(() => clearTimeout(timer));
  };
  try {
    const results = [];
    for (const style of styles) {
      let result;
      for (let tries = 1; !result; tries += 1) {
        try {
          result = await renderOnce(style);
        } catch (error) {
          await stop();
          if (tries >= TRIES) throw error;
          console.error(`${error.message}; trying again in a fresh browser (${tries + 1} of ${TRIES})`);
        }
      }
      if (result.error) throw new Error(result.error);
      results.push(result);
    }
    return results;
  } finally {
    await stop();
    await server.close();
  }
}

/** The page code: the song through the real engine, each track tapped on its own channel. */
function pageCode(base, text, style, perSection) {
  return `(async () => {
    try {
      const { parseSong } = await import(${JSON.stringify(base + 'src/music/song.ts')});
      const { tickToSeconds, buildTimeline } = await import(${JSON.stringify(base + 'src/music/timing.ts')});
      const { Engine } = await import(${JSON.stringify(base + 'src/audio/engine.ts')});
      const parsed = parseSong(${JSON.stringify(text)});
      if (!parsed.ok) return { error: parsed.errors.slice(0, 5).join('\\n') };
      const song = parsed.song;
      const style = ${JSON.stringify(style)} || song.meta.style;
      const tracks = song.tracks;
      const rate = 22050;
      const duration = buildTimeline(song).duration + 2;
      // Channels 0-1 take the engine's master mix; each track's channel is tapped onto its own
      // channel after them, summed to mono, and the bass and drums tracks also through a 150 Hz
      // low-pass onto one more channel each, for the low band.
      const lowTracks = tracks.flatMap((t, i) => (t.role === 'bass' || t.role === 'drums' ? [i] : []));
      const channels = tracks.length + 2 + lowTracks.length;
      const ctx = new OfflineAudioContext(channels, Math.ceil(duration * rate), rate);
      ctx.destination.channelInterpretation = 'discrete';
      const panners = [];
      const original = BaseAudioContext.prototype.createStereoPanner;
      BaseAudioContext.prototype.createStereoPanner = function () { const p = original.call(this); panners.push(p); return p; };
      const engine = new Engine(ctx);
      engine.load(song);
      engine.setStyle(style);
      BaseAudioContext.prototype.createStereoPanner = original;
      const taps = panners.slice(-tracks.length);
      const merger = ctx.createChannelMerger(channels);
      const kWeighting = ${kWeighting.toString()};
      // Each track's tap is K-weighted before its own merger channel: the two BS.1770 filters, a
      // +4 dB shelf above about 1.7 kHz and a gentle high-pass below 40 Hz, so the numbers follow
      // what a listener hears. The low-band chain below keeps the unfiltered tap, still plain RMS.
      taps.forEach((p, i) => {
        const weighting = kWeighting(ctx);
        p.connect(weighting.input);
        weighting.output.connect(merger, 0, i + 2);
      });
      const lowChannel = new Map();
      lowTracks.forEach((i, k) => {
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass'; filter.frequency.value = 150; filter.Q.value = 0.7;
        taps[i].connect(filter);
        filter.connect(merger, 0, tracks.length + 2 + k);
        lowChannel.set(i, tracks.length + 2 + k);
      });
      merger.connect(ctx.destination);
      const booked = engine.bookOffline(ctx);
      const [buffer] = await Promise.all([ctx.startRendering(), booked]);

      const db = (v) => (v > 1e-7 ? 20 * Math.log10(v) : -120);
      ${gatedLoudness.toString()}
      const sections = [];
      for (let i = 0; i < song.bars.length; i += ${perSection}) {
        const first = song.bars[i], last = song.bars[Math.min(i + ${perSection}, song.bars.length) - 1];
        sections.push({ from: first.number, to: last.number,
          startTick: first.startTick, endTick: last.startTick + last.ticks,
          start: tickToSeconds(song, first.startTick), end: tickToSeconds(song, last.startTick + last.ticks) });
      }
      const levels = tracks.map((t, i) => {
        const data = buffer.getChannelData(i + 2);
        const low = lowChannel.has(i) ? buffer.getChannelData(lowChannel.get(i)) : null;
        return sections.map((s) => {
          const a = Math.floor(s.start * rate), b = Math.min(data.length, Math.floor(s.end * rate));
          let sq = 0, pk = 0, lsq = 0;
          for (let n = a; n < b; n += 1) { const v = data[n]; sq += v * v; if (Math.abs(v) > pk) pk = Math.abs(v); if (low) lsq += low[n] * low[n]; }
          const len = Math.max(1, b - a);
          const loud = sq > 0 ? -0.691 + 10 * Math.log10(sq / len) : -120;
          return { loud, play: gatedLoudness(data, a, b, rate), peak: db(pk),
            low: low ? db(Math.sqrt(lsq / len)) : null,
            plays: t.notes.some((n) => n.tick < s.endTick && n.tick + n.ticks > s.startTick) };
        });
      });
      // What a game always plays, second by second: the base layer, or the whole song when it has none.
      const base = tracks.flatMap((t, i) => (t.layer === 'base' ? [i] : []));
      const heard = new Float32Array(buffer.length);
      for (const i of base.length > 0 ? base : tracks.keys()) {
        const data = buffer.getChannelData(i + 2);
        for (let n = 0; n < heard.length; n += 1) heard[n] += data[n];
      }
      const end = Math.floor(sections[sections.length - 1].end * rate);
      const mix = [];
      for (let from = 0; from + rate <= end; from += rate) {
        let sq = 0;
        for (let n = from; n < from + rate; n += 1) sq += heard[n] * heard[n];
        mix.push(sq > 0 ? Math.max(-120, -0.691 + 10 * Math.log10(sq / rate)) : -120);
      }
      return { mix, whole: gatedLoudness(heard, 0, end, rate), style, home: song.meta.style, tracks: tracks.map((t) => ({ id: t.id, role: t.role, layer: t.layer, vol: t.styleVol?.[style] ?? t.vol })), sections, levels };
    } catch (e) { return { error: String(e && e.stack || e) }; }
  })()`;
}
