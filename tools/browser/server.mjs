// Shared Vite-server helper for the browser checks: starts the dev server on a free port so a
// browser check needs no server of its own, and closes it when the check ends.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';

/** Starts a Vite server rooted at the repo and returns its URL and a close function. */
export async function startServer() {
  const root = resolve(import.meta.dirname, '../..');
  const server = await createServer({
    root,
    configFile: false,
    logLevel: 'error',
    server: { port: 0, strictPort: false, fs: { allow: [root] } },
    plugins: [
      {
        // An installed package has no index.html at its root, so give the browser checks a blank
        // document to run their dynamic imports from. The repo keeps its own page.
        name: 'toneweft-check-index',
        configureServer(dev) {
          dev.middlewares.use((req, res, next) => {
            const pathname = (req.url ?? '/').split('?')[0];
            // A blank page without Vite's client script, which reloads the page when its socket
            // drops (a frozen page waking up): for checks that freeze the page.
            if (pathname === '/__blank' && req.method === 'GET') {
              res.statusCode = 200;
              res.setHeader('Content-Type', 'text/html; charset=utf-8');
              res.end('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
              return;
            }
            if (pathname !== '/' || req.method !== 'GET' || existsSync(resolve(root, 'index.html'))) {
              next();
              return;
            }
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
          });
        },
      },
    ],
  });
  await server.listen();
  const url = server.resolvedUrls.local[0];
  return {
    url: url.endsWith('/') ? url : `${url}/`,
    close: () => server.close(),
  };
}
