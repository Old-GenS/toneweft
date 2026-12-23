// Balance: renders a whole song offline through the real engine and prints each track's playing
// loudness in every section, so a buried or overpowering part shows up without seeking or timing.
// One command: it starts its own Vite server on a free port, renders in headless Edge, and stops
// both when done. Playing loudness is BS.1770-4 gated loudness over the K-weighted signal (400 ms
// blocks, absolute and relative gates, so the silence between notes does not drag a sparse part
// down; it answers how loud a part sounds while it plays). The table prints it over each track's
// K-weighted peak per section, plus the plain RMS level below 150 Hz for the bass and drums.
// The lead of a section is the loudest present lead-role track by playing loudness. Every pad,
// chords, arp, counter and lead2 part with notes in the section is compared with it both ways:
// more than UNDER[role] LU under the lead while playing is buried, more than OVER LU over it is too
// loud (both rules wait for a lead loud enough to matter), and each flag feeds the volume
// suggestion. The bass is compared with the lead by playing loudness too: a bass more than
// BASS_OVER LU louder than the lead while both play is too loud (comparing whole-section
// averages counted a sparse lead's silence against it, so a held bass under a few piano notes
// was flagged), and a bass whose low end is KICK_OVER dB louder than the kick's.
// A deliberate exception is written in the song itself as `# balance-ok @<from>-<to> <track>:
// <reason>` (bars from-to; `@<bar>` for one bar; no `@` for the whole song). Such a flag is printed
// under `Explained (balance-ok):` with its reason, not under `Flags:`, it does not count against
// BALANCE_STRICT, and it gets no volume suggestion. With BALANCE_GAPS=1 in the environment the
// check also prints one `gap ...` line per supporting track per section where the supporting rule
// ran, for tuning UNDER and OVER. Under the flags it
// suggests a `vol=` for each flagged track that clears its worst flag (track volume is linear gain,
// so the step is exact unless it would pass 1); in a remix it suggests `vol.<style>=`, which changes
// the track in that style only. When a track's flags are confined to fewer than half the sections it
// plays in, it names those bars and says to change the track's velocities there instead of its
// volume.
// The style `all` renders the song in every style in one run.
//   npm run balance -- <song name or path> [style or all] [bars per section, default 8]
//   npm run balance -- demo
//   npm run balance -- examples/demo.song lofi 16
//   npm run balance -- demo all
import { readFileSync, existsSync } from 'node:fs';
import { basename } from 'node:path';
import { openEdge } from './cdp.mjs';
import { gatedLoudness } from './gated-loudness.mjs';
import { startServer } from './server.mjs';

const [arg = 'examples/demo.song', style = '', perArg = '8'] = process.argv.slice(2);
const path = existsSync(arg) ? arg : `examples/${basename(arg).replace(/\.song$/, '')}.song`;
if (!existsSync(path)) {
  console.error(`no song at ${path}`);
  process.exit(1);
}
const text = readFileSync(path, 'utf8');
const perSection = Math.max(1, Number(perArg) || 8);
/** In CI, any flag is a failure; locally it only prints. */
const STRICT = process.env.BALANCE_STRICT === '1';

const server = await startServer();
// A browser can hang mid-render (a crashed network thread never answers), so each render gets a
// deadline: BALANCE_TIMEOUT seconds, default 180, about three times a five-minute song's render. On a
// timeout or a browser error the browser is stopped and the render starts again in a fresh one, up
// to BALANCE_TRIES times in all (default 3), so one hang costs minutes instead of stalling the check.
const TIMEOUT_MS = (Number(process.env.BALANCE_TIMEOUT) || 180) * 1000;
const TRIES = Math.max(1, Number(process.env.BALANCE_TRIES) || 3);
let page;
let url;
const fresh = async () => {
  await page?.close().catch(() => {});
  page = await openEdge();
  await page.goto(url, 2500);
};
const withDeadline = (promise, what) => {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took over ${TIMEOUT_MS / 1000} s`)), TIMEOUT_MS);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
};
const attempt = async (what, run) => {
  for (let tries = 1; ; tries += 1) {
    try {
      if (!page) await fresh();
      return await withDeadline(run(), what);
    } catch (error) {
      await page?.close().catch(() => {});
      page = undefined;
      if (tries >= TRIES) throw error;
      console.error(`balance: ${error.message}; retrying in a fresh browser (${tries + 1} of ${TRIES})`);
    }
  }
};
try {
  url = server.url;
  const base = new URL(url).pathname;
  const styles = style === 'all'
    ? await attempt('listing the styles', () =>
      page.ev(`import(${JSON.stringify(base + 'src/music/roles.ts')}).then((m) => [...m.STYLES])`))
    : [style];
  for (const [n, one] of styles.entries()) {
    if (n > 0) console.log('\n' + '-'.repeat(60) + '\n');
    report(await attempt(`rendering ${one || 'the home style'}`, () => page.ev(render(base, one))));
  }
} finally {
  await page?.close();
  await server.close();
}

function render(base, style) {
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
      // Each track's tap is K-weighted before its own merger channel: the two BS.1770 filters, a
      // +4 dB shelf above about 1.7 kHz and a gentle high-pass below 40 Hz, so the numbers follow
      // what a listener hears. The low-band chain below keeps the unfiltered tap, still plain RMS.
      taps.forEach((p, i) => {
        const shelf = ctx.createBiquadFilter();
        shelf.type = 'highshelf';
        shelf.frequency.value = 1681.97;
        shelf.gain.value = 4.0;
        const high = ctx.createBiquadFilter();
        high.type = 'highpass';
        high.frequency.value = 38.13;
        high.Q.value = 20 * Math.log10(0.5); // Web Audio reads this in dB, not linear
        p.connect(shelf);
        shelf.connect(high);
        high.connect(merger, 0, i + 2);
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
      engine.bookOffline(ctx);
      const buffer = await ctx.startRendering();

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
      return { style, home: song.meta.style, tracks: tracks.map((t) => ({ id: t.id, role: t.role, vol: t.styleVol?.[style] ?? t.vol })), sections, levels };
    } catch (e) { return { error: String(e && e.stack || e) }; }
  })()`;
}

function report(result) {
  if (!result || result.error) {
    console.error('balance failed:', result ? result.error : 'no result');
    process.exitCode = 1;
  } else {
    const { tracks, sections, levels } = result;
    // A supporting part more than this many LU under the lead while it plays is buried. Each role's
    // limit is one LU above the largest gap that role shows across nine Drumline Radio songs
    // whose mixes were accepted by ear (starlight-drive, sunliner, velvet-freeway, signal-fire, dusk-over-dunmere,
    // the-black-coach, the-gilded-hour, night-shift, save-point): ceil(M) + 1, at least 6. Roles
    // differ by ear, not only by meter: a bright arp or a stab sits in its own range and cuts
    // through far under the lead (save-point's arp, 23.5 LU), while a counter-line shares the
    // lead's range and is masked much sooner (the largest accepted, night-shift's hook, is 5.2 LU;
    // first-flight's pizzicato at 15-19 LU under its brass was heard as too quiet). M was pad 16.8,
    // chords 18.0, arp 23.5, counter 5.2, lead2 10.7. A role with no data gets 12.
    const UNDER = { pad: 18, chords: 19, arp: 25, counter: 7, lead2: 12 };
    // A supporting part more than this many LU over the lead while it plays is too loud. Over the
    // same nine songs the largest overshoot was 6.5 LU (the-black-coach's counter flute, bars
    // 73-80), so the limit is capped at 4 and that flute is flagged: a supporting part should not
    // outplay the lead.
    const OVER = 4;
    // A bass more than this many LU louder than the lead while both play is too loud; tuned
    // against the six reference songs. Moving it from whole-section averages to playing loudness
    // was checked on all 63 songs with a bass: no new flags, and eight false ones gone (held
    // basses under sparse leads, in night-window, shortwave, lantern-ward and others).
    const BASS_OVER = 3;
    // A bass low end more than this many dB over the kick's low end is too loud; tuned against the
    // six reference songs and left as it was.
    const KICK_OVER = 1;
    const SILENT = -70;
    const fmt = (v) => (v <= SILENT ? '   —' : String(Math.round(v)).padStart(4));
    const time = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    // `# balance-ok @<from>-<to> <track>: <reason>` in the song text explains flags for that track
    // in the named bars (`@<bar>` for one bar, no `@` for the whole song).
    const okRanges = new Map();
    for (const m of text.matchAll(/^#\s*balance-ok\s+(?:@(\d+)(?:-(\d+))?\s+)?([A-Za-z0-9_-]+):\s*(\S.*)$/gm)) {
      const from = m[1] ? Number(m[1]) : -Infinity;
      const to = m[1] ? Number(m[2] || m[1]) : Infinity;
      const list = okRanges.get(m[3]) || [];
      list.push({ from, to, reason: m[4] });
      okRanges.set(m[3], list);
    }
    const explain = (id, from, to) => {
      for (const r of okRanges.get(id) || []) if (from <= r.to && to >= r.from) return r.reason;
      return null;
    };
    console.log(`${basename(path)} in ${result.style}: playing loudness (BS.1770 gated, LUFS-style) / K-weighted peak dB per section${tracks.some((t) => t.role === 'bass' || t.role === 'drums') ? ', low = plain RMS below 150 Hz' : ''}\n`);
    const cols = tracks.map((t) => (t.role === 'bass' || t.role === 'drums' ? `${t.id} (low)` : t.id));
    const widths = tracks.map((t, i) => Math.max(cols[i].length, t.role === 'bass' || t.role === 'drums' ? 15 : 9) + 2);
    console.log('bars       time  ' + cols.map((c, i) => c.padStart(widths[i])).join(''));
    const flags = [];
    // Flags the song explains with `# balance-ok`, kept with their reason.
    const explained = [];
    // One `gap ...` line per supporting track per section where the supporting rule ran.
    const gaps = [];
    // The supporting roles compared with the lead both ways.
    const SUPPORT = new Set(['pad', 'chords', 'arp', 'counter', 'lead2']);
    const GAPS = process.env.BALANCE_GAPS === '1';
    // The dB change each flagged track needs to clear its worst flag, with a 2 dB margin.
    const MARGIN = 2;
    const needs = new Map();
    // The section indexes each flagged track got a flag in, in section order.
    const flaggedIn = new Map();
    const need = (i, j, dB) => {
      const prev = needs.get(i);
      if (prev === undefined || Math.abs(dB) > Math.abs(prev)) needs.set(i, dB);
      const flagged = flaggedIn.get(i);
      if (flagged === undefined) flaggedIn.set(i, [j]);
      else if (!flagged.includes(j)) flagged.push(j);
    };
    // One flag, from any rule. When the song's `# balance-ok` lines cover that track in those bars,
    // the flag goes to `explained` with its reason instead: no volume change, no strict failure.
    const flag = (message, id, from, to, apply) => {
      const reason = explain(id, from, to);
      if (reason !== null) explained.push({ message, reason });
      else { flags.push(message); apply(); }
    };
    sections.forEach((s, j) => {
      const cells = tracks.map((t, i) => {
        const l = levels[i][j];
        if (l.play <= SILENT) return '—'.padStart(widths[i]);
        const main = `${fmt(l.play).trim()}/${fmt(l.peak).trim()}`;
        return (l.low !== null ? `${main} (${fmt(l.low).trim()})` : main).padStart(widths[i]);
      });
      console.log(`${String(s.from).padStart(3)}-${String(s.to).padEnd(4)} ${time(s.start).padStart(6)}  ${cells.join('')}`);

      // A part counts as playing in a section only when it is clearly there, not a stray tail: above
      // -55 dB and within 25 dB of the section's loudest track.
      const PLAYING = -55;
      const loudest = Math.max(...tracks.map((t, i) => levels[i][j].loud));
      const present = (l) => l.loud > Math.max(PLAYING, loudest - 25);
      const at = (role) => tracks.map((t, i) => ({ t, i, l: levels[i][j] })).filter((x) => x.t.role === role && present(x.l));
      const lead = at('lead').sort((a, b) => b.l.play - a.l.play)[0];
      const where = `bars ${s.from}-${s.to}`;
      // A lead under -45 LU while playing is effectively silent here; comparing the bass to it
      // only reports a false "bass over lead" in an intro, bridge, or outro where the lead rests.
      if (lead && lead.l.play > -45) {
        for (const x of at('bass')) {
          const over = x.l.play - lead.l.play;
          if (over > BASS_OVER) {
            flag(`${where}: ${x.t.id} (bass) is ${Math.round(over)} LU over ${lead.t.id} while playing`,
              x.t.id, s.from, s.to, () => need(x.i, j, -(over - BASS_OVER + MARGIN)));
          }
        }
      }
      // Every supporting part with notes in the section is compared with the lead's playing
      // loudness both ways: buried more than UNDER[role] LU under, or too loud more than OVER LU
      // over. Playing loudness ignores the silence between notes, so a sparse part is judged by how
      // loud it is while it plays, in both directions.
      if (lead && lead.l.play > -45) {
        for (const x of tracks.map((t, i) => ({ t, i, l: levels[i][j] })).filter((x) => SUPPORT.has(x.t.role) && x.l.plays)) {
          const under = lead.l.play - x.l.play;
          if (GAPS) gaps.push(`gap ${x.t.role} ${x.t.id} bars ${s.from}-${s.to} under ${under.toFixed(1)}`);
          const allow = UNDER[x.t.role] ?? 12;
          if (under > allow) {
            flag(`${where}: ${x.t.id} (${x.t.role}) is ${Math.round(under)} LU under ${lead.t.id} while playing`,
              x.t.id, s.from, s.to, () => need(x.i, j, under - allow + MARGIN));
          }
          const over = x.l.play - lead.l.play;
          if (over > OVER) {
            flag(`${where}: ${x.t.id} (${x.t.role}) is ${Math.round(over)} LU over ${lead.t.id} while playing`,
              x.t.id, s.from, s.to, () => need(x.i, j, -(over - OVER + MARGIN)));
          }
        }
      }
      // Only a kit with a real low end (a kick playing through the section) is compared with the bass.
      const drums = at('drums').filter((x) => x.l.low > -45).sort((a, b) => b.l.low - a.l.low)[0];
      for (const x of at('bass')) {
        if (drums && x.l.low > drums.l.low + KICK_OVER) {
          flag(`${where}: ${x.t.id} low end is ${Math.round(x.l.low - drums.l.low)} dB over ${drums.t.id}'s (the kick)`,
            x.t.id, s.from, s.to, () => need(x.i, j, -(x.l.low - drums.l.low - KICK_OVER + MARGIN)));
        }
      }
    });
    if (gaps.length > 0) console.log('\n' + gaps.join('\n'));
    console.log(flags.length ? `\nFlags:\n  ${flags.join('\n  ')}` : '\nNo flags.');
    if (explained.length > 0) {
      console.log(`\nExplained (balance-ok):\n  ${explained.map((f) => `${f.message}\n    ${f.reason}`).join('\n  ')}`);
    }
    if (STRICT && flags.length > 0) process.exitCode = 1;
    if (needs.size > 0) {
      // A raise in one section can make the part too loud in another, so run again after a change.
      // In a remix the change goes in `vol.<style>=`, so the home mix stays as it is.
      const remix = result.style !== result.home;
      const key = remix ? `vol.${result.style}` : 'vol';
      const top = remix ? 4 : 1;
      console.log('\nSuggested track volumes (then run again):');
      for (const [i, dB] of needs) {
        const t = tracks[i];
        // The sections the track plays in, and the sections it got a flag in. When the flags sit in
        // fewer than half of them, the fix is those sections' velocities, not the whole track's volume.
        const plays = levels[i].filter((l) => l.loud > -55).length;
        const flagged = flaggedIn.get(i) ?? [];
        if (flagged.length > 0 && flagged.length * 2 < plays) {
          const bars = flagged.map((j) => `${sections[j].from}-${sections[j].to}`).join(', ');
          console.log(`  ${t.id}: flagged only in bars ${bars}: change its velocities there, not its ${key}=`);
          continue;
        }
        const want = t.vol * 10 ** (dB / 20);
        const sign = dB > 0 ? '+' : '';
        const note = want > top ? ` (${key} tops out at ${top}: raise the velocities or lower the lead instead)` : '';
        console.log(`  ${t.id}: ${key}=${t.vol} -> ${key}=${Math.min(top, want).toFixed(2)} (${sign}${dB.toFixed(1)} dB)${note}`);
      }
    }
  }
}
