// Dev-only audition server: lists the .song files in a folder, saves audition notes there, and
// runs the balance tool on demand. It is not part of the library build.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { mergeNote, parseNotes } from './notes.mjs';

const REPO = resolve(import.meta.dirname, '../..');
const INDEX = join(REPO, 'tools/audition/index.html');
const BALANCE = join(REPO, 'tools/browser/balance.mjs');
const STYLES = ['synthwave', 'chiptune', 'orchestral', 'techno', 'lofi', 'cinematic', 'altrock', 'ambient', 'studio'];

function json(res, status, value) {
  const body = JSON.stringify(value);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error('request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolveBody(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

/** Every `*.song` directly in `dir`, sorted, with its text. */
function readSongs(dir) {
  return readdirSync(dir)
    .filter((file) => file.endsWith('.song'))
    .sort()
    .map((file) => ({ file, text: readFileSync(join(dir, file), 'utf8') }));
}

/** Every `*.sfx` directly in `dir`, sorted, with its text. */
function readSfx(dir) {
  return readdirSync(dir)
    .filter((file) => file.endsWith('.sfx'))
    .sort()
    .map((file) => ({ file, text: readFileSync(join(dir, file), 'utf8') }));
}

/**
 * The Vite plugin that serves the page over HTTPS with a self-signed certificate, which it makes on
 * this machine and keeps in Vite's cache folder. An optional peer dependency, loaded only when asked for.
 */
async function httpsPlugin() {
  try {
    const { default: basicSsl } = await import('@vitejs/plugin-basic-ssl');
    return basicSsl();
  } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    throw new Error('--https needs @vitejs/plugin-basic-ssl: npm install -D @vitejs/plugin-basic-ssl', { cause: error });
  }
}

/**
 * Starts the audition page on `dir` and returns its URL and a close function.
 * @param {string} dir folder holding the `.song` files
 * @param {{ port?: number, host?: boolean | string, https?: boolean }} [options] `host: true` listens on every
 *   network interface so other devices on the LAN can open the page. `https: true` serves it with a
 *   self-signed certificate, so those devices get a secure page and with it AudioWorklet.
 */
export async function startAudition(dir, { port = 0, host, https = false } = {}) {
  const folder = resolve(dir);
  if (!existsSync(folder)) throw new Error(`no song folder at ${folder}`);
  let balanceRunning = false;

  const server = await createServer({
    root: REPO,
    configFile: false,
    logLevel: 'error',
    server: { port, strictPort: port !== 0, host, fs: { allow: [REPO, folder] } },
    plugins: [
      ...(https ? [await httpsPlugin()] : []),
      {
        name: 'toneweft-audition',
        configureServer(dev) {
          dev.middlewares.use(async (req, res, next) => {
            const pathname = (req.url ?? '/').split('?')[0];
            try {
              if (pathname === '/' && req.method === 'GET') {
                const html = await dev.transformIndexHtml('/', readFileSync(INDEX, 'utf8'));
                res.statusCode = 200;
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                res.end(html);
                return;
              }
              if (pathname === '/__audition/songs' && req.method === 'GET') {
                json(res, 200, readSongs(folder));
                return;
              }
              if (pathname === '/__audition/sfx' && req.method === 'GET') {
                json(res, 200, readSfx(folder));
                return;
              }
              if (pathname === '/__audition/notes' && req.method === 'GET') {
                const file = join(folder, 'notes.md');
                const markdown = existsSync(file) ? readFileSync(file, 'utf8') : '';
                json(res, 200, { notes: Object.fromEntries(parseNotes(markdown)) });
                return;
              }
              if (pathname === '/__audition/notes' && req.method === 'POST') {
                const { file, text } = await readBody(req);
                const songs = new Set(readSongs(folder).map((song) => song.file));
                if (typeof file !== 'string' || !songs.has(file)) {
                  json(res, 400, { error: `not a song in ${folder}: ${file}` });
                  return;
                }
                const notesFile = join(folder, 'notes.md');
                const markdown = existsSync(notesFile) ? readFileSync(notesFile, 'utf8') : '';
                writeFileSync(notesFile, mergeNote(markdown, file, typeof text === 'string' ? text : ''));
                json(res, 200, { ok: true });
                return;
              }
              if (pathname === '/__audition/balance' && req.method === 'POST') {
                const { file, style } = await readBody(req);
                const songs = new Set(readSongs(folder).map((song) => song.file));
                if (typeof file !== 'string' || !songs.has(file)) {
                  json(res, 400, { error: `not a song in ${folder}: ${file}` });
                  return;
                }
                if (balanceRunning) {
                  json(res, 409, { error: 'a balance run is already in progress' });
                  return;
                }
                balanceRunning = true;
                const args = [BALANCE, join(folder, file)];
                if (typeof style === 'string' && STYLES.includes(style)) args.push(style);
                const output = await new Promise((resolveRun) => {
                  const child = spawn(process.execPath, args, { cwd: REPO });
                  let text = '';
                  child.stdout.on('data', (chunk) => { text += chunk; });
                  child.stderr.on('data', (chunk) => { text += chunk; });
                  child.on('close', (code) => resolveRun({ code: code ?? 1, output: text }));
                  child.on('error', (error) => resolveRun({ code: 1, output: `${text}${error}` }));
                });
                balanceRunning = false;
                json(res, 200, output);
                return;
              }
            } catch (error) {
              json(res, 500, { error: error instanceof Error ? error.message : String(error) });
              return;
            }
            next();
          });
          dev.watcher.add(folder);
          dev.watcher.on('all', (event, path) => {
            if (event !== 'add' && event !== 'change' && event !== 'unlink') return;
            const file = basename(path);
            if (dirname(resolve(path)) !== folder || !/\.(song|sfx)$/i.test(file)) return;
            dev.ws.send({
              type: 'custom',
              event: 'audition:changed',
              data: { file: basename(path) },
            });
          });
        },
      },
    ],
  });
  try {
    await server.listen();
  } catch (error) {
    await server.close();
    throw error;
  }
  const address = server.httpServer?.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  const url = `${https ? 'https' : 'http'}://localhost:${actualPort}/`;
  return {
    url,
    networkUrls: server.resolvedUrls?.network ?? [],
    close: () => server.close(),
  };
}

/**
 * Starts the audition page from a command-line argv, as `npm run audition` and
 * `toneweft audition` do. `--host` exposes the page on the LAN, like `vite --host`;
 * `--https` serves it over HTTPS, which other devices need for AudioWorklet.
 * @param {string[]} argv arguments after the script or command name
 */
export async function main(argv) {
  const args = argv ?? [];
  const host = args.includes('--host') ? true : undefined;
  const https = args.includes('--https');
  const dir = resolve(args.find((arg) => !arg.startsWith('--')) ?? 'examples');
  const start = async () => {
    try {
      return await startAudition(dir, { port: 5180, host, https });
    } catch (error) {
      if (error?.code !== 'EADDRINUSE') throw error;
      return startAudition(dir, { port: 0, host, https });
    }
  };
  const running = await start();
  console.log(`Audition: ${running.url}`);
  for (const url of running.networkUrls) console.log(`Network: ${url}`);
  console.log(`Folder: ${dir}`);
  if (https) {
    console.log('The certificate is self-signed: accept the browser warning once on each device.');
  } else if (running.networkUrls.length > 0) {
    console.log('Other devices get no AudioWorklet over http, so measured instruments cost far more CPU there; add --https.');
  }
  const stop = async () => {
    await running.close();
    process.exit(0);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main(process.argv.slice(2));
}
