// GameAudio check: runs a game's whole audio in a real browser and measures its buses. Songs start, loop,
// switch and crossfade, the boss layer fades, sounds duck the music, mistakes give a clear message and
// never an exception, and dispose() goes quiet. Every step runs twice, on live songs and on baked files,
// because a game must behave the same with both.
//   npm run check:game-audio [-- live|files]
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { openEdge } from './cdp.mjs';
import { startServer } from './server.mjs';

const root = resolve(import.meta.dirname, '../..');
const sources = process.argv[2] ? [process.argv[2]] : ['live', 'files'];

// Long steady notes, so a level drop is the mixer's doing and not a gap between notes.
const song = (title, note, extra = '') => `title: ${title}
composer: T
year: 2026
source: original
category: originals
style: studio
key: C major
tempo: 120
time: 4/4
${extra}
track tune role=pad
${`| [${note}]/1 |\n`.repeat(4)}
track low role=bass layer=boss
${'| C2/4 C2/4 C2/4 C2/4 |\n'.repeat(4)}`;
const files = {
  'a.song': song('A', 'C4 G4'),
  'b.song': song('B', 'E4 B4', 'loop: 2-3\n'),
  'c.song': song('C', 'D4 A4').split('track low')[0],
  'good.sfx': `sfx hit
  tone sine 400 dur=0.5 vol=0.5 attack=0
  limit voices=1
`,
};
// Written after the bake, which refuses a file with a mistake in it.
const withMistakes = {
  'bad.song': song('Bad', 'C4 G4').replace('| [C4 G4]/1 |', '| [C4 G4]/2 |'),
  'sounds.sfx': `sfx hit
  tone sine 400 dur=0.5 vol=0.5 attack=0
sfx win
  tone sine 300 dur=0.8 vol=0.001
sfx broken
  tone sine 400 dur=0.5 vol=9
sfx explosion
  tone sine 400 dur=0.1 vol=0.1
`,
};

const inPage = (base, folder, source) => `(async () => { try {
  const { GameAudio } = await import(${JSON.stringify(`${base}src/game/index.ts`)});
  const folder = ${JSON.stringify(folder)};
  const checks = {}, report = {};
  const said = [];
  for (const kind of ['error', 'info', 'warn']) console[kind] = (...words) => said.push(words.join(' '));
  const heard = (text) => said.some((line) => line.includes(text));
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const until = async (test, ms = 8000) => { for (const end = performance.now() + ms; performance.now() < end; await wait(20)) if (test()) return true; return false; };
  const game = new GameAudio({ music: folder, sfx: folder + 'sounds.sfx', gainDb: { c: -3 } });
  const slot = (name) => game.songs.get(name)?.slot ?? null;
  const running = () => [...game.songs.values()].filter((entry) => entry.slot?.playing).map((entry) => entry.slot.theme).join();
  const playing = (name) => game.playing?.theme === name;
  const rms = async (node, ms) => {
    const meter = game.ctx.createAnalyser(); meter.fftSize = 4096; node.connect(meter);
    await wait(120); // a new meter reads zeros until it fills
    const data = new Float32Array(4096), seen = [];
    for (const end = performance.now() + ms; performance.now() < end; await wait(40)) {
      meter.getFloatTimeDomainData(data); seen.push(Math.sqrt(data.reduce((sum, x) => sum + x * x, 0) / data.length));
    }
    node.disconnect(meter); return seen;
  };
  const mean = (list) => list.reduce((sum, x) => sum + x, 0) / list.length;

  checks.quietBeforeInit = !game.ready && game.sfx('hit') === false && game.state === 'none';
  game.playMusic('a');
  await game.init();
  checks.sfxReadyAfterInit = game.sfx('hit') === true && game.counts.hit === 1;
  checks.startsSongAskedForEarly = await until(() => playing('a'));
  checks.source = game.playing?.source === ${JSON.stringify(source)};
  await wait(1200);
  const steady = mean(await rms(game.musicBus, 800));
  checks.heard = steady > 0.001;
  // What reaches the speakers, not a bus inside: a baked song, at full volume, as loud as games are mixed.
  const spoken = mean(await rms(game.graph.output, 800));
  report.outputDb = 20 * Math.log10(spoken);
  checks.loudEnough = ${source === 'files'} ? report.outputDb > -28 && report.outputDb < -14 : report.outputDb > -40;
  report.steady = steady;

  const layerLevel = (name) => slot(name).song.source === 'files' ? slot(name).song.layerGains.get('boss').fader.levelAt(game.ctx.currentTime) : null;
  game.setIntensity(true); await wait(1700);
  const withBoss = mean(await rms(game.musicBus, 800));
  game.playMusic('a', false); await wait(1700);
  const without = mean(await rms(game.musicBus, 800));
  report.bossRatio = withBoss / without;
  checks.bossLayerFades = withBoss > without * 1.1 && playing('a') && [0, null].includes(layerLevel('a'));

  checks.startsWithoutBoss = Math.abs(without / steady - 1) < 0.3;

  // The old song plays on until the next is ready, and the two overlap.
  game.playMusic('b', false, { crossfade: 1 });
  checks.oldPlaysUntilReady = playing('a');
  await until(() => playing('b')); await wait(500);
  checks.crossfadeOverlaps = running() === 'a,b';
  const during = await rms(game.musicBus, 700); await wait(700);
  report.crossfadeLowest = Math.min(...during) / steady;
  checks.crossfadeKeepsLevel = report.crossfadeLowest > 0.35;
  checks.crossfadeStopsOld = running() === 'b';
  checks.freesOldSong = slot('a') === null;

  // load() keeps what a scene needs, and drops the rest.
  await game.load('a', 'c');
  checks.loadReadies = slot('a') !== null && slot('c') !== null && !slot('a').playing;
  const start = performance.now(); game.playMusic('a', false, { crossfade: 1 });
  checks.loadedStartsAtOnce = playing('a') && performance.now() - start < 50;
  await wait(600);

  // Turning back mid-fade picks the song up where it is.
  let restarts = 0;
  const { song: first } = slot('a'), begin = first.start;
  first.start = function () { restarts += 1; return begin.call(this); };
  game.playMusic('c', false, { crossfade: 1 }); await wait(500);
  game.playMusic('a', false, { crossfade: 0.5 }); await wait(900);
  checks.crossfadeTurnsBack = playing('a') && restarts === 0 && running() === 'a' && slot('a').fader.levelAt(game.ctx.currentTime) === 1;
  // Stopping and starting again plays from the top.
  game.stopMusic(); game.playMusic('a'); await wait(500);
  checks.restartsFromTop = playing('a') && restarts === 1;
  first.start = begin;
  for (const name of ['c', 'a', 'c', 'a', 'c']) { game.playMusic(name, false, { crossfade: 0.4 }); await wait(60); }
  await wait(900);
  checks.rapidSwitches = running() === 'c' && playing('c');
  game.playMusic('a'); await wait(600);
  checks.defaultIsACut = running() === 'a';

  // At level 0 the song plays on unheard, and another is not started until it can be heard.
  game.setMusicLevel(0); await wait(700);
  checks.muted = Math.max(...await rms(game.musicBus, 200)) < 0.0005 && playing('a') && game.musicWanted;
  game.playMusic('c'); await wait(300);
  checks.waitsWhileMuted = running() === '' && game.theme === 'c';
  game.setMusicLevel(1); await until(() => playing('c')); await wait(2000);
  report.unmuted = mean(await rms(game.musicBus, 600)) / steady;
  checks.unmutePlaysNewSong = playing('c') && report.unmuted > 0.2;
  game.stopMusic(); await wait(300);
  checks.stops = running() === '' && !game.musicWanted;

  await game.suspend(); const hidden = game.state, whilePaused = game.sfx('win'); await game.resume();
  checks.suspends = hidden === 'suspended' && whilePaused === false && game.state === 'running';

  // Ducking, measured on a constant signal through the music path.
  await wait(1500);
  const feed = game.ctx.createConstantSource(); feed.offset.value = 0.1;
  feed.connect(game.graph.duckGain); feed.start(); await wait(150);
  const level = async () => mean(await rms(game.musicBus, 100));
  const full = await level();
  const db = async () => 20 * Math.log10((await level()) / full);
  game.sfx('win', { duck: true }); await wait(300);
  report.duckDb = await db(); await wait(1500); report.afterDuckDb = await db();
  checks.ducks = Math.abs(report.duckDb + 9) < 0.3 && Math.abs(report.afterDuckDb) < 0.1;
  game.duckMusic(0.4); await wait(150); game.duckMusic(0.9); await wait(500);
  checks.ducksJoin = Math.abs(await db() + 9) < 0.3;
  await wait(1300); game.duckMusic(NaN); game.duckMusic(-1); await wait(200);
  checks.badDucksIgnored = Math.abs(await db()) < 0.1;
  const settled = async (value) => { game.setMusicLevel(value); await wait(900); return level(); };
  checks.clampsLevels = Math.abs(await settled(2) / full - 1) < 0.01 && await settled(-1) < 0.001 && await settled(NaN) < 0.001 && heard('levels go from 0 to 1');
  game.setMusicLevel(1); feed.stop(); await wait(300);

  // Pitch and volume reach the player: count the tone's cycles and compare its level.
  const cycles = async (options) => {
    const meter = game.ctx.createAnalyser(); meter.fftSize = 8192; game.sfxBus.connect(meter);
    game.sfx('hit', options); await wait(200);
    const data = new Float32Array(8192); meter.getFloatTimeDomainData(data); game.sfxBus.disconnect(meter); await wait(500);
    let count = 0, max = 0;
    for (let i = 4096; i < 8192; i += 1) { if (data[i - 1] <= 0 && data[i] > 0) count += 1; max = Math.max(max, data[i]); }
    return { count, max };
  };
  const plain = await cycles(), high = await cycles({ pitch: 2 }), quiet = await cycles({ volume: 0.25 });
  report.pitchRatio = high.count / plain.count; report.volumeRatio = quiet.max / plain.max;
  checks.pitchedSfx = Math.abs(report.pitchRatio - 2) < 0.1 && report.volumeRatio > 0.1 && report.volumeRatio < 0.5;
  game.setSfxLevel(0); checks.sfxOff = game.sfx('hit') === false; game.setSfxLevel(1);

  // Good sounds: the baked file when there is one, else made here; the same limit either way.
  const madeHere = () => said.filter((line) => line.includes('the sounds are made on this device')).length;
  const before = madeHere();
  const good = new GameAudio({ sfx: folder + 'good.sfx' });
  await good.init();
  const goodMeter = good.ctx.createAnalyser(); goodMeter.fftSize = 4096; good.sfxBus.connect(goodMeter);
  checks.soundLimit = good.sfx('hit') === true && good.sfx('hit') === false;
  await wait(200);
  const heardIt = new Float32Array(4096); goodMeter.getFloatTimeDomainData(heardIt);
  checks.soundsPlay = Math.max(...heardIt) > 0.02;
  checks.soundsSource = (madeHere() === before) === ${source === 'files'};
  const goodCtx = good.ctx; good.dispose(); await goodCtx.close();

  // Mistakes: a message that says what to do, and the game goes on.
  checks.typoInSound = game.sfx('explosionn') === false && heard("Did you mean 'explosion'?");
  checks.badSoundLosesOnlyItself = heard('line 6') && game.sfx('broken') === false && !heard("no sound called 'broken'") && game.sfx('explosion') === true;
  game.playMusic('a'); await until(() => playing('a'));
  game.playMusic('nosuch'); await until(() => heard("no song called 'nosuch'"));
  checks.missingSong = playing('a') && heard("no song called 'nosuch'");
  game.playMusic('bad'); await until(() => heard('bad.song has mistakes'));
  checks.badSong = playing('a') && heard('bad.song has mistakes');
  checks.liveNote = heard("'a' plays live") === ${source === 'live'};
  game.playMusic('c', true); await until(() => playing('c'));
  checks.noBossLayer = heard("'c' has no 'boss' layer");
  for (const options of [undefined, { themes: {} }, { sfx: 'nowhere.sfx' }]) {
    const wrong = new GameAudio(options);
    wrong.playMusic('a'); wrong.sfx('hit'); wrong.setIntensity(true);
    await wrong.init(); await wait(50); wrong.sfx('hit'); wrong.stopMusic();
    const { ctx } = wrong; wrong.dispose(); await ctx.close();
  }
  checks.wrongOptions = heard('needs to know your files') && heard("no option 'themes'") && heard('needs the music option') && heard('could not load the sounds at nowhere.sfx');

  game.playMusic('a', false, { crossfade: 2 }); await until(() => playing('a')); await wait(300);
  const { ctx } = game; const last = slot('a').song;
  game.dispose(); await wait(100);
  checks.disposes = !game.ready && game.playing === null && game.songs.size === 0 && game.sfx('hit') === false && last.output.numberOfOutputs === 1;
  await ctx.close();
  return { checks, report };
} catch (error) { return { error: String(error && error.stack || error) }; } })()`;

const server = await startServer();
let ok = true;
mkdirSync(join(root, 'tmp'), { recursive: true });
try {
  for (const source of sources) {
    const folder = mkdtempSync(join(root, 'tmp/game-check-'));
    let page;
    try {
      for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
      if (source === 'files') {
        const baked = spawnSync(process.execPath, [join(root, 'bin/toneweft.mjs'), 'bake', folder, '--format', 'wav'], { encoding: 'utf8' });
        if (baked.status !== 0) throw new Error(baked.stderr);
      }
      for (const [name, text] of Object.entries(withMistakes)) writeFileSync(join(folder, name), text);
      page = await openEdge();
      await page.goto(server.url, 1500);
      const base = new URL(server.url).pathname;
      const result = await page.ev(inPage(base, `${base}tmp/${basename(folder)}/`, source));
      if (!result?.checks) throw new Error(result?.error ?? 'the browser stopped');
      for (const [name, passed] of Object.entries(result.checks)) console.log(`${passed ? 'ok  ' : 'FAIL'} ${source}: ${name}`);
      console.log(JSON.stringify(result.report));
      ok &&= Object.values(result.checks).every(Boolean);
    } finally {
      await page?.close().catch(() => {});
      rmSync(folder, { recursive: true, force: true });
    }
  }
} catch (error) {
  ok = false;
  console.error(`game-audio: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await server.close();
}
process.exitCode = ok ? 0 : 1;
