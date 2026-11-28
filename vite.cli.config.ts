import { builtinModules } from 'node:module';
import { defineConfig } from 'vite';

// Node CLI bundle: inlines src/ and the pure tools so an installed package needs no TypeScript.
export default defineConfig({
  build: {
    ssr: true,
    target: 'node22',
    outDir: 'dist',
    emptyOutDir: false,
    lib: {
      entry: 'tools/cli/index.ts',
      formats: ['es'],
      fileName: 'cli',
    },
    rollupOptions: {
      output: { entryFileNames: 'cli.js' },
      external: [
        ...builtinModules,
        ...builtinModules.map((name) => `node:${name}`),
        'vite',
      ],
    },
  },
});
