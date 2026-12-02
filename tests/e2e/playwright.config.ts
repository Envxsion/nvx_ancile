/**
 * End-to-end tests (ROADMAP.md, every phase).
 *
 * By default this starts its own Cockpit dev server on :7901 with no Core
 * behind it (demo fixtures). Never :7701: that is your everyday stack, and a
 * reused server there once ran these specs against your own workspace.
 * Specs that need the backend run with E2E_BACKEND=1 against the test
 * profile, `pnpm start:e2e`, on :7801 (its own ports, database and data).
 *
 * Self-healing paths are tested with Core's fake provider (deterministic
 * streams, scripted tool calls, injectable failures), never real networks.
 */
import { defineConfig, devices } from '@playwright/test';
import { E2E_AUTH_STATE } from './global-setup';

// Backend specs run against the test profile (`pnpm start:e2e`, Cockpit on
// :7801) so your everyday stack on :7701 can keep running beside it.
/**
 * Ports this suite never serves on and never points a browser at: the everyday stack (7700, 7701), the test
 * profile's Core and Cockpit when the run has no backend (7800, 7801), the states gallery (7911, 7912) and
 * Postgres (5433, 5434). A suite that reached one of them would run against your own workspace.
 */
const NEVER_SERVE_ON = new Set([7700, 7701, 7800, 7801, 7911, 7912, 5433, 5434]);
/**
 * The fixtures-only Cockpit: its own port (E2E_FIXTURES_PORT names another, for a second run beside the
 * first), and a Core address where nothing listens.
 */
export const FIXTURES_PORT = process.env.E2E_FIXTURES_PORT ?? '7901';
if (NEVER_SERVE_ON.has(Number(FIXTURES_PORT)) || !/^\d{4,5}$/.test(FIXTURES_PORT))
  throw new Error(
    `E2E_FIXTURES_PORT=${FIXTURES_PORT} is a port this suite never serves on. Leave it unset (7901).`,
  );
export const NO_CORE_URL = 'http://127.0.0.1:9';
const baseURL =
  process.env.E2E_BASE_URL ??
  (process.env.E2E_BACKEND ? 'http://localhost:7801' : `http://localhost:${FIXTURES_PORT}`);
if (!process.env.E2E_BACKEND && process.env.E2E_BASE_URL) {
  // Fixtures-only against a server you started yourself: never the everyday stack or the gallery.
  const port = Number(new URL(process.env.E2E_BASE_URL).port);
  if (NEVER_SERVE_ON.has(port))
    throw new Error(`E2E_BASE_URL points at :${port}, which is not a server this suite may drive.`);
}
/** The Controller restart journey has its own project (see 'restart' below). */
const RESTART = /restart\.spec\.ts$/;
const external = Boolean(process.env.E2E_BASE_URL || process.env.E2E_BACKEND);
/** A pattern nothing matches: a project that has no specs unless asked (see the WebKit projects). */
const NO_SPECS = /(?!)/;

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts$/,
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // The dev-server stack is unbundled: too many browsers at once time it out (seen on a 32-core machine).
  workers: process.env.CI ? 2 : 4,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL,
    // Against a real Core, every browser starts paired with it (Core answers only its owner, docs/api.md)
    // and with the offline test model as its default: Core keeps none, and the Cockpit's own fallback is
    // the first real model that can answer. Both are in the state file the global setup writes.
    ...(process.env.E2E_BACKEND && {
      storageState: E2E_AUTH_STATE,
      // A browser says which site a change comes from; the specs' own API calls (page.request, request) do
      // not, so they say it here. Core refuses a change made with the session cookie and no Origin.
      extraHTTPHeaders: { origin: new URL(baseURL).origin },
    }),
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    // The crawl presses every switch, so it changes shared settings while it
    // runs: it never runs beside the journeys (run it on its own, as CI does).
    {
      name: 'chromium-dark',
      use: { ...devices['Desktop Chrome'], colorScheme: 'dark' },
      testIgnore: process.env.E2E_CRAWL ? RESTART : /(crawl|restart)\.spec\.ts$/,
    },
    {
      name: 'chromium-light',
      use: { ...devices['Desktop Chrome'], colorScheme: 'light' },
      testIgnore: RESTART,
    },
    {
      name: 'tablet',
      use: { ...devices['iPad Pro 11'], colorScheme: 'dark' },
      testIgnore: /(crawl|restart)\.spec\.ts$/,
    },
    // Phone width in Chromium: the crawl and the phone journeys.
    {
      name: 'phone',
      use: { ...devices['Pixel 7'], colorScheme: 'dark' },
      // The crawl presses switches that live on the server (automations, memory), so beside the
      // journeys it would flip them under a running test: with E2E_CRAWL=1 it runs on its own.
      testMatch: process.env.E2E_CRAWL ? /(crawl|phone)\.spec\.ts$/ : /phone\.spec\.ts$/,
    },
    // WebKit is the engine of the macOS app (Safari's) and, as WebKitGTK, of the Linux app, so the
    // crawl also runs in it: blur, depth, fonts and motion draw differently there (PT1). Only the
    // crawl runs here, and like the Chromium crawl only with E2E_CRAWL=1 on its own, because it
    // presses the same shared switches. `webkit-light` renders, screenshots and checks axe only
    // (the crawl's rule for any project named "light").
    {
      name: 'webkit-dark',
      use: { ...devices['Desktop Safari'], colorScheme: 'dark' },
      testMatch: process.env.E2E_CRAWL ? /crawl\.spec\.ts$/ : NO_SPECS,
    },
    {
      name: 'webkit-light',
      use: { ...devices['Desktop Safari'], colorScheme: 'light' },
      testMatch: process.env.E2E_CRAWL ? /crawl\.spec\.ts$/ : NO_SPECS,
    },
    {
      name: 'reduced-motion',
      use: { ...devices['Desktop Chrome'], reducedMotion: 'reduce' },
      testMatch: /shell\.spec\.ts$/,
    },
    // Restarting the Controller drops the sample nodes' state and sends "restarting" notices to every open
    // browser, so it runs by itself, after all the others have finished (not beside compute or onboarding).
    {
      name: 'restart',
      use: { ...devices['Desktop Chrome'], colorScheme: 'dark' },
      testMatch: /restart\.spec\.ts$/,
      dependencies: ['chromium-dark', 'chromium-light', 'tablet', 'phone', 'reduced-motion'],
    },
  ],
  webServer: external
    ? undefined
    : {
        command: 'pnpm --filter @nvx/ancile-cockpit run dev',
        url: baseURL,
        cwd: '../..',
        env: { COCKPIT_PORT: FIXTURES_PORT, ANCILE_CORE_URL: NO_CORE_URL },
        // Never attach to a server that is already there: it could be anyone's app. A busy port stops the run
        // instead (E2E_REUSE_SERVER=1 opts in for a server you started yourself on the fixtures port).
        reuseExistingServer: process.env.E2E_REUSE_SERVER === '1',
        timeout: 120_000,
      },
});

export const BACKEND = Boolean(process.env.E2E_BACKEND);
