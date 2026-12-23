// `toneweft copies <dir...>`: finds code in an app that was pasted from Toneweft and should be an
// import or a `toneweft` command instead, so a fix here reaches every app. It reports each run of
// RUN or more matching lines, ignoring spacing, comments, imports and `export`, and exits 1 if there
// are any. Code that does the same job in different words is not found: look for that in review.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const RUN = 6;
const SKIP = new Set(['node_modules', 'dist', '.git']);

function sources(path) {
  if (statSync(path).isFile()) return /\.(ts|tsx|mjs|js|jsx)$/.test(path) ? [path] : [];
  return readdirSync(path).filter((name) => !SKIP.has(name)).sort().flatMap((name) => sources(join(path, name)));
}

/** The lines worth comparing, with their numbers: no blank or bracket-only lines, comments or imports. */
function codeLines(file) {
  return readFileSync(file, 'utf8').split('\n').flatMap((line, i) => {
    const text = line.trim().replace(/\s+/g, ' ').replace(/^export /, '');
    return /\w/.test(text) && !/^(\/\/|\/?\*|import )/.test(text) ? [{ text, at: i + 1 }] : [];
  });
}

const key = (lines, i) => lines.slice(i, i + RUN).map((line) => line.text).join('\n');

/** Every run of copied lines in `dirs`: { file, from, to, source, line }. */
export function findCopies(dirs) {
  const known = new Map();
  for (const source of ['src', 'tools'].flatMap((dir) => sources(join(ROOT, dir)))) {
    const lines = codeLines(source);
    for (let i = 0; i + RUN <= lines.length; i += 1) {
      if (!known.has(key(lines, i))) known.set(key(lines, i), { source: relative(ROOT, source), line: lines[i].at });
    }
  }
  return dirs.flatMap((dir) => sources(resolve(dir))).flatMap((file) => {
    const lines = codeLines(file);
    const found = [];
    for (let i = 0; i + RUN <= lines.length; i += 1) {
      const match = known.get(key(lines, i));
      if (!match) continue;
      const to = lines[i + RUN - 1].at;
      const last = found[found.length - 1];
      if (last && lines[i].at <= last.to) last.to = to;
      else found.push({ file, from: lines[i].at, to, ...match });
    }
    return found;
  });
}

/** Prints the copies and returns the exit code. */
export function main(dirs) {
  const missing = dirs.find((dir) => !existsSync(dir));
  if (missing) {
    console.error(`toneweft copies: nothing at ${missing}`);
    return 2;
  }
  const copies = findCopies(dirs);
  for (const { file, from, to, source, line } of copies) {
    console.log(`${relative(process.cwd(), file)}:${from}-${to} is a copy of toneweft/${source}:${line}`);
  }
  console.log(copies.length ? `${copies.length} copies: import them from toneweft instead` : 'no code copied from toneweft');
  return copies.length ? 1 : 0;
}
