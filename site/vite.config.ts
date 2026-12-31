import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// The listening page. Cloudflare Pages builds it with `npm run build:site` and serves dist-site/.
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  server: { fs: { allow: [resolve(import.meta.dirname, '..')] } },
  build: { outDir: resolve(import.meta.dirname, '../dist-site'), emptyOutDir: true, chunkSizeWarningLimit: 800 },
});
