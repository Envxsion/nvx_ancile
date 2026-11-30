/**
 * Title    |  The sweep's Playwright config
 * Ref      |  DC1 (every control does something)
 * ID       |  tests/sweep/playwright.config.ts
 * Purpose  |  One browser, one worker, against a throwaway stack named by SWEEP_BASE_URL. `pnpm test:sweep`.
 * How      |  Day and Night are both swept (SWEEP_SCHEMES, default "dark,light"). One worker: the sweep changes
 *          |  settings as it presses every switch, so it never runs beside anything else.
 */
import { defineConfig, devices } from '@playwright/test';
import { SWEEP_AUTH_STATE } from './global-setup';

const base = process.env.SWEEP_BASE_URL ?? 'http://localhost:7801';
const schemes = (process.env.SWEEP_SCHEMES ?? 'dark').split(',') as ('dark' | 'light')[];
const widths = (process.env.SWEEP_WIDTHS ?? '1440').split(',').map(Number);

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts$/,
  globalSetup: './global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 20 * 60_000,
  reporter: [['list']],
  use: {
    baseURL: base,
    storageState: SWEEP_AUTH_STATE,
    extraHTTPHeaders: { origin: new URL(base).origin },
    actionTimeout: 8_000,
    navigationTimeout: 30_000,
    video: 'off',
    trace: 'off',
  },
  // Both worlds, at a wide window and a narrow one (390 px, the width of a phone).
  projects: schemes.flatMap((colorScheme) =>
    widths.map((width) => ({
      name: `sweep-${colorScheme}-${width}`,
      use: {
        ...devices['Desktop Chrome'],
        colorScheme,
        viewport: { width, height: width < 600 ? 844 : 900 },
      },
    })),
  ),
});
