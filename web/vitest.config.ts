import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    // A whole app renders in each test.
    testTimeout: 20_000,
    // One worker shares the modules (the design system, its icons) between test files: loading them
    // again for each file took most of the time.
    pool: 'threads',
    isolate: false,
    setupFiles: ['./test/support/setup.ts'],
    // The platform packages: the design system imports its pictures (SVG files), which Vite
    // resolves and Node does not.
    server: { deps: { inline: [/@ismou-workspace\//] } },
  },
});
