// GameAudio check: drives the shared game mixer in a real browser and measures its buses. Themes
// start, loop and switch, the boss layer fades, music at level 0 stops costing CPU and carries on
// from the same place, themes crossfade, sounds duck the music, effects play, and dispose() goes quiet.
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
    checks.pitchedSfx = false;
    const report = {};
    {
      // Long steady notes, so a level drop is the mixer's doing and not a gap between notes.
      const held = (title, note) => song(title, note).split('track tune')[0] + 'track tune role=pad\\n' + ('| [' + note + ']/1 |\\n').repeat(8);
      const game = new GameAudio({
        themes: { a: { song: held('A', 'C4 G4') }, b: { song: held('B', 'E4 B4') }, c: { song: held('C', 'D4 A4') } },
        sfx: 'sfx tone\\n  tone sine 400 dur=0.5 vol=0.5 attack=0\\nsfx win\\n  tone sine 300 dur=0.8 vol=0.001',
      });
      const rms = async (node, ms) => {
        const meter = game.ctx.createAnalyser(); meter.fftSize = 4096; node.connect(meter);
        await wait(120); // a new meter reads zeros until it fills
        const data = new Float32Array(4096); const seen = [];
        for (const end = performance.now() + ms; performance.now() < end; await wait(40)) {
          meter.getFloatTimeDomainData(data); seen.push(Math.sqrt(data.reduce((sum, x) => sum + x * x, 0) / data.length));
        }
        node.disconnect(meter); return seen;
      };
      const mean = (list) => list.reduce((sum, x) => sum + x, 0) / list.length;
      await game.init(); game.playMusic('a'); await wait(1500);
      const steady = mean(await rms(game.musicBus, 1000));

      const first = game.engine;
      game.playMusic('b', false, { crossfade: 1 });
      const second = game.engine; await wait(400);
      checks.crossfadeOverlaps = first !== second && first.playing && second.playing;
      const during = await rms(game.musicBus, 900); await wait(500);
      report.crossfadeLowest = Math.min(...during) / steady;
      checks.crossfadeKeepsLevel = report.crossfadeLowest > 0.35;
      const ready = new GameAudio({ themes: { a: { song: held('A', 'C4 G4') } }, sfx: 'sfx a\\n  tone sine 400 dur=0.1 vol=0.1', crossfadeSeconds: 1 });
      await ready.init(); checks.secondEngineReady = ready.graph.other !== null && game.graph.other !== null;
      const { ctx: readyCtx } = ready; ready.dispose(); await readyCtx.close();
      checks.crossfadeStopsOld = !first.playing && second.playing && game.engine.song.meta.title === 'B';

      // Turning back mid-fade picks the first theme up where it is.
      game.playMusic('c', false, { crossfade: 1 }); await wait(600);
      const before = second.position; game.playMusic('b', false, { crossfade: 0.5 });
      checks.crossfadeTurnsBack = game.engine === second && second.playing && Math.abs(second.position - before) < 0.1;
      await wait(900); checks.turnBackStopsOther = !first.playing;

      for (const theme of ['a', 'c', 'b', 'a', 'c']) { game.playMusic(theme, false, { crossfade: 0.5 }); await wait(60); }
      await wait(1200);
      checks.rapidSwitches = game.engine.song.meta.title === 'C' && [first, second].filter((engine) => engine.playing).length === 1;

      game.playMusic('a', false, { crossfade: 1 }); await wait(500); game.setMusicLevel(0);
      checks.muteStopsBoth = !first.playing && !second.playing;
      // A song picked up mid-note is quiet until its next note, so wait past the bar line.
      game.setMusicLevel(1); await wait(2200);
      report.unmuted = mean(await rms(game.musicBus, 400)) / steady;
      checks.unmuteAfterFade = game.engine.song.meta.title === 'A' && report.unmuted > 0.3;
      game.playMusic('b', false, { crossfade: 1 }); await wait(500); game.stopMusic();
      checks.stopEndsBoth = !first.playing && !second.playing;
      game.playMusic('a'); await wait(200);
      checks.defaultIsACut = [first, second].filter((engine) => engine.playing).length === 1;

      // Ducking, measured on a constant signal through the music path.
      game.stopMusic(); await wait(1500);
      const feed = game.ctx.createConstantSource(); feed.offset.value = 0.1;
      feed.connect(game.graph.duckGain); feed.start(); await wait(150);
      const level = async () => mean(await rms(game.musicBus, 100));
      const full = await level();
      game.sfx('win', { duck: true }); await wait(300);
      report.duckDb = 20 * Math.log10((await level()) / full);
      await wait(1500);
      report.afterDuckDb = 20 * Math.log10((await level()) / full);
      checks.ducks = Math.abs(report.duckDb + 9) < 0.3 && Math.abs(report.afterDuckDb) < 0.1;
      game.duckMusic(0.4); await wait(150); game.duckMusic(0.9); await wait(500);
      checks.ducksJoin = Math.abs(20 * Math.log10((await level()) / full) + 9) < 0.3;
      await wait(1300); game.duckMusic(NaN); game.duckMusic(-1); game.sfx('tone'); await wait(200);
      checks.badDucksIgnored = Math.abs(20 * Math.log10((await level()) / full)) < 0.1;
      feed.stop(); await wait(600);

      // Pitch and volume reach the player: count the tone's cycles and compare its level.
      const cycles = async (options) => {
        const meter = game.ctx.createAnalyser(); meter.fftSize = 8192; game.sfxBus.connect(meter);
        game.sfx('tone', options); await wait(220);
        const data = new Float32Array(8192); meter.getFloatTimeDomainData(data); game.sfxBus.disconnect(meter); await wait(500);
        const from = data.length - 4096; let count = 0; let max = 0;
        for (let i = from; i < data.length; i += 1) { if (data[i - 1] <= 0 && data[i] > 0) count += 1; max = Math.max(max, data[i]); }
        return { hz: (count * game.ctx.sampleRate) / 4096, max };
      };
      const plain = await cycles(); const high = await cycles({ pitch: 2 }); const quiet = await cycles({ volume: 0.25 });
      report.pitchRatio = high.hz / plain.hz; report.volumeRatio = quiet.max / plain.max;
      checks.pitchedSfx = Math.abs(report.pitchRatio - 2) < 0.1 && report.volumeRatio > 0.1 && report.volumeRatio < 0.5;

      game.playMusic('b'); await wait(400); game.playMusic('a', false, { crossfade: 2 }); await wait(300);
      const { ctx } = game; game.dispose(); await wait(200);
      checks.disposeMidFade = !first.playing && !second.playing && first.disposed && second.disposed;
      await ctx.close();
    }
    return { checks, report };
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
console.log(JSON.stringify(result.report));
process.exitCode = Object.values(result.checks).every(Boolean) ? 0 : 1;
