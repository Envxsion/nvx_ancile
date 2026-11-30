/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery: nothing can be lost
 *  Ref      |  docs/ux.md (Nothing can be lost) · LI1
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  Measure, in a real browser and through the app as it
 *           |  mounts, what a report once showed: the
 *           |  sidebar's foot (Getting started, Archive, Settings) and
 *           |  the status bar out of sight on a touch PC, and a
 *           |  sidebar that did not come back. At 768, 1280 and 3440
 *           |  px in Night and Day, with a mouse and with a finger.
 *  How      |  The real app on its sample workspace (no Core). The
 *           |  interface zoom, the saved arrangement and the pointer
 *           |  are set before the page loads, as a person's would be.
 *           |  The rules are the gallery's own (inpage/rules.mjs); the
 *           |  faults kept are those of the shell's own furniture and
 *           |  the grips, not the sample home screen's.
 * ------------------------------------------------------------------
 */

import { expect, test } from '@playwright/test';
import { rules } from '../inpage/rules.mjs';
import type { Fault } from '../lib/types';

type World = 'dark' | 'light';
const SIZES = [
  { width: 768, height: 1024, touch: true },
  { width: 1280, height: 800, touch: false },
  { width: 3440, height: 1440, touch: false },
] as const;
const WORLDS: World[] = ['dark', 'light'];
/** What this change owns: the shell's furniture and the grips. */
const OURS = /\.edge|\.titlebar|\.statusbar|\.rail__foot|\.rail__resize|\.skip-link|\.art-|ap-btn__badge/;

async function open(
  page: import('@playwright/test').Page,
  o: { world: World; zoom?: number; ui?: Record<string, unknown>; statusBar?: boolean },
) {
  await page.addInitScript((o) => {
    try {
      sessionStorage.setItem('nvx.ancile.setup-offered', '1');
      localStorage.setItem('nvx.ancile.theme', o.world);
      localStorage.setItem(
        'nvx.ancile.prefs',
        JSON.stringify({
          state: {
            prefs: { appearance: { statusBar: o.statusBar !== false, zoom: o.zoom ?? 1 } },
            changedAt: 1,
            cssConsent: false,
          },
          version: 4,
        }),
      );
      if (o.ui) localStorage.setItem('nvx.ancile.ui', JSON.stringify({ state: o.ui, version: 0 }));
    } catch {
      /* a sandboxed frame has no storage */
    }
  }, o);
  await page.goto('/');
  await page.waitForLoadState('load');
  await page.addStyleTag({
    content:
      '*,*::before,*::after{transition:none!important;animation-duration:.001ms!important;animation-delay:0s!important;animation-iteration-count:1!important;scroll-behavior:auto!important}',
  });
  await expect(page.getByRole('main')).toBeVisible();
  await page
    .locator('.conn-banner')
    .waitFor({ timeout: 8000 })
    .catch(() => undefined);
}

const inView = (page: import('@playwright/test').Page, selector: string) =>
  page.evaluate((sel) => {
    const e = document.querySelector(sel);
    if (!e) return false;
    const b = e.getBoundingClientRect();
    const cs = getComputedStyle(e);
    return (
      b.width > 0 &&
      b.height > 0 &&
      cs.visibility !== 'hidden' &&
      cs.opacity !== '0' &&
      b.top >= -1 &&
      b.left >= -1 &&
      b.bottom <= innerHeight + 1 &&
      b.right <= innerWidth + 1
    );
  }, selector);

const faultsOf = async (page: import('@playwright/test').Page, touch: boolean): Promise<Fault[]> => {
  const res = (await page.evaluate(rules, {
    op: 'static',
    cell: 'screen',
    pointer: touch ? 'coarse' : 'fine',
  })) as {
    faults: Fault[];
  };
  return res.faults.filter((f) => OURS.test(`${f.label} ${f.target ?? ''}`));
};

test.describe('the sidebar foot and the status bar stay in the window at any interface zoom', () => {
  for (const zoom of [1, 1.25, 1.4])
    for (const size of SIZES) {
      test(`zoom ${zoom} at ${size.width}px ${size.touch ? 'with a finger' : 'with a mouse'}`, async ({
        browser,
      }) => {
        const ctx = await browser.newContext({
          viewport: { width: size.width, height: size.height },
          hasTouch: size.touch,
        });
        const page = await ctx.newPage();
        await open(page, { world: 'dark', zoom });
        // Under 820 px the sidebar is an overlay that starts closed: ask for it.
        if (size.width < 820) await page.keyboard.press('Control+b');
        await page.waitForTimeout(400);
        expect(await inView(page, '.statusbar'), 'the status bar is on screen').toBe(true);
        expect(await inView(page, '.rail__foot'), 'the sidebar foot is on screen').toBe(true);
        expect(
          await inView(page, '.rail__foot a[aria-label="Settings"]'),
          'the Settings button is on screen',
        ).toBe(true);
        await ctx.close();
      });
    }
});

test.describe('the shell’s own furniture passes the layout rules', () => {
  for (const world of WORLDS)
    for (const size of SIZES) {
      test(`at ${size.width}px, ${world}`, async ({ browser }) => {
        const ctx = await browser.newContext({
          viewport: { width: size.width, height: size.height },
          hasTouch: size.touch,
        });
        const page = await ctx.newPage();
        await open(page, { world });
        // The sidebar's resize handle stays inside the sidebar, the skip link is clipped away until it has focus, and the
        // counters on the sidebar's rows and its Getting started row are badge-sized text.
        const odd = await page.evaluate(() => {
          const out: string[] = [];
          const rail = document.querySelector('.rail')?.getBoundingClientRect();
          const handle = document.querySelector('.rail__resize')?.getBoundingClientRect();
          if (rail && handle && handle.right > rail.right + 0.5)
            out.push('the sidebar’s resize handle runs past the sidebar');
          const skip = document.querySelector('.skip-link');
          if (skip) {
            const r = skip.getBoundingClientRect();
            if (r.width > 2 || r.height > 2)
              out.push(
                `the skip link is drawn at ${Math.round(r.width)}x${Math.round(r.height)} while it has no focus`,
              );
          }
          for (const el of document.querySelectorAll(
            '.rail__unread > span, .rail__needs > span, .rail__draft, .checklist__count',
          )) {
            const px = Number.parseFloat(getComputedStyle(el).fontSize);
            if (px < 11) out.push(`${el.className || el.parentElement?.className} is ${px}px`);
          }
          return out;
        });
        expect(odd).toEqual([]);
        const ours = await faultsOf(page, size.touch);
        expect(ours.map((f) => `${f.rule}: ${f.label}`)).toEqual([]);
        await ctx.close();
      });
    }
});

test.describe('a hidden panel leaves a way back', () => {
  for (const world of WORLDS)
    for (const size of SIZES) {
      test(`sidebar and status bar hidden at ${size.width}px, ${world}`, async ({ browser }) => {
        const ctx = await browser.newContext({
          viewport: { width: size.width, height: size.height },
          hasTouch: size.touch,
        });
        const page = await ctx.newPage();
        // The sidebar hidden and the status bar off: the side panel is showing, so nothing is repaired on the way in.
        await open(page, {
          world,
          statusBar: false,
          ui: { railOpen: false, drawerOpen: true, focusMode: false },
        });
        expect(await inView(page, '.edge--rail'), 'the sidebar has a grip where it was').toBe(true);
        expect(await inView(page, '.edge--status'), 'the status bar has a grip where it was').toBe(true);
        expect(
          await inView(page, '.titlebar button[aria-label="Settings"]'),
          'Settings is in the title bar',
        ).toBe(true);
        const ours = await faultsOf(page, size.touch);
        expect(
          ours.map((f) => `${f.rule}: ${f.label}`),
          'the shell and its grips pass the layout rules',
        ).toEqual([]);
        await page.locator('.edge--rail').click();
        await expect(page.locator('.rail')).toBeVisible();
        await ctx.close();
      });
    }

  test('Reset layout is in the title bar’s More menu and puts everything back', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await open(page, {
      world: 'dark',
      statusBar: false,
      ui: { railOpen: false, drawerOpen: true, focusMode: false },
    });
    await page.getByRole('button', { name: 'More', exact: true }).first().click();
    await page.getByRole('menuitem', { name: 'Reset layout' }).click();
    await expect(page.locator('.rail')).toBeVisible();
    await expect(page.locator('.statusbar')).toBeVisible();
    await ctx.close();
  });

  test('a window that was narrowed and widened again has its sidebar back', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await ctx.newPage();
    await open(page, { world: 'dark' });
    await expect(page.locator('.rail')).toBeVisible();
    // Narrowed, and the app loads (or navigates) there: the overlay closes itself. That must not be the wide window's choice.
    await page.setViewportSize({ width: 700, height: 900 });
    await page.reload();
    await expect(page.getByRole('main')).toBeVisible();
    await page.waitForTimeout(400);
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.waitForTimeout(400);
    expect(await inView(page, '.rail__foot'), 'the sidebar came back with the wide window').toBe(true);
    await ctx.close();
  });
});
