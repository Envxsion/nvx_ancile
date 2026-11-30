import { defineConfig } from 'vitest/config';

// Plain Node tests: no browser, no database, no network (the harness's logic is given fakes).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.mjs'],
    testTimeout: 30_000,
  },
});
