// GameAudio check: drives the shared game mixer in a real browser and measures its buses. Themes
// start, loop and switch, the boss layer fades, music at level 0 stops costing CPU and carries on
// from the same place, effects play, and dispose() goes quiet.
//   npm run check:game-audio
import { openEdge } from './cdp.mjs';
import { startServer } from './server.mjs';

const server = await startServer();
let page;
let result;
try {
  page = await openEdge();
  await page.goto(server.url, 1500);
  const base = new URL(server.url).pathname;
  result = await page.ev(`(async () => { try {
    const { GameAudio } = await import(${JSON.stringify(`${base}src/index.ts`)});
    const song = (title, note, pickup) => ['title: ' + title, 'composer: T', 'year: 2026', 'source: original',
      'category: originals', 'style: studio', 'key: C major', 'tempo: 120', 'time: 4/4', ...(pickup ? ['pickup: /4'] : []), '',
      'track tune role=lead', ...(pickup ? ['| ' + note + '/4 |'] : []), ('| ' + note + '/4 '.concat((note + '/4 ').repeat(3)) + '|\\n').repeat(4),
      'track drums role=drums layer=boss', ...(pickup ? ['| r/4 |'] : []), '| k/4 s/4 k/4 s/4 |\\n'.repeat(4)].join('\\n');
    const audio = new GameAudio({
      themes: { menu: { song: song('Menu', 'C5', true) }, fight: { song: song('Fight', 'E4'), loop: { fromBar: 2, toBar: 3 }, gainDb: -6 } },
      sfx: 'sfx hit\\n  noise bandpass 900 dur=0.2 vol=0.8',
    });
    const wait = (ms) => new Promise((done) => setTimeout(done, ms));
    const peak = async (bus, ms = 700) => {
      const meter = audio.ctx.createAnalyser(); meter.fftSize = 2048; bus.connect(meter);
      const data = new Float32Array(2048); let max = 0;
      for (const end = performance.now() + ms; performance.now() < end; await wait(15)) {
        meter.getFloatTimeDomainData(data); for (const x of data) max = Math.max(max, Math.abs(x));
      }
      bus.disconnect(meter); return max;
    };
    const checks = {};
    checks.quietBeforeInit = !audio.ready && audio.sfx('hit') === false && audio.state === 'none';
    audio.playMusic('menu'); await audio.init(); await wait(600);
    checks.startsThemeAskedForEarly = audio.engine.playing && await peak(audio.musicBus) > 0.001;
    checks.loopSkipsPickup = audio.engine.loop.fromBar === 1 && audio.engine.loop.toBar === 4;
    audio.playMusic('fight', true); await wait(500);
    checks.switches = audio.theme === 'fight' && audio.engine.song.meta.title === 'Fight' && audio.engine.loop.fromBar === 2;
    checks.bossOn = audio.engine.getLayerVolume('boss') === 1;
    const at = audio.engine.position; audio.playMusic('fight', false);
    checks.bossOffKeepsPlaying = audio.engine.getLayerVolume('boss') === 0 && audio.engine.playing && audio.engine.position >= at;
    audio.setMusicLevel(0); const muted = audio.engine.position; await wait(900);
    checks.muteStopsEngine = !audio.engine.playing && audio.musicWanted && await peak(audio.musicBus) < 0.0005;
    audio.setMusicLevel(1);
    checks.unmuteCarriesOn = audio.engine.playing && Math.abs(audio.engine.position - muted) < 0.1;
    audio.setMusicLevel(0); audio.playMusic('menu'); audio.setMusicLevel(0.5); await wait(100);
    checks.themeChangedWhileMuted = audio.engine.playing && audio.engine.song.meta.title === 'Menu';
    audio.stopMusic(); await wait(200);
    checks.stops = !audio.engine.playing && !audio.musicWanted;
    const heard = peak(audio.sfxBus, 400);
    checks.sfx = audio.sfx('hit') && !audio.sfx('nothing') && audio.counts.hit === 1 && await heard > 0.01;
    audio.setSfxLevel(0); checks.sfxOff = audio.sfx('hit') === false;
    await audio.suspend(); const hidden = audio.state; await audio.resume();
    checks.suspends = hidden === 'suspended' && audio.state === 'running';
    // Chromium stops updating a gain nothing plays into, so feed both buses silence while reading them.
    const feed = audio.ctx.createConstantSource(); feed.offset.value = 0;
    feed.connect(audio.musicBus); feed.connect(audio.sfxBus); feed.start();
    const settled = async (value) => { audio.setMusicLevel(value); audio.setSfxLevel(value); await wait(900); return [audio.musicBus.gain.value, audio.sfxBus.gain.value]; };
    const full = await settled(1); const over = await settled(2); const under = await settled(-1);
    checks.clampsLevels = over.every((gain, i) => Math.abs(gain - full[i]) < 0.001) && under.every((gain) => Math.abs(gain) < 0.001);
    feed.stop();
    audio.setMusicLevel(1); audio.setSfxLevel(1);
    // Songs with no numbered bar parse, so they must not stop init() or playMusic() with an error.
    const head = song('Short', 'C4').split('track tune')[0];
    checks.noNumberedBars = true;
    for (const text of [head + 'track tune role=lead', head + 'pickup: /4\\ntrack tune role=lead\\n| C4/4 |']) {
      const small = new GameAudio({ themes: { a: { song: text } }, sfx: 'sfx hit\\n  tone sine 440 dur=0.1 vol=0.1' });
      small.playMusic('a');
      try { await small.init(); } catch { checks.noNumberedBars = false; }
      const { ctx } = small; small.dispose(); await ctx.close();
    }
    audio.playMusic('menu'); audio.dispose();
    checks.disposes = !audio.ready && audio.engine === null;
    audio.playMusic('menu');
    return { checks };
  } catch (error) { return { error: String(error && error.stack || error) }; } })()`);
} finally {
  await page?.close().catch(() => {});
  await server.close();
}
if (!result?.checks) {
  console.error(result?.error ?? 'the browser stopped');
  process.exit(1);
}
for (const [name, ok] of Object.entries(result.checks)) console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
process.exitCode = Object.values(result.checks).every(Boolean) ? 0 : 1;
