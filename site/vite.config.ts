import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// The listening page. Cloudflare Pages builds it with `npm run build:site` and serves dist-site/.
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  server: { fs: { allow: [resolve(import.meta.dirname, '..')] } },
  assetsInclude: ['**/*.sfx'],
  build: {
    outDir: resolve(import.meta.dirname, '../dist-site'), emptyOutDir: true, chunkSizeWarningLimit: 800,
    rollupOptions: { input: [resolve(import.meta.dirname, 'index.html'), resolve(import.meta.dirname, 'ember/index.html')] },
  },
});
