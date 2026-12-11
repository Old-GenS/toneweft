// Dev-only server for the measured-instrument comparison page: serves an analysed folder's analysis.json and
// takes next to the page. Started by `npm run measure -- compare <dir>`.
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const REPO = resolve(import.meta.dirname, '../..');
const PAGE = join(REPO, 'tools/measure/compare.html');

/** Starts the comparison page on an analysed folder (analysis.json and the takes); returns its URL. */
export async function startCompare(dir: string, { port = 0, host }: { port?: number; host?: boolean } = {}): Promise<{ url: string; close: () => Promise<void> }> {
  const folder = resolve(dir);
  const analysisFile = join(folder, 'analysis.json');
  if (!existsSync(analysisFile)) throw new Error(`no analysis.json in ${folder}: run npm run measure -- analyze first`);
  const server = await createServer({
    root: REPO,
    configFile: false,
    logLevel: 'error',
    server: { port, strictPort: port !== 0, host, fs: { allow: [REPO] } },
    plugins: [{
      name: 'toneweft-measure-compare',
      configureServer(dev) {
        dev.middlewares.use(async (req, res, next) => {
          const pathname = decodeURIComponent((req.url ?? '/').split('?')[0]);
          if (pathname === '/' && req.method === 'GET') {
            const html = await dev.transformIndexHtml('/', readFileSync(PAGE, 'utf8'));
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(html);
            return;
          }
          if (pathname === '/__measure/analysis') {
            res.setHeader('Content-Type', 'application/json');
            res.end(readFileSync(analysisFile));
            return;
          }
          const take = /^\/__measure\/take\/([a-z]+\.wav)$/.exec(pathname);
          if (take) {
            // Only the takes the analysis names, never another path.
            const names = (JSON.parse(readFileSync(analysisFile, 'utf8')) as { layers: { file: string }[] }).layers.map((layer) => layer.file);
            if (!names.includes(take[1])) {
              res.statusCode = 404;
              res.end();
              return;
            }
            res.setHeader('Content-Type', 'audio/wav');
            createReadStream(join(folder, take[1])).pipe(res);
            return;
          }
          next();
        });
      },
    }],
  });
  await server.listen();
  const address = server.httpServer?.address();
  const actual = typeof address === 'object' && address ? address.port : port;
  return { url: `http://localhost:${actual}/`, close: () => server.close() };
}
