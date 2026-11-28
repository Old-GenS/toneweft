import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The reference copies under .handoff/ are not part of the suite.
    include: ['tests/**/*.test.{ts,mjs}'],
  },
  build: {
    lib: {
      entry: 'src/index.ts',
      formats: ['es'],
      fileName: 'toneweft',
    },
    sourcemap: true,
  },
});
