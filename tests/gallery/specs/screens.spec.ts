/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery: main screens
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  The real app's routes, on the sample workspace (no
 *           |  Core), at 400, 900, 1400 and 2560 px in Night and Day,
 *           |  through the same rules as the gallery. A screen runs
 *           |  the app's own code, so what the person sees is what is
 *           |  checked; the hard strings are the gallery's job.
 *  How      |  DEMO_ROUTES is imported from tests/e2e/fixtures.ts
 *           |  (read, not edited). One test per route; each window and
 *           |  world is a resize and a theme switch on the same page.
 *           |  The Tab walk runs once, at 1400 px in Night. A touch
 *           |  pass at 400, 900 and 1400 px checks the tap rule only.
 * ------------------------------------------------------------------
 */

import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { WINDOW_HEIGHT, WINDOWS, WORLDS } from '../../../apps/cockpit/testbed/gallery/dims';
import { DEMO_ROUTES } from '../../e2e/fixtures';
import { rules } from '../inpage/rules.mjs';
import { filterRoutes } from '../lib/manifest';
import { attachResults, env, settlePage, shoot, slug, walkFocus } from '../lib/pass';
import type { CellResult, Fault, OptOut } from '../lib/types';

const routes = filterRoutes([...DEMO_ROUTES]);
const TOUCH_WINDOWS = [400, 900, 1400];

async function open(page: import('@playwright/test').Page, route: string, world: 'dark' | 'light') {
  await page.addInitScript((w) => {
    sessionStorage.setItem('nvx.ancile.setup-offered', '1');
    localStorage.setItem('nvx.ancile.theme', w);
  }, world);
  await page.goto(route);
  await page.waitForLoadState('load');
  // Measure where things end up, not on the way: transitions and smooth scrolling jump to their end.
  await page.addStyleTag({
    content:
      '*,*::before,*::after{transition:none!important;animation-duration:.001ms!important;animation-delay:0s!important;animation-iteration-count:1!important;scroll-behavior:auto!important}',
  });
  await expect(page.getByRole('main')).toBeVisible();
  // With no Core behind it the app says so a moment after it opens (two failed calls, then the banner): measure
  // the settled screen, not the moment before, or the same run gives two answers.
  await page
    .locator('.conn-banner')
    .waitFor({ timeout: 8000 })
    .catch(() => undefined);
}

for (const route of routes)
  test(`screen ${route}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1400, height: WINDOW_HEIGHT });
    await open(page, route, 'dark');
    const results: CellResult[] = [];
    for (const width of WINDOWS)
      for (const w of WORLDS) {
        await page.setViewportSize({ width, height: WINDOW_HEIGHT });
        await page.evaluate((theme) => {
          document.documentElement.dataset.theme = theme;
          document.documentElement.dataset.themeChoice = theme;
        }, w.theme);
        await page.emulateMedia({ colorScheme: w.theme });
        await settlePage(page);
        const res = (await page.evaluate(rules, { op: 'static', cell: 'screen', pointer: 'fine' })) as {
          faults: Fault[];
          optOuts: OptOut[];
          stats: CellResult['stats'];
        };
        const r: CellResult = {
          id: 'screen',
          state: route,
          variant: 'base',
          data: 'screen',
          world: w.id,
          cell: 'screen',
          window: width,
          engine: info.project.name,
          faults: res.faults,
          optOuts: res.optOuts,
          harness: [],
          stats: res.stats,
        };
        const stem = join(
          env.report,
          'shots',
          'screen',
          slug(route === '/' ? 'home' : route),
          `${w.id}-w${width}`,
        );
        if (res.faults.length) {
          await page.evaluate(rules, { op: 'mark', faults: res.faults });
          r.failShot = await shoot(page, page.locator('body'), true, `${stem}.fail.png`);
          await page.evaluate(rules, { op: 'unmark' });
        }
        if (env.shots) r.shot = await shoot(page, page.locator('body'), true, `${stem}.png`);
        results.push(r);
      }
    // The Tab walk, once: 1400 px, Night.
    await page.setViewportSize({ width: 1400, height: WINDOW_HEIGHT });
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark';
    });
    const walked = await walkFocus(page, 'screen', false, 'body', false);
    const first = results.find((r) => r.window === 1400 && r.world === 'night');
    if (first) {
      first.faults.push(...walked.faults);
      first.stats.tabStops = walked.stops;
    }
    await attachResults(info, results);
  });

test.describe('touch pointer', () => {
  test.use({ hasTouch: true });
  for (const route of routes)
    test(`screen ${route} / touch`, async ({ page }, info) => {
      await page.setViewportSize({ width: 1400, height: WINDOW_HEIGHT });
      await open(page, route, 'dark');
      const results: CellResult[] = [];
      for (const width of TOUCH_WINDOWS) {
        await page.setViewportSize({ width, height: WINDOW_HEIGHT });
        await settlePage(page);
        const res = (await page.evaluate(rules, {
          op: 'static',
          cell: 'screen',
          pointer: 'coarse',
          rules: ['tap'],
        })) as {
          faults: Fault[];
          optOuts: OptOut[];
          stats: CellResult['stats'];
        };
        results.push({
          id: 'screen',
          state: route,
          variant: 'touch',
          data: 'screen',
          world: 'night',
          cell: 'screen',
          window: width,
          engine: info.project.name,
          faults: res.faults,
          optOuts: res.optOuts,
          harness: [],
          stats: res.stats,
        });
      }
      await attachResults(info, results);
    });
});
