#!/usr/bin/env node
// Toneweft command line: check songs, render a song to an
// audio file, bake game cues to files, measure per-song loudness trims, or start the dev-only audition page for a folder of songs.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { STYLES } from '../tools/browser/styles.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CLI = pathToFileURL(resolve(ROOT, 'dist/cli.js')).href;
/** Commands that run in this process, not a child: stopping them then stops their browser too. */
const IN_PROCESS = {
  render: { script: 'render.mjs', needs: '<song>' },
  bake: { script: 'bake-files.mjs', needs: '<song|dir>' },
};
/** Commands that run a browser script as it is: what each needs first, and whether that is a file here. */
const SCRIPTS = {
  sfx: { script: 'sfx-levels.mjs', needs: '<file.sfx> [--against <commit | file.sfx>]', path: true },
  'song-levels': { script: 'song-levels.mjs', needs: '<dir>', path: false },
  'patch-levels': { script: 'patch-levels.mjs', needs: null, path: false },
  levels: { script: 'levels.mjs', needs: '<id:note,...>', path: false },
  timbre: { script: 'timbre.mjs', needs: '<style> <instrument,...>', path: false },
};
const AUDITION = pathToFileURL(resolve(ROOT, 'tools/audition/server.mjs')).href;

const USAGE = `Usage: toneweft <command> [arguments]

Commands:
  check <song> [--style <id|all>]        Everything about one song: clashes, energy, levels, and a
        [--detail]                       list of what to fix with the edit to try; --detail adds each
                                         part's density, range and load, and every note it counted
  check <dir|sfx> [--detail]             A quick line for every song and sfx file in a folder;
        [--siblings <style>]             --siblings compares the instruments of the songs in a style
        [--max-loop-seconds=N]           Both warn about cues (songs with loop:) over the length
        [--max-intro-seconds=N]          limits: loop 60, intro 15, ending 15, song 90 seconds
        [--max-ending-seconds=N]
        [--max-song-seconds=N]
  render <song> [--out <file>]           Save a song as an audio file, levelled to -14 LUFS:
        [--style <id>]                   .mp3 (needs ffmpeg, else a .wav is saved) or .wav;
        [--target <lufs>]                <song>.mp3 in the current folder by default
  bake <song|sfx|dir> [--out <dir>]      Save a game's songs and sounds as audio files, a song one per
        [--mono] [--bitrate <kbps>]      layer, so the shipped game plays those (docs/games.md);
        [--format mp3|wav] [--style <id>] unchanged songs are skipped, --force bakes them anyway, and
        [--force] [--check]              --check only fails if a song needs baking; a song over
        [--max-mb <n>]                   50 MB of game memory is refused unless --max-mb allows it
        [--quality game|full]            game, the default, is light on a player's device; full is for the
        [--max-sources <n>]              best sound, with no limits; each setting can be changed by itself
        [--loudness <lufs>]              --loudness is how loud every song plays; default -31
        [--reverb <s>]                   --reverb is the game's reverbSeconds, for sounds; default 2.8
  sfx <file.sfx>                         Render each sound and report peak, loudness and repeat stacking,
        [--against <commit|file>]        and fail if one changed since the last commit doesn't fit the game
  audition <dir> [--host] [--https]      Start the dev-only audition page for a song folder; for a
                                         phone on the LAN use both (AudioWorklet needs HTTPS)
  song-levels <dir> [--table <file>]     Render every song in every style and print the trim
        [--write] [--resume]             (dB) that brings it to -14 LUFS; --write saves the
        [--songs a,b] [--styles a,b|home] table (.json or .ts) after every song
        [--target <lufs>]
  compose <script> <dir> [--watch]       Run a song's script and check the song it writes in <dir>;
                                         --watch does both again on every save
  midi <file.mid> [--time 3/8]           Turn a MIDI file into bars for a song script
        [--pickup <ticks>] [--grid <n>] [--json <file>]
  groove <file.mid> [--time 4/4]         Print a beat's swing, hit positions and velocities, to write
        [--grid <n>] [--json <file>]     the same into a song
  scripts <dir>                          Fail if song scripts copy toneweft/compose or each other
  copies <dir...>                        Fail if an app holds code copied from Toneweft
  patch-levels [style]                   Measure how loud every instrument plays at vol=1
  levels <id:note,...>                   Compare instruments' level and low/mid/high energy
  timbre <style> <instrument,...> [note] Compare instruments' harmonics
  song-levels --merge <dir> --table <file>  Merge per-style tables from <dir>/<style>/<file>

Options:
  -h, --help                             Show this help
`;

/** The CLI bundle is built by `prepare`; a source checkout needs `npm run build:cli`. */
async function loadCli() {
  try {
    return await import(CLI);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`toneweft: cannot load ${CLI}: ${detail}`);
    console.error('Run `npm run build:cli` in the Toneweft checkout, or reinstall the package.');
    process.exit(1);
  }
}

/** The commands that open a browser page need the optional peer dependency. */
async function requireVite(command) {
  try {
    await import('vite');
  } catch {
    console.error(`toneweft ${command} needs vite: npm install -D vite`);
    process.exit(1);
  }
}

function fail(message) {
  console.error(message);
  console.error(USAGE);
  process.exit(2);
}

async function main(argv) {
  const [command, ...args] = argv;
  if (!command || argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(USAGE);
    return;
  }
  if (command === 'check') {
    const valued = ['--siblings', '--style'];
    const target = args.find((arg, i) => !arg.startsWith('-') && !valued.includes(args[i - 1]));
    if (!target) fail('toneweft check: missing <song|dir|sfx>');
    const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
    const siblings = option('--siblings');
    const style = option('--style');
    if (args.includes('--siblings') && !STYLES.includes(siblings)) fail(`toneweft check: --siblings needs a style: ${STYLES.join(', ')}`);
    if (args.includes('--style') && ![...STYLES, 'all'].includes(style)) fail(`toneweft check: --style needs all or a style: ${STYLES.join(', ')}`);
    const oneSong = target.endsWith('.song');
    if (oneSong && siblings) fail('toneweft check: --siblings needs a folder');
    if (!oneSong && style) fail('toneweft check: --style needs one song');
    const detail = args.includes('--detail');
    const limits = {};
    for (const arg of args) {
      const match = /^--max-(loop|intro|ending|song)-seconds=(.*)$/.exec(arg);
      if (!match) continue;
      const value = Number(match[2]);
      if (!(value > 0)) fail(`toneweft check: ${arg} needs a number of seconds above 0`);
      limits[`${match[1]}Seconds`] = value;
    }
    const { checkSong, runCheck } = await loadCli();
    const path = resolve(process.cwd(), target);
    let result;
    if (oneSong) {
      // Loaded when the song has parsed, so a mistake in it shows at once and needs no vite.
      const measure = async (...song) => {
        await requireVite('check <song>');
        const { measureTracks } = await import('../tools/browser/track-levels.mjs');
        return measureTracks(...song);
      };
      result = await checkSong(path, { measure, detail, limits, styles: style === 'all' ? STYLES : [style ?? null] });
    } else {
      result = runCheck(path, { detail, limits, siblings });
    }
    console.log(result.output);
    process.exitCode = result.code;
    return;
  }
  if (command === 'copies') {
    if (args.length === 0) fail('toneweft copies: missing <dir...>');
    const { main: findCopies } = await import('../tools/copies.mjs');
    process.exitCode = findCopies(args);
    return;
  }
  if (command === 'midi') {
    if (args.length === 0) fail('toneweft midi: missing <file.mid>');
    (await import('../tools/compose/midi.mjs')).main(args);
    return;
  }
  const compose = { groove: 'groove.mjs', compose: 'loop.mjs', scripts: 'scripts.mjs' };
  if (Object.hasOwn(compose, command)) {
    if (command === 'scripts') await requireVite(command);
    const script = resolve(ROOT, 'tools/compose', compose[command]);
    process.exitCode = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit' }).status ?? 1;
    return;
  }
  if (Object.hasOwn(SCRIPTS, command)) {
    const { script, needs, path } = SCRIPTS[command];
    if (needs && args.length === 0) fail(`toneweft ${command}: missing ${needs}`);
    if (!args.includes('--merge')) await requireVite(command);
    const [first, ...rest] = args;
    const passed = path ? [resolve(process.cwd(), first), ...rest] : args;
    const result = spawnSync(process.execPath, [resolve(ROOT, 'tools/browser', script), ...passed], { stdio: 'inherit' });
    process.exitCode = result.status ?? 1;
    return;
  }
  if (Object.hasOwn(IN_PROCESS, command)) {
    const { script, needs } = IN_PROCESS[command];
    if (args.length === 0) fail(`toneweft ${command}: missing ${needs}`);
    if (!args.includes('--check')) await requireVite(command);
    const path = resolve(ROOT, 'tools/browser', script);
    process.argv = [process.execPath, path, ...args];
    await import(pathToFileURL(path).href);
    return;
  }
  if (command === 'audition') {
    const dir = args.find((arg) => !arg.startsWith('-'));
    if (!dir) fail('toneweft audition: missing <dir>');
    await requireVite('audition');
    const { main: startAudition } = await import(AUDITION);
    try {
      await startAudition([resolve(process.cwd(), dir), ...args.filter((arg) => arg.startsWith('-'))]);
    } catch (error) {
      console.error(`toneweft audition: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
    return;
  }
  console.error(`toneweft: unknown command: ${command}`);
  console.error(USAGE);
  process.exit(2);
}

await main(process.argv.slice(2));
