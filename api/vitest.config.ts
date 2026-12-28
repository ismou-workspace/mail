import { defineConfig } from 'vitest/config';

// Each test starts a whole server: more than the default 5 s on a busy machine.
export default defineConfig({ test: { testTimeout: 30_000 } });
