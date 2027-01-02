// Baked music check, in a real browser: renders songs as `toneweft bake` does and plays them (intro,
// then loop passes), looking for clicks at the ends of a buffer, gaps at a seam and passes that differ;
// freezes the page across a loop point; runs `toneweft bake`, opens the files as a game does and compares
// them with the render; checks that rendered sound effects match the live ones, and bakes a `.sfx` file and compares it too. The files are MP3
// when ffmpeg is installed, else WAV. Prints one JSON line per check, then {"ok":true|false}.
//   npm run check:bake
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { openEdge } from './cdp.mjs';
import { startServer } from './server.mjs';

const root = resolve(import.meta.dirname, '../..');
const demo = readFileSync(resolve(root, 'examples/demo.song'), 'utf8');
const demoSfx = readFileSync(resolve(root, 'examples/demo.sfx'), 'utf8');

// An intro, bars after the loop, a boss layer, a pad held to the loop end and a long-reverb style, so the
// seams have tails to overlap.
const seamTest = `title: Seam test
composer: original
year: 2026
source: original
category: originals
style: cinematic
key: D minor
tempo: 100
time: 4/4
loop: 3-6

track pad role=pad
| [D3 F3 A3]/1 | % | [D3 F3 A3]/1 | [Bb2 D3 F3]/1 | [C3 E3 G3]/1 | [A2 C#3 E3]/1 | [D3 F3 A3]/1 | % |

track lead role=lead
| r/1 | r/2 A4/4 C5/4 | D5/4 E5/4 F5/2 | D5/2 Bb4/2 | C5/4 E5/4 G5/2 | E5/1 | D5/1 | r/1 |

track drums role=drums
| R | R | [k cr]/4 s/4 k/4 s/4 | k/4 s/4 k/4 s/4 | k/4 s/4 k/4 s/4 | k/4 s/4 [k s]/8 s/8 s/8 s/8 | [k cr]/1 | R |

track brass role=counter layer=boss
| R | R | D3/2 F3/2 | Bb2/1 | C3/2 E3/2 | A2/1 | R | R |
`;

/** Plays a song through BakedSong offline: the intro and three passes. */
const seams = (name, text) => `
  const { BakedSong } = await from('game/baked-song.ts');
  const { bakeCue } = await from('game/bake.ts');
  const { parseSong } = await from('music/song.ts');
  const parsed = parseSong(${JSON.stringify(text)});
  if (!parsed.ok) throw new Error(parsed.errors.join('; '));
  const cue = await bakeCue(parsed.song, { mono: true });
  // Every buffer must start and end silent, or a pass would click where it starts or stops.
  let edge = 0;
  for (const part of [cue.intro, cue.loop]) for (const buffer of Object.values(part?.stems ?? {})) {
    const data = buffer.getChannelData(0);
    edge = Math.max(edge, Math.abs(data[0]), Math.abs(data[data.length - 1]));
  }
  const rate = 44100, loop = cue.loop.seconds, intro = cue.intro?.seconds ?? 0;
  const length = intro + 3 * loop + 1;
  const ctx = new OfflineAudioContext(1, Math.ceil(length * rate), rate);
  const song = new BakedSong(ctx, cue);
  song.output.connect(ctx.destination);
  const loopStart = song.start() + intro;
  // An offline render outruns the page's timers, so stop it every second to book as the timer would.
  for (let t = 1; t < length; t += 1) void ctx.suspend(t).then(() => { song.book(); return ctx.resume(); });
  const out = (await ctx.startRendering()).getChannelData(0);
  song.dispose();
  const win = Math.round(0.05 * rate);
  const rms = (at) => {
    let sum = 0;
    const start = Math.round(at * rate);
    for (let i = start; i < start + win && i < out.length; i += 1) sum += out[i] * out[i];
    return Math.sqrt(sum / win);
  };
  const levels = [];
  for (let t = loopStart; t < loopStart + 2.9 * loop; t += 0.05) levels.push(rms(t));
  const median = [...levels].sort((x, y) => x - y)[Math.floor(levels.length / 2)];
  // A gap is a 50 ms window near a seam far quieter than the loop's median level.
  let quietest = Infinity;
  for (const seam of [...(intro > 0 ? [loopStart] : []), loopStart + loop, loopStart + 2 * loop]) {
    for (let t = seam - 0.3; t < seam + 0.3; t += 0.05) quietest = Math.min(quietest, rms(t));
  }
  const gap = quietest < median / 100;
  // Passes 2 and 3 start over the same ringing tail, so their levels must match.
  let worst = 0;
  for (let t = 0; t + 0.05 <= loop * 0.9; t += 0.05) {
    const a = rms(loopStart + loop + t), c = rms(loopStart + 2 * loop + t);
    if (Math.max(a, c) >= median / 30) worst = Math.max(worst, Math.abs(20 * Math.log10((a + 1e-9) / (c + 1e-9))));
  }
  return { check: ${JSON.stringify(name)}, pass: edge < 1e-3 && median > 1e-4 && !gap && worst < 1, layers: cue.layers,
    intro: +intro.toFixed(2), loop: +loop.toFixed(2), stemEdge: +edge.toExponential(1), seamGap: gap, passMatchDb: +worst.toFixed(2) };`;

// A game that freezes its page across a loop point (a level load) must keep its music, and passes that are
// over must not pile up.
const freeze = `
  const { BakedSong } = await from('game/baked-song.ts');
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const ctx = new AudioContext();
  await ctx.resume();
  const seconds = 3, preroll = 0.05;
  const tone = ctx.createBuffer(1, Math.ceil((seconds + preroll) * ctx.sampleRate), ctx.sampleRate);
  const data = tone.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) data[i] = 0.2 * Math.sin((2 * Math.PI * 220 * i) / ctx.sampleRate);
  const starts = [];
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (when = 0, offset = 0) { starts.push(offset); return start.call(this, when, offset); };
  const song = new BakedSong(ctx, { preroll, layers: ['base'], intro: null, loop: { seconds, stems: { base: tone } } });
  song.output.connect(ctx.destination);
  try {
    song.start();
    await wait(1500);
    for (const until = performance.now() + 3000; performance.now() < until;);
    await wait(1300);
    const late = Math.max(...starts), kept = song.sources.size;
    return { check: 'freeze', pass: starts.length >= 3 && late === 0 && kept <= 4, passes: starts.length, lateSeconds: +late.toFixed(2), kept };
  } finally {
    AudioBufferSourceNode.prototype.start = start;
    song.dispose();
    await ctx.close();
  }`;

/** The files must open as the same music, in time and at the same level, in every part. */
const filesMatch = (folder) => `
  const { bakeCue } = await from('game/bake.ts');
  const { parseSong } = await from('music/song.ts');
  const { downloadSong, openSong } = await from('game/song-files.ts');
  const cue = await bakeCue(parseSong(${JSON.stringify(seamTest)}).song);
  const song = await openSong(new OfflineAudioContext(2, 1, 44100), await downloadSong(${JSON.stringify(folder)}, 'seam test'));
  if (song.source !== 'files') return { error: 'played live' };
  // The bake moves every song to one loudness; here only the files are judged, so that move is taken back out.
  const { matchDb } = await (await fetch(${JSON.stringify(folder)} + 'seam test.baked.json')).json();
  const level = song.output.gain.value / 10 ** (matchDb / 20);
  // Each bake draws its own reverb noise, so one quiet part can differ by a dB or two; the total can't.
  let partDb = 0, renderSum = 0, fileSum = 0, shift = 0;
  for (const part of ['intro', 'loop']) for (const layer of cue.layers) {
    const a = cue[part].stems[layer].getChannelData(0), b = song.cue[part].stems[layer].getChannelData(0);
    let ea = 0, eb = 0;
    for (let i = 0; i < a.length; i += 1) { ea += a[i] * a[i]; eb += ((b[i] ?? 0) * level) ** 2; }
    if (ea / a.length < 1e-8) continue;
    partDb = Math.max(partDb, Math.abs(10 * Math.log10(eb / ea)));
    renderSum += ea;
    fileSum += eb;
    // The lag at which the two match best is the shift: the reverb's noise differs, the notes don't.
    let best = -Infinity, at = 0;
    for (let lag = -600; lag <= 600; lag += 2) {
      let sum = 0;
      for (let i = 6000; i < 50000; i += 3) sum += a[i] * (b[i + lag] ?? 0);
      if (sum > best) { best = sum; at = lag; }
    }
    shift = Math.max(shift, Math.abs(at));
  }
  return { levelDb: +(10 * Math.log10(fileSum / renderSum)).toFixed(2), partDb: +partDb.toFixed(2), shiftMs: +(shift / 44.1).toFixed(1) };`;

// A rendered sound must be as loud as the one built live; only sounds with verb may ring on in the reverb.
const sfx = `
  const { Sfx } = await from('game/sfx.ts');
  const { parseSfx } = await from('sfx/parse.ts');
  const { bank } = parseSfx(${JSON.stringify(demoSfx)});
  const measure = async (sound, rendered, reverbSeconds) => {
    const ctx = new OfflineAudioContext(1, Math.ceil((sound.length + 1) * 44100), 44100);
    const player = new Sfx(ctx, { destination: ctx.destination, reverbSeconds, random: () => 0.7 });
    const loaded = player.load({ types: [], sounds: [{ ...sound, type: undefined }] });
    if (rendered) await loaded;
    player.play(sound.name, { when: 0 });
    const data = (await ctx.startRendering()).getChannelData(0);
    const rms = (from, to) => Math.sqrt(data.slice(from, to).reduce((sum, x) => sum + x * x, 0) / (to - from));
    const end = Math.ceil((sound.length + 0.2) * 44100);
    return { whole: rms(0, end), seconds: player.rendered.get(sound.name)?.duration };
  };
  let worst = 0;
  const wrong = [];
  for (const sound of bank.sounds) {
    const live = await measure(sound, false, 0), dry = await measure(sound, true, 0), wet = await measure(sound, true, 2.8);
    worst = Math.max(worst, Math.abs(20 * Math.log10(dry.whole / live.whole)));
    const rings = sound.layers.some((layer) => layer.verb > 0) ? wet.seconds > dry.seconds + 0.05 : wet.seconds === dry.seconds;
    if (!rings) wrong.push(sound.name + ' ' + dry.seconds.toFixed(2) + ' ' + wet.seconds.toFixed(2));
  }
  return { check: 'sfx', pass: worst < 1 && wrong.length === 0, worstDb: +worst.toFixed(2), wrongReverb: wrong };`;

/** The baked sounds beside the same ones made on the spot. */
const soundsMatch = (address) => `
  const { loadSounds } = await from('game/sound-files.ts');
  const { liveSounds } = await from('game/live-sounds.ts');
  const address = ${JSON.stringify(address)};
  const baked = await loadSounds(address, 1.6), live = await liveSounds(await (await fetch(address)).text(), 1.6);
  if (!('at' in baked.sounds[0])) return { error: 'made from the text' };
  const db = (data, n) => { let sum = 0; for (let i = 0; i < Math.min(n, data.length); i += 1) sum += data[i] ** 2; return 10 * Math.log10(sum / n + 1e-12); };
  let worstDb = 0, match = 1, sameShape = baked.sounds.length === live.sounds.length;
  for (const sound of live.sounds) {
    const a = live.rendered.get(sound.name), b = baked.rendered.get(sound.name), x = a.getChannelData(0), y = b.getChannelData(0);
    const { type, length, vary, voices, gap, seconds } = baked.sounds.find(({ name }) => name === sound.name);
    // The hall is random noise, so where its tail falls under the cut moves by up to 0.4 s from one render to the
    // next, baked or not. The file must hold the whole tail of its own render.
    sameShape &&= a.numberOfChannels === b.numberOfChannels && Math.abs(b.duration - seconds) < 0.001 && Math.abs(a.duration - b.duration) < 0.6 &&
      JSON.stringify([baked.types, type, length, vary, voices, gap]) === JSON.stringify([live.types, sound.type, sound.length, sound.vary, sound.voices, sound.gap]);
    const n = Math.round(sound.length * 44100);
    worstDb = Math.max(worstDb, Math.abs(db(x, n) - db(y, n)));
    if (sound.layers.some((layer) => layer.kind === 'noise')) continue;
    // The two waves must line up as they are. (Sliding one to find a better fit can't tell a wave from the next.)
    let both = 0, xx = 1e-12, yy = 1e-12;
    for (let i = 0; i < Math.min(9000, x.length, y.length); i += 1) { both += x[i] * y[i]; xx += x[i] ** 2; yy += y[i] ** 2; }
    match = Math.min(match, both / Math.sqrt(xx * yy));
  }
  return { worstDb: +worstDb.toFixed(2), match: +match.toFixed(3), sameShape, otherReverbIsLive: !('at' in (await loadSounds(address, 2.8)).sounds[0]) };`;

const server = await startServer();
let page;
let ok = true;
const report = (name, result) => {
  if (result?.pass !== true) ok = false;
  console.log(JSON.stringify(result ?? { check: name, pass: false, error: 'the browser stopped' }));
};
try {
  page = await openEdge();
  await page.goto(server.url, 1500);
  const base = new URL(server.url).pathname;
  const inPage = (body) => page.ev(`(async () => { try {
    const from = (file) => import(${JSON.stringify(base)} + 'src/' + file);
    ${body}
  } catch (error) { return { error: String(error && error.stack || error) }; } })()`);

  report('demo', await inPage(seams('demo', demo)));
  report('seam-test', await inPage(seams('seam-test', seamTest)));
  report('freeze', await inPage(freeze));

  mkdirSync(resolve(root, 'tmp'), { recursive: true });
  const folder = mkdtempSync(resolve(root, 'tmp/bake-check-'));
  try {
    writeFileSync(join(folder, 'seam test.song'), seamTest);
    const format = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0 ? 'mp3' : 'wav';
    const bake = (...extra) => spawnSync(process.execPath,
      [resolve(root, 'bin/toneweft.mjs'), 'bake', folder, '--format', format, ...extra], { encoding: 'utf8' });
    const first = bake();
    const again = bake();
    const checkExit = bake('--check').status;
    const match = await inPage(filesMatch(`${base}tmp/${basename(folder)}/`));
    writeFileSync(join(folder, 'seam test.song'), `${seamTest}# edited\n`);
    const checkExitAfterEdit = bake('--check').status;
    const tooBig = bake('--max-mb', '1');
    const refusesTooBig = tooBig.status === 1 && tooBig.stderr.includes('over the limit of 1 MB');
    const files = readdirSync(folder).length; // the song, its .baked.json, and two parts of two layers
    const skipsUnchanged = again.stdout.includes('unchanged');
    const pass = first.status === 0 && Math.abs(match?.levelDb) < 1 && match.partDb < 3 && match.shiftMs < 1 && files === 6 &&
      refusesTooBig && skipsUnchanged && checkExit === 0 && checkExitAfterEdit === 1;
    report('files', { check: 'files', pass, format, ...match, files, refusesTooBig, skipsUnchanged, checkExit, checkExitAfterEdit, ...(pass ? {} : { output: first.stderr }) });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }

  // A song written 20 dB quieter than another must play as loud as it in the game, and its file must be loud
  // enough to hear in any player. A song that is silent is refused. Nobody types a volume in.
  const volumes = mkdtempSync(resolve(root, 'tmp/bake-check-'));
  try {
    const at = (vol) => seamTest.replace(/^(track .*?)( vol=\S+)?$/gm, `$1 vol=${vol}`);
    writeFileSync(join(volumes, 'loud.song'), at(0.9));
    writeFileSync(join(volumes, 'faint.song'), at(0.09));
    const format = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0 ? 'mp3' : 'wav';
    const bake = () => spawnSync(process.execPath, [resolve(root, 'bin/toneweft.mjs'), 'bake', volumes, '--format', format], { encoding: 'utf8' });
    const first = bake();
    const heard = await inPage(`
      const { downloadSong, openSong } = await from('game/song-files.ts');
      const out = {};
      for (const name of ['loud', 'faint']) {
        const song = await openSong(new OfflineAudioContext(2, 1, 44100), await downloadSong(${JSON.stringify(`${base}tmp/${basename(volumes)}/`)}, name));
        const data = song.cue.loop.stems[song.layers[0]].getChannelData(0);
        let sum = 0, peak = 0;
        for (const x of data) { sum += x * x; peak = Math.max(peak, Math.abs(x)); }
        out[name] = { played: 10 * Math.log10(sum / data.length) + 20 * Math.log10(song.output.gain.value), peak };
      }
      return out;`);
    const apartDb = Math.abs(heard?.loud?.played - heard?.faint?.played);
    writeFileSync(join(volumes, 'silent.song'), at(0));
    const silent = bake();
    const refusesSilence = silent.status === 1 && silent.stderr.includes('is silent');
    const pass = first.status === 0 && apartDb < 1 && heard.faint.peak > 0.5 && refusesSilence;
    report('volumes', { check: 'volumes', pass, apartDb: +apartDb.toFixed(2), faintFilePeak: +heard?.faint?.peak.toFixed(2), refusesSilence, ...(pass ? {} : { output: first.stderr + silent.stderr, error: heard?.error }) });
  } finally {
    rmSync(volumes, { recursive: true, force: true });
  }

  report('sfx', await inPage(sfx));

  // Baked sounds must open as the same sounds, and a change of text or reverb must make the game use the text.
  const sounds = mkdtempSync(resolve(root, 'tmp/bake-check-'));
  try {
    writeFileSync(join(sounds, 'game.sfx'), demoSfx);
    const format = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0 ? 'mp3' : 'wav';
    const bake = (...extra) => spawnSync(process.execPath,
      [resolve(root, 'bin/toneweft.mjs'), 'bake', join(sounds, 'game.sfx'), '--format', format, '--reverb', '1.6', ...extra], { encoding: 'utf8' });
    const run = bake();
    const checkExit = bake('--check').status;
    const result = await inPage(soundsMatch(`${base}tmp/${basename(sounds)}/game.sfx`));
    writeFileSync(join(sounds, 'game.sfx'), `${demoSfx}# edited\n`);
    const edited = await inPage(`const { loadSounds } = await from('game/sound-files.ts');
      return { live: !('at' in (await loadSounds(${JSON.stringify(`${base}tmp/${basename(sounds)}/game.sfx`)}, 1.6)).sounds[0]) };`);
    const pass = run.status === 0 && checkExit === 0 && bake('--check').status === 1 && result?.worstDb < 1 && result.match > 0.97 &&
      result.sameShape && result.otherReverbIsLive && edited?.live === true;
    report('sound-files', { check: 'sound-files', pass, format, ...result, edited: edited?.live, ...(pass ? {} : { output: run.stderr }) });
  } finally {
    rmSync(sounds, { recursive: true, force: true });
  }
  console.log(JSON.stringify({ ok }));
} catch (error) {
  ok = false;
  console.error('bake check failed:', error);
} finally {
  await page?.close().catch(() => {});
  await server.close();
}
process.exitCode = ok ? 0 : 1;
