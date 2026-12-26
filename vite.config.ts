import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The reference copies under .handoff/ are not part of the suite.
    include: ['tests/**/*.test.{ts,mjs}'],
  },
  build: {
    lib: {
      // Two entries: a game's download must not include the synth, which toneweft/game loads on demand.
      entry: { toneweft: 'src/index.ts', game: 'src/game/index.ts' },
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
    },
    sourcemap: true,
  },
});
