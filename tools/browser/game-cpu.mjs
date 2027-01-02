// What a shipped game's audio costs, next to the plainest thing it could be: a few oscillators and noise
// hits written by hand with Web Audio. GameAudio playing a baked song and ten sounds a second must not
// cost more for the same job: without reverb, and with it against one convolver by hand. All are rendered offline on this machine, so only the comparison means anything.
//   npm run check:game-cpu [-- <song>]
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { openEdge } from './cdp.mjs';
import { startServer } from './server.mjs';

const root = resolve(import.meta.dirname, '../..');
const song = resolve(process.argv[2] ?? join(root, 'examples/demo.song'));

const inPage = (base, folder) => `(async () => { try {
  const { GameAudio } = await import(${JSON.stringify(`${base}src/game/index.ts`)});
  const seconds = 20, rate = 44100;
  const names = ['hit', 'coin', 'jump', 'laser', 'click'];
  const shots = Array.from({ length: seconds * 10 }, (_, i) => [names[i % 5], i / 10 + 0.02]);

  // Both book one second at a time, as a game does: sounds booked long ahead cost CPU while they wait.
  const { suspend, resume, startRendering } = OfflineAudioContext.prototype;
  const eachSecond = (ctx, book) => {
    book(0);
    for (let t = 1; t < seconds; t += 1) void suspend.call(ctx, t).then(() => { book(t); return resume.call(ctx); });
  };
  const inSecond = (t, second) => Math.floor(t) === second;

  // By hand: a melody, a bass, a kick, a hi-hat and one oscillator or noise burst per sound effect.
  const byHand = (reverb) => (ctx) => {
    // The same job ends in the same way: a compressor for the mix and a limiter for a crowded fight.
    const out = ctx.createGain(); out.gain.value = 0.3;
    out.connect(ctx.createDynamicsCompressor()).connect(ctx.createDynamicsCompressor()).connect(ctx.destination);
    const effects = ctx.createGain(); effects.connect(out);
    const noise = ctx.createBuffer(1, rate, rate); const data = noise.getChannelData(0);
    for (let i = 0; i < rate; i += 1) data[i] = Math.random() * 2 - 1;
    if (reverb) {
      const hall = ctx.createConvolver(), send = ctx.createGain(); send.gain.value = 0.2;
      hall.buffer = ctx.createBuffer(2, 2.8 * rate, rate);
      for (const c of [0, 1]) { const d = hall.buffer.getChannelData(c); for (let i = 0; i < d.length; i += 1) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2.2; }
      effects.connect(send).connect(hall).connect(out);
    }
    const note = (type, midi, t, length, volume, to, into = out) => {
      const osc = ctx.createOscillator(), gain = ctx.createGain(); osc.type = type;
      osc.frequency.setValueAtTime(440 * 2 ** ((midi - 69) / 12), t);
      if (to) osc.frequency.exponentialRampToValueAtTime(to, t + length);
      gain.gain.setValueAtTime(volume, t); gain.gain.exponentialRampToValueAtTime(0.001, t + length);
      osc.connect(gain).connect(into); osc.start(t); osc.stop(t + length);
    };
    const burst = (t, length, volume, hz, into = out) => {
      const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
      source.buffer = noise; filter.type = 'highpass'; filter.frequency.value = hz;
      gain.gain.setValueAtTime(volume, t); gain.gain.exponentialRampToValueAtTime(0.001, t + length);
      source.connect(filter).connect(gain).connect(into); source.start(t); source.stop(t + length);
    };
    const melody = [64, 67, 71, 72, 71, 67, 66, 59], step = 0.23;
    eachSecond(ctx, (second) => {
     for (let i = 0; i * step < seconds; i += 1) {
      const t = i * step;
      if (!inSecond(t, second)) continue;
      note('square', melody[i % 8], t, 0.2, 0.2);
      if (i % 2 === 0) note('triangle', 40 + [0, 0, -4, -5][Math.floor(i / 8) % 4], t, 0.4, 0.4);
      if (i % 4 === 0) note('sine', 50, t, 0.3, 0.8, 40);
      burst(t, 0.05, 0.1, 7000);
     }
     for (const [name, t] of shots) if (inSecond(t, second)) name === 'hit' ? burst(t, 0.1, 0.3, 900, effects) : note('square', name === 'coin' ? 84 : 70, t, 0.12, 0.2, 0, effects);
    });
  };
  const withGameAudio = (reverb) => async (ctx) => {
    ctx.resume = async () => {}; // an offline context runs when it is rendered
    const game = new GameAudio({ music: ${JSON.stringify(folder)}, sfx: ${JSON.stringify(`${folder}sounds.sfx`)}, createContext: () => ctx, ...(reverb ? {} : { reverbSeconds: 0 }) });
    game.playMusic('song');
    await game.init();
    while (!game.playing || game.graph.player.rendered.size < game.bank.sounds.length) await new Promise((done) => setTimeout(done, 20));
    if (game.playing.source !== 'files') throw new Error('the song plays live');
    // Its timer can't keep up with an offline render, so its passes are booked here.
    const { song } = game.songs.get('song').slot;
    eachSecond(ctx, (second) => {
      song.book();
      for (const [name, t] of shots) if (inSecond(t, second)) game.sfx(name, { when: t });
    });
    return () => game.dispose();
  };
  const cost = { byHand: Infinity, gameAudio: Infinity, byHandReverb: Infinity, gameAudioReverb: Infinity };
  for (let round = 0; round < 4; round += 1) for (const [name, build] of [['byHand', byHand(false)], ['gameAudio', withGameAudio(false)], ['byHandReverb', byHand(true)], ['gameAudioReverb', withGameAudio(true)]]) {
    const ctx = new OfflineAudioContext(2, rate * seconds, rate);
    const done = await build(ctx);
    const started = performance.now();
    const audio = await startRendering.call(ctx);
    // The fastest of four: anything slower is something else on the machine.
    cost[name] = Math.min(cost[name], (performance.now() - started) / seconds / 10);
    if (!audio.getChannelData(0).some((x) => Math.abs(x) > 0.01)) throw new Error(name + ' is silent');
    done?.();
  }
  // Memory for the sounds, and how long they took to render.
  const { Sfx } = await import(${JSON.stringify(`${base}src/game/sfx.ts`)});
  const { parseSfx } = await import(${JSON.stringify(`${base}src/sfx/parse.ts`)});
  const { bank } = parseSfx(await (await fetch(${JSON.stringify(`${folder}sounds.sfx`)})).text());
  const ctx = new OfflineAudioContext(1, 1, rate);
  const player = new Sfx(ctx, { destination: ctx.destination, reverbSeconds: 2.8 });
  const started = performance.now(); await player.load(bank); cost.renderMs = Math.round(performance.now() - started);
  cost.mb = [...player.rendered.values()].reduce((sum, buffer) => sum + buffer.length * buffer.numberOfChannels * 4, 0) / 1e6;
  return cost;
} catch (error) { return { error: String(error && error.stack || error) }; } })()`;

const server = await startServer();
mkdirSync(join(root, 'tmp'), { recursive: true });
const folder = mkdtempSync(join(root, 'tmp/game-cpu-'));
let page;
try {
  copyFileSync(song, join(folder, 'song.song'));
  copyFileSync(join(root, 'starter.sfx'), join(folder, 'sounds.sfx'));
  const baked = spawnSync(process.execPath, [join(root, 'bin/toneweft.mjs'), 'bake', folder, '--format', 'wav'], { encoding: 'utf8' });
  if (baked.status !== 0) throw new Error(baked.stderr);
  page = await openEdge();
  await page.goto(server.url, 1500);
  const base = new URL(server.url).pathname;
  const cost = await page.ev(inPage(base, `${base}tmp/${basename(folder)}/`));
  if (!(cost?.gameAudio > 0)) throw new Error(cost?.error ?? 'the browser stopped');
  console.log(`${basename(song)} and 10 sounds a second, as a share of one core:`);
  let pass = true;
  for (const [name, mine, theirs] of [['without reverb', cost.gameAudio, cost.byHand], ['with reverb', cost.gameAudioReverb, cost.byHandReverb]]) {
    // Room for a busy machine; the two are measured in turns, so a real rise is far more than this.
    const cheaper = mine <= theirs * 1.3;
    pass &&= cheaper;
    console.log(`${cheaper ? 'ok  ' : 'FAIL'} ${name}: GameAudio ${mine.toFixed(2)}%, by hand ${theirs.toFixed(2)}%`);
  }
  console.log(`     ${(cost.mb).toFixed(0)} MB for the starter bank's 23 sounds, rendered in ${cost.renderMs} ms`);
  process.exitCode = pass ? 0 : 1;
} catch (error) {
  console.error(`game-cpu: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await page?.close().catch(() => {});
  await server.close();
  rmSync(folder, { recursive: true, force: true });
}
