/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery fixtures: two pages per worker
 *  Ref      |  SB17 (item 3) · LI1 · docs/testing.md (States gallery)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  Opening the gallery cost about 0.2 s a test, and a full
 *           |  run has more than two thousand tests. A worker opens it
 *           |  once and every test it runs shows its state on that
 *           |  page. A second page (the twin) lets a test measure two
 *           |  worlds, variants or anchors at once: most of a pass is
 *           |  the browser waiting (settling, animations, a Tab key),
 *           |  not working, so two pages in one worker cost one more
 *           |  tab, not one more worker.
 *  How      |  `test` is Playwright's test with `page` and `twin`
 *           |  replaced by the worker's pages (and `touchPage` and
 *           |  `touchTwin` by two made with touch, because a touch
 *           |  context cannot be switched on a page that exists). A
 *           |  test that fails or times out is given new pages after
 *           |  it, so a page left in the middle of something never
 *           |  reaches the next test. Every RELOAD_EVERY tests the
 *           |  pages are opened afresh, so a leak in one of the app's
 *           |  singletons cannot grow for ever. `show()` already
 *           |  resets the stores, the query cache, storage and the
 *           |  network mocks, and the scroll and the pointer are reset
 *           |  with it (lib/pass.ts), which is what made one page per
 *           |  test unnecessary.
 *  Note     |  Only the specs that open the gallery use this (tiles,
 *           |  variants, windows). The screens and the light cycle open
 *           |  the app itself and keep Playwright's own page.
 * ------------------------------------------------------------------
 */

import { type Browser, type BrowserContext, test as base, type Page } from '@playwright/test';

/** The pages are opened afresh after this many tests. */
const RELOAD_EVERY = 250;

class Pair {
  page!: Page;
  twin: Page | null = null;
  used = 0;
  private constructor(readonly context: BrowserContext) {}

  static async open(browser: Browser, use: Record<string, unknown>, touch: boolean): Promise<Pair> {
    // The project's own options (device, locale, time zone, colour scheme), as Playwright would give a test's page.
    const context = await browser.newContext({
      ...(use.userAgent ? { userAgent: use.userAgent as string } : {}),
      viewport: (use.viewport as { width: number; height: number } | null | undefined) ?? {
        width: 1280,
        height: 720,
      },
      deviceScaleFactor: (use.deviceScaleFactor as number | undefined) ?? 1,
      isMobile: Boolean(use.isMobile),
      hasTouch: touch || Boolean(use.hasTouch),
      locale: (use.locale as string | undefined) ?? 'en-GB',
      timezoneId: (use.timezoneId as string | undefined) ?? 'UTC',
      colorScheme: (use.colorScheme as 'dark' | 'light' | undefined) ?? 'dark',
      baseURL: use.baseURL as string | undefined,
    });
    const p = new Pair(context);
    p.page = await context.newPage();
    return p;
  }

  /** The pages of this test: replaced first if one crashed or has served enough. */
  async lend(): Promise<void> {
    if (this.page.isClosed() || this.twin?.isClosed() || this.used >= RELOAD_EVERY) await this.fresh();
    this.used++;
  }

  /** New pages, the old ones closed. */
  async fresh(): Promise<void> {
    await this.page.close().catch(() => undefined);
    await this.twin?.close().catch(() => undefined);
    this.page = await this.context.newPage();
    this.twin = null;
    this.used = 0;
  }

  async second(): Promise<Page> {
    this.twin ??= await this.context.newPage();
    return this.twin;
  }
}

type Workers = { pair: Pair; touchPair: Pair };
type Tests = { twin: Page; touchPage: Page; touchTwin: Page };

export const test = base.extend<Tests, Workers>({
  pair: [
    async ({ browser }, use, workerInfo) => {
      const pair = await Pair.open(browser, workerInfo.project.use as Record<string, unknown>, false);
      await use(pair);
      await pair.context.close().catch(() => undefined);
    },
    { scope: 'worker' },
  ],
  touchPair: [
    async ({ browser }, use, workerInfo) => {
      // Opened on first use: most workers never run a touch test.
      let made: Pair | null = null;
      const lazy = {
        async get() {
          made ??= await Pair.open(browser, workerInfo.project.use as Record<string, unknown>, true);
          return made;
        },
      };
      await use(lazy as unknown as Pair);
      await made?.context.close().catch(() => undefined);
    },
    { scope: 'worker' },
  ],
  page: async ({ pair }, use, testInfo) => {
    await pair.lend();
    await use(pair.page);
    // A test that did not pass may have left a call in flight or a hold on the pointer.
    if (testInfo.status !== testInfo.expectedStatus) await pair.fresh();
  },
  twin: async ({ pair, page }, use) => {
    void page; // the pair is lent by `page`; the twin is the same pair's second tab
    await use(await pair.second());
  },
  touchPage: async ({ touchPair }, use, testInfo) => {
    const pair = await (touchPair as unknown as { get: () => Promise<Pair> }).get();
    await pair.lend();
    await use(pair.page);
    if (testInfo.status !== testInfo.expectedStatus) await pair.fresh();
  },
  touchTwin: async ({ touchPair, touchPage }, use) => {
    void touchPage;
    const pair = await (touchPair as unknown as { get: () => Promise<Pair> }).get();
    await use(await pair.second());
  },
});

export { expect } from '@playwright/test';
