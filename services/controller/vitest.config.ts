import { defineConfig } from 'vitest/config';

export default defineConfig({
  // CI allows three times as long: the hosted Windows and macOS runners are slow.
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: process.env.CI ? 30_000 : 10_000,
  },
});
