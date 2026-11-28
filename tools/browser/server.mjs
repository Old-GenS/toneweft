// Shared Vite-server helper for the browser checks: starts the dev server on a free port so a
// browser check needs no server of its own, and closes it when the check ends.
import { resolve } from 'node:path';
import { createServer } from 'vite';

/** Starts a Vite server rooted at the repo and returns its URL and a close function. */
export async function startServer() {
  const server = await createServer({
    root: resolve(import.meta.dirname, '../..'),
    logLevel: 'error',
    server: { port: 0, strictPort: false },
  });
  await server.listen();
  const url = server.resolvedUrls.local[0];
  return {
    url: url.endsWith('/') ? url : `${url}/`,
    close: () => server.close(),
  };
}
