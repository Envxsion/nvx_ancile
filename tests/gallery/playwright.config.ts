/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery Playwright config
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  Run the states gallery and the layout check in
 *           |  Chromium and WebKit, on fixtures only: no Core, its own
 *           |  port (:7911, or ANCILE_GALLERY_PORT), never 7700, 7701,
 *           |  7800, 7801 or 7901.
 *           |  This is not tests/e2e: that config and its global setup
 *           |  are left alone.
 *  How      |  `node tests/gallery/run.mjs` (pnpm test:gallery) builds
 *           |  the gallery, serves it, writes the manifest the specs
 *           |  read and then runs this config. Run by hand it needs
 *           |  the server and manifest already there.
 *           |  Options come from the runner as GALLERY_* variables:
 *           |  URL, ONLY, SEED, NO_SHOTS, NO_VARIANTS, WORKERS,
 *           |  REPORT_DIR, UPDATE_BASELINE.
 *  Note     |  No retries: a measurement that changes between runs is
 *           |  a fault to fix, not to repeat. The clock and the random
 *           |  numbers are fixed in the page (clock.ts).
 * ------------------------------------------------------------------
 */

import { defineConfig, devices } from '@playwright/test';
import { GALLERY_PORT } from '../../apps/cockpit/testbed/gallery/dims';

const url = process.env.GALLERY_URL ?? `http://127.0.0.1:${GALLERY_PORT}`;

export default defineConfig({
  testDir: './specs',
  testMatch: /.*\.spec\.ts$/,
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: Number(process.env.GALLERY_WORKERS) || (process.env.CI ? 2 : 8),
  timeout: 120_000,
  outputDir: '../../gallery-report/playwright',
  reporter: [['./reporter.ts']],
  use: {
    baseURL: url,
    locale: 'en-GB',
    timezoneId: 'UTC',
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // The macOS app draws with Safari's engine and Linux with WebKitGTK; Playwright's WebKit is the nearest stand-in.
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
