// The loop of writing a song with a script: runs the script, then `toneweft check` on the song it writes. --watch does
// both again whenever the script is saved.
//   npx toneweft compose tools/songs/title.mjs public/music [--watch]
import { spawnSync } from 'node:child_process';
import { existsSync, watch } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const [script, dir] = args.filter((arg) => !arg.startsWith('-')).map((path) => resolve(path));
if (!script || !dir) {
  console.error('usage: toneweft compose <script.mjs> <song folder> [--watch]');
  process.exit(2);
}
const song = join(dir, basename(script).replace(/\.m?js$/, '.song'));
const run = (...command) => spawnSync(process.execPath, command, { stdio: 'inherit' }).status === 0;

function once() {
  if (!run(script, dir)) return false;
  if (!existsSync(song)) {
    console.error(`toneweft compose: the script did not write ${song}. Give the song the script's name.`);
    return false;
  }
  return run(fileURLToPath(new URL('../../bin/toneweft.mjs', import.meta.url)), 'check', song);
}

const ok = once();
if (!args.includes('--watch')) process.exit(ok ? 0 : 1);
const say = () => console.log(`\nwatching ${basename(script)} (Ctrl+C to stop)`);
say();
let timer;
watch(script, () => {
  clearTimeout(timer);
  timer = setTimeout(() => { once(); say(); }, 300);
});
