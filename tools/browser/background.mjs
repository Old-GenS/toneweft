// Background check: plays the demo song live, freezes the page for 10 s (what a phone does with the
// screen off or the app in the background), wakes it, and checks that playback carries on: the
// output stays as loud as before the freeze, the song position moves at real-time speed (no
// fast-forward), and pause() silences it. Fails otherwise.
//   npm run check:background
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openEdge } from './cdp.mjs';
import { startServer } from './server.mjs';

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const songText = readFileSync(resolve(import.meta.dirname, '../../examples/demo.song'), 'utf8');
const server = await startServer();
const b = await openEdge();
try {
  // The blank page has no Vite client, which would reload the page when it wakes.
  await b.goto(`${server.url}__blank`, 1500);
  const base = new URL(server.url).pathname;
  const started = await b.ev(`(async () => { try {
    const { parseSong } = await import(${JSON.stringify(base + 'src/music/song.ts')});
    const { Engine } = await import(${JSON.stringify(base + 'src/audio/engine.ts')});
    const ctx = new AudioContext(); await ctx.resume();
    const meter = ctx.createAnalyser(); meter.fftSize = 2048; meter.connect(ctx.destination);
    const parsed = parseSong(${JSON.stringify(songText)});
    const engine = new Engine(ctx, { destination: meter });
    engine.load(parsed.song); engine.setStyle(parsed.song.meta.style);
    await engine.ready(); engine.play();
    window.__bg = { engine, rows: [], booked: [] };
    // Record every note the engine books (its song time), to count notes dropped after waking.
    const book = engine.scheduleNote.bind(engine);
    engine.scheduleNote = (note, offset = 0) => { window.__bg.booked.push(note.start + offset); return book(note, offset); };
    setInterval(() => {
      const data = new Float32Array(2048); meter.getFloatTimeDomainData(data);
      let sum = 0; for (const v of data) sum += v * v;
      window.__bg.rows.push({ wall: performance.now() / 1000, pos: engine.position, db: 10 * Math.log10(sum / data.length + 1e-12) });
    }, 250);
    return 'ok';
  } catch (error) { return 'ERR ' + error; } })()`);
  if (started !== 'ok') throw new Error(`could not start: ${started}`);
  const take = async () => JSON.parse(await b.ev('JSON.stringify(window.__bg.rows.splice(0))'));

  await sleep(4000);
  const before = (await take()).slice(4);
  await b.send('Page.setWebLifecycleState', { state: 'frozen' });
  await sleep(10000);
  await b.send('Page.setWebLifecycleState', { state: 'active' });
  await sleep(1000);
  await take();
  await sleep(4000);
  const after = await take();
  await b.ev('window.__bg.engine.pause()');
  await sleep(5000);
  const pausedRows = await take();
  // The reverb tail takes a second or two to die away; judge the level at the end.
  const paused = pausedRows.slice(-1);

  const first = after[0];
  const last = after[after.length - 1];
  // Note start times the song has between the first and last sample after waking, and how many of
  // them the engine booked: a booking gap drops notes (unique start times, so chords count once).
  const counts = JSON.parse(await b.ev(`JSON.stringify((() => {
    const from = ${first.pos}, to = ${last.pos};
    const key = (t) => t.toFixed(4);
    const due = new Set(window.__bg.engine.timelineValue.notes.filter((n) => n.start >= from && n.start < to).map((n) => key(n.start)));
    const booked = new Set(window.__bg.booked.filter((t) => t >= from && t < to).map(key));
    let hit = 0; for (const t of due) if (booked.has(t)) hit += 1;
    return { due: due.size, booked: hit };
  })())`));
  const beforeDb = median(before.map((row) => row.db));
  const afterDb = median(after.map((row) => row.db));
  const speed = (last.pos - first.pos) / (last.wall - first.wall);
  const pausedDb = Math.max(...paused.map((row) => row.db));
  const bookedShare = counts.due ? counts.booked / counts.due : 1;
  const ok = bookedShare >= 0.95 && afterDb > beforeDb - 10 && speed > 0.8 && speed < 1.2 && pausedDb < -60;
  console.log(JSON.stringify({
    notesDue: counts.due,
    notesBooked: counts.booked,
    beforeDb: Number(beforeDb.toFixed(1)),
    afterDb: Number(afterDb.toFixed(1)),
    speed: Number(speed.toFixed(2)),
    pausedDb: Number(pausedDb.toFixed(1)),
    ok,
  }));
  process.exitCode = ok ? 0 : 1;
} finally {
  await b.close();
  await server.close();
}
