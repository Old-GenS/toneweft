// Finds plumbing that a game's or an app's song scripts copy instead of importing from `toneweft/compose`:
//   npx toneweft scripts tools/songs
// It lists, each with its file and line:
//   - a script's function under the name of a `toneweft/compose` tool (rename it, or import the tool),
//   - a function that is a copy of one (import it instead),
//   - the same helper in two or more scripts. If two songs share a musical choice on purpose, list it in the
//     folder's `alike.json`: [[["one.mjs:stabBar", "two.mjs:stabBar"], "why it stays"]].
// Copies are compared without comments, formatting and parameter names, so a renamed copy is still found. A
// one-line setting that only calls a tool is not a copy. It exits 1 when anything is listed.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAst } from 'vite';

const DIR = resolve(process.argv[2] ?? 'tools/songs');
const TOOLS = fileURLToPath(new URL('./score.mjs', import.meta.url));
// Helpers that look the same in several songs on purpose: musical choices, not plumbing.
const ALIKE = existsSync(join(DIR, 'alike.json')) ? JSON.parse(readFileSync(join(DIR, 'alike.json'), 'utf8')) : [];

// Top-level functions in a module: `function f() {}` and `const f = (...) => ...` / `function`.
function functionsOf(file) {
  const text = readFileSync(resolve(DIR, file), 'utf8');
  const program = parseAst(text);
  const lineOf = (offset) => text.slice(0, offset).split('\n').length;
  const found = [];
  const exported = new Set();
  const imported = new Set();
  for (const node of program.body) {
    if (node.type === 'ImportDeclaration' && ['toneweft/compose', './lib.mjs'].includes(node.source.value)) {
      for (const spec of node.specifiers) imported.add(spec.local.name);
    }
    const isExport = node.type === 'ExportNamedDeclaration';
    const decl = isExport ? node.declaration : node;
    if (!decl) continue;
    if (decl.type === 'FunctionDeclaration' && decl.id) {
      found.push({ name: decl.id.name, fn: decl });
      if (isExport) exported.add(decl.id.name);
    }
    if (decl.type === 'VariableDeclaration') {
      for (const d of decl.declarations) {
        if (d.id.type !== 'Identifier') continue;
        if (isExport) exported.add(d.id.name);
        if (d.init && (d.init.type === 'ArrowFunctionExpression' || d.init.type === 'FunctionExpression')) {
          found.push({ name: d.id.name, fn: d.init });
        }
      }
    }
  }
  const fns = found.map(({ name, fn }) => ({
    file,
    name,
    line: lineOf(fn.start),
    body: shape(fn),
    binding: isBinding(fn, imported),
  }));
  return { fns, exported };
}

// The function's syntax tree without positions, with parameters renamed p0, p1, ..., so comments,
// formatting and parameter names don't matter; `x => expr` and `x => { return expr; }` match.
function shape(fn) {
  let body = fn.body;
  if (body.type === 'BlockStatement' && body.body.length === 1 && body.body[0].type === 'ReturnStatement') {
    body = body.body[0].argument ?? body;
  }
  const renames = new Map();
  fn.params.forEach((p, i) => {
    const id = p.type === 'AssignmentPattern' ? p.left : p;
    if (id.type === 'Identifier') renames.set(id.name, `p${i}`);
  });
  const params = fn.params.map((p) => (p.type === 'AssignmentPattern' ? canonical(p.right, renames) : '_'));
  return JSON.stringify([params, canonical(body, renames)]);
}

function canonical(node, renames) {
  if (Array.isArray(node)) return node.map((n) => canonical(n, renames));
  if (!node || typeof node !== 'object') return node;
  if (node.type === 'Identifier' && renames.has(node.name)) return { type: 'Identifier', name: renames.get(node.name) };
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'start' || key === 'end' || key === 'range' || key === 'loc') continue;
    out[key] = canonical(value, renames);
  }
  return out;
}

// A one-line setting: the body is a single call to something imported from toneweft/compose.
function isBinding(fn, imported) {
  const body = fn.body;
  return body.type === 'CallExpression' && body.callee.type === 'Identifier' && imported.has(body.callee.name);
}

const lib = functionsOf(TOOLS);
const libExports = lib.exported;
const libByShape = new Map(lib.fns.map((f) => [f.body, f.name]));

const files = readdirSync(DIR).filter((f) => f.endsWith('.mjs')).sort();
const sameName = [];
const copies = [];
const byShape = new Map();
for (const file of files) {
  for (const f of functionsOf(file).fns) {
    if (libExports.has(f.name)) sameName.push(`${f.file}:${f.line}  ${f.name} has the name of a toneweft/compose tool; rename it, or import the tool`);
    else if (libByShape.has(f.body)) copies.push(`${f.file}:${f.line}  ${f.name} copies ${libByShape.get(f.body)}; import ${libByShape.get(f.body)} instead`);
    else if (!f.binding) {
      if (!byShape.has(f.body)) byShape.set(f.body, []);
      byShape.get(f.body).push(f);
    }
  }
}

const shared = [];
for (const group of byShape.values()) {
  if (new Set(group.map((f) => f.file)).size < 2) continue;
  const keys = group.map((f) => `${f.file}:${f.name}`);
  if (ALIKE.some(([members]) => keys.every((k) => members.includes(k)))) continue;
  shared.push(`${group.map((f) => `${f.file}:${f.line} ${f.name}`).join(', ')}`);
}

const section = (title, lines) => {
  if (!lines.length) return;
  console.log(`\n${title}`);
  for (const line of lines) console.log(`  ${line}`);
};
console.log(`Checked ${files.length} song scripts against toneweft/compose (${libExports.size} exports).`);
section('Same name as a toneweft/compose tool:', sameName);
section('Copies of a toneweft/compose tool:', copies);
section('The same helper in more than one script (plumbing belongs in toneweft/compose; list a shared musical choice in alike.json):', shared);
const total = sameName.length + copies.length + shared.length;
if (total) {
  console.log(`\n${total} to fix or explain.`);
  process.exit(1);
}
console.log('\nNo copies found.');
