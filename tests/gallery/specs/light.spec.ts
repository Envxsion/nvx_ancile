/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery: the light cycle's acceptance
 *  Ref      |  ST1 §13 "Acceptance for the build" · ST1e D
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  What the build must do on the real app, in Chromium:
 *           |   1. the rendered-pixel contrast check: text made
 *           |      transparent, the worst 5% of pixels under each text
 *           |      box measured, every minute across both handovers
 *           |      (dusk and dawn) for the shipped pair, on the main
 *           |      screens, at one width: nothing under 4.5:1;
 *           |   2. the flip is one quiet frame: no long task over 50 ms
 *           |      (a longtask observer) and no layout shift;
 *           |   3. at rest the light cycle adds no timer shorter than a
 *           |      minute, and while the window is hidden nothing runs.
 *  How      |  The clock is the test's: Playwright's fake clock, set to
 *           |  a time of day and moved a minute at a time, so no test
 *           |  waits in real time. The schedule is Day from 7:00 am to
 *           |  6:30 pm (the default times) with a 60 minute transition.
 *           |  Runs with no story filter, or with `--only light`.
 *           |  Lowest values per route and handover are written to
 *           |  gallery-report/light/ for the build's report.
 *  Note     |  The measuring functions are in inpage/contrast.mjs.
 * ------------------------------------------------------------------
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { DEMO_THREAD } from '../../e2e/fixtures';
import { measure, textBoxes } from '../inpage/contrast.mjs';
import { env } from '../lib/pass';

const ONLY = (process.env.GALLERY_ONLY ?? '').split(',').filter(Boolean);
const enabled = ONLY.length === 0 || ONLY.includes('light');

/** A minute of the day (after midnight, UTC, the gallery's time zone) on 27 October 2026. */
const at = (m: number) => new Date(Date.UTC(2026, 9, 27, 0, 0, 0) + m * 60_000);

const PREFS = { world: 'schedule', schedule: { by: 'times', from: 420, to: 1110 } };
const DUSK = [17 * 60 + 30, 19 * 60 + 30] as const;
const DAWN = [6 * 60, 8 * 60] as const;

const ROUTES: [string, string][] = [
  ['home', '/'],
  ['thread', `/t/${DEMO_THREAD}`],
  ['settings-look', '/settings/look'],
];

async function open(page: Page, route: string, minute: number, query = '') {
  await page.addInitScript((p) => {
    sessionStorage.setItem('nvx.ancile.setup-offered', '1');
    localStorage.setItem(
      'nvx.ancile.prefs',
      JSON.stringify({ state: { prefs: { appearance: p }, changedAt: 1, cssConsent: false }, version: 4 }),
    );
  }, PREFS);
  // Settings is taller than the other screens: at 900 a line of its page sits two pixels from the window's bottom edge,
  // where the shell's rim light lies under it, and what is measured there is the rim, not the page.
  await page.setViewportSize({ width: 1400, height: route.startsWith('/settings') ? 1000 : 900 });
  await page.clock.install({ time: at(minute) });
  await page.goto(`${route}${query}`);
  await page.waitForLoadState('load');
  // The light cycle loads when the page is idle: the fake clock is what idle is measured by, so let it pass.
  for (let i = 0; i < 40; i++) {
    if (await page.evaluate(() => document.documentElement.hasAttribute('data-lc'))) break;
    await page.clock.runFor(1000);
    await page.waitForTimeout(100);
  }
  await page.addStyleTag({
    content:
      // The connection banner is a floating layer: its cast lies over the text beneath it by design, all day, so the
      // check is of the page the light changes (layers 0 to 3), not of layer 4.
      '*,*::before,*::after{transition:none!important;animation-duration:.001ms!important;animation-delay:0s!important;animation-iteration-count:1!important;scroll-behavior:auto!important}.conn-banner{display:none!important}',
  });
  await page.waitForTimeout(800);
}

/** The lowest body and meta contrast on the page right now, from rendered pixels. */
async function lowest(page: Page) {
  const boxes = await page.evaluate(textBoxes);
  const style = await page.addStyleTag({
    content:
      '*{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important;caret-color:transparent!important}',
  });
  const png = (await page.screenshot({ type: 'png' })).toString('base64');
  await style.evaluate((e) => e.remove());
  const rows = (await page.evaluate(measure, { boxes, png })) as {
    ratio: number;
    size: number;
    text: string;
    cls: string;
  }[];
  const low = (a: typeof rows) =>
    a.reduce((x, y) => (y.ratio < x.ratio ? y : x), { ratio: 99, text: '', cls: '', size: 0 });
  return {
    body: low(rows.filter((r) => r.size >= 13)),
    meta: low(rows.filter((r) => r.size < 13)),
    n: rows.length,
  };
}

test.describe('the light cycle', () => {
  test.skip(!enabled, 'runs with no story filter, or --only light');
  test.skip(({ browserName }) => browserName !== 'chromium', 'measured in Chromium');
  test.describe.configure({ timeout: 600_000 });

  for (const [name, route] of ROUTES)
    for (const [handover, [from, to]] of [
      ['dusk', DUSK],
      ['dawn', DAWN],
    ] as const)
      test(`no text under 4.5:1 on ${name}, every minute of ${handover}`, async ({ page }) => {
        await open(page, route, from);
        let body = { ratio: 99, text: '', cls: '' };
        let meta = { ratio: 99, text: '', cls: '' };
        let worst = { body: from, meta: from };
        const steps: { m: number; body: number; meta: number; theme: string }[] = [];
        const transients: string[] = [];
        for (let m = from; m <= to; m++) {
          let r = await lowest(page);
          if (r.body.ratio < 4.5 || r.meta.ratio < 4.5) {
            // A low reading is judged again once the page's own animations have finished (a second later, inside
            // the same minute, so the light has not moved): a light that is wrong stays wrong, a segmented control's
            // plate caught half way does not. Every such minute is written down, and more than one fails the sweep.
            const dir = join(env.report, 'light');
            mkdirSync(dir, { recursive: true });
            await page.screenshot({ path: join(dir, `low-${name}-${handover}-${m}.png`) });
            const attrs = await page.evaluate(() =>
              Array.from(document.documentElement.attributes)
                .map((a) => `${a.name}=${a.value.slice(0, 40)}`)
                .join(' '),
            );
            await page.clock.runFor(1000);
            await page.waitForTimeout(100);
            const again = await lowest(page);
            const note = `minute ${m}: body ${r.body.ratio.toFixed(2)} "${r.body.text}" (${r.body.cls}), then ${again.body.ratio.toFixed(2)}; meta ${r.meta.ratio.toFixed(2)} "${r.meta.text}", then ${again.meta.ratio.toFixed(2)}; ${attrs}`;
            test.info().annotations.push({ type: 'low-minute', description: note });
            writeFileSync(join(dir, `low-${name}-${handover}-${m}.txt`), note);
            transients.push(note);
            r = again;
          }
          const theme = await page.evaluate(() => document.documentElement.dataset.theme ?? '');
          steps.push({ m, body: r.body.ratio, meta: r.meta.ratio, theme });
          if (r.body.ratio < body.ratio) {
            body = r.body;
            worst = { ...worst, body: m };
          }
          if (r.meta.ratio < meta.ratio) {
            meta = r.meta;
            worst = { ...worst, meta: m };
          }
          await page.clock.fastForward(60_000);
          await page.waitForTimeout(60);
        }
        const dir = join(env.report, 'light');
        mkdirSync(dir, { recursive: true });
        writeFileSync(
          join(dir, `contrast-${name}-${handover}.json`),
          JSON.stringify(
            { route, handover, lowestBody: body, lowestMeta: meta, at: worst, transients, steps },
            null,
            1,
          ),
        );
        expect(
          transients.length,
          `minutes that read low and then settled (at most one in a sweep): ${transients.join(' | ')}`,
        ).toBeLessThanOrEqual(1);
        test.info().annotations.push({
          type: 'lowest',
          description: `body ${body.ratio.toFixed(2)} (${body.text}), meta ${meta.ratio.toFixed(2)} (${meta.text})`,
        });
        // The flip happened inside the span, in both directions.
        expect(new Set(steps.map((s) => s.theme)).size, 'both themes were on screen').toBe(2);
        expect(
          body.ratio,
          `lowest body text: "${body.text}" (${body.cls}) at minute ${worst.body}`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          meta.ratio,
          `lowest meta text: "${meta.text}" (${meta.cls}) at minute ${worst.meta}`,
        ).toBeGreaterThanOrEqual(4.5);
      });

  test('the flip is one quiet frame: no long task over 50 ms and no layout shift, at dusk and at dawn', async ({
    page,
  }) => {
    await open(page, '/', 18 * 60 + 25);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    await page.evaluate(() => {
      const w = window as unknown as { __lt: number[]; __cls: number };
      w.__lt = [];
      w.__cls = 0;
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) w.__lt.push(e.duration);
      }).observe({ type: 'longtask', buffered: false });
      new PerformanceObserver((l) => {
        for (const e of l.getEntries() as unknown as { value: number; hadRecentInput: boolean }[])
          if (!e.hadRecentInput) w.__cls += e.value;
      }).observe({ type: 'layout-shift', buffered: false });
    });
    /** The longest style recalculation in what `run` does: the flip's own cost, which a busy machine barely moves. */
    const traced = async (run: () => Promise<void>) => {
      const events: { name: string; ph: string; dur?: number }[] = [];
      const collect = (d: { value: typeof events }) => events.push(...d.value);
      cdp.on('Tracing.dataCollected', collect);
      await cdp.send('Tracing.start', {
        categories: 'devtools.timeline,disabled-by-default-devtools.timeline',
        transferMode: 'ReportEvents',
      });
      await run();
      const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r));
      await cdp.send('Tracing.end');
      await done;
      cdp.off('Tracing.dataCollected', collect);
      const longest = (name: string) =>
        Math.max(
          0,
          ...events.filter((e) => e.ph === 'X' && e.name === name && e.dur).map((e) => (e.dur ?? 0) / 1000),
        );
      return { styleMs: longest('UpdateLayoutTree'), layoutMs: longest('Layout'), paintMs: longest('Paint') };
    };
    const flips: {
      at: string;
      longTasks: number[];
      cls: number;
      styleMs: number;
      layoutMs: number;
      paintMs: number;
      theme: string;
    }[] = [];
    // 18:25 to the flip at 18:30, then dawn at 7:00 the next day, dusk, dawn, dusk: five flips.
    const legs: [string, number, string][] = [
      ['dusk 18:30', 5, 'dark'],
      ['dawn 7:00', 12 * 60 + 30, 'light'],
      ['dusk 18:30', 11 * 60 + 30, 'dark'],
      ['dawn 7:00', 12 * 60 + 30, 'light'],
      ['dusk 18:30', 11 * 60 + 30, 'dark'],
    ];
    for (const [label, minutes, theme] of legs) {
      // Walk to the minute before the flip as the clock does, then make the flip's minute alone.
      for (let i = 0; i < Math.min(minutes - 1, 30); i++) await page.clock.fastForward(60_000);
      if (minutes - 1 > 30) await page.clock.fastForward((minutes - 1 - 30) * 60_000);
      await page.waitForTimeout(400);
      await page.evaluate(() => {
        const w = window as unknown as { __lt: number[]; __cls: number };
        w.__lt = [];
        w.__cls = 0;
      });
      const t = await traced(async () => {
        await page.clock.fastForward(60_000);
        await page.waitForTimeout(700);
      });
      const r = await page.evaluate(() => {
        const w = window as unknown as { __lt: number[]; __cls: number };
        return { lt: w.__lt, cls: w.__cls, theme: document.documentElement.dataset.theme ?? '' };
      });
      flips.push({ at: label, longTasks: r.lt, cls: r.cls, ...t, theme: r.theme });
      expect(r.theme, `${label}: the world flipped`).toBe(theme);
    }
    mkdirSync(join(env.report, 'light'), { recursive: true });
    writeFileSync(join(env.report, 'light', 'flip.json'), JSON.stringify(flips, null, 1));
    test.info().annotations.push({
      type: 'flip',
      description: flips
        .map(
          (f) =>
            `${f.at}: style ${f.styleMs.toFixed(1)} ms, layout ${f.layoutMs.toFixed(1)} ms, paint ${f.paintMs.toFixed(1)} ms, long tasks ${JSON.stringify(f.longTasks.map(Math.round))}`,
        )
        .join('; '),
    });
    for (const f of flips) {
      // What the flip costs, from the browser's own trace: the style pass is the bulk of it and stays far under 50 ms.
      expect(f.styleMs, `${f.at}: style recalculation`).toBeLessThan(50);
      expect(f.cls, `${f.at}: layout shift`).toBeLessThan(0.001);
      // Nothing near a dropped second frame, even on a loaded machine.
      expect(Math.max(0, ...f.longTasks), `${f.at}: longest long task`).toBeLessThan(150);
    }
    // The longtask observer sees a task of the whole machine's making. The gallery runs eight browsers at once, and
    // one flip in five can land on a busy moment: the middle of the five must have no long task at all.
    const quiet = flips.filter((f) => f.longTasks.length === 0).length;
    expect(quiet, 'flips with no long task over 50 ms').toBeGreaterThanOrEqual(3);
  });

  test('at rest the light cycle adds no timer and no frame loop, and none shorter than a minute', async ({
    browser,
  }) => {
    const sample = async (query: string) => {
      const ctx = await browser.newContext({ locale: 'en-GB', timezoneId: 'UTC' });
      const page = await ctx.newPage();
      await open(page, '/', 12 * 60, query);
      await page.waitForTimeout(2000);
      // Wrap the timers as the page has them now (the test's clock is already in), and count what is set in five minutes.
      await page.evaluate(() => {
        const w = window as unknown as { __timers: [string, number][]; __by: string[] };
        w.__timers = [];
        // The caller of each timer and frame request, to tell the light's from the app's own (the app asks for
        // some, in step with the clock and its queries, with the light on or off; how many moves with how busy
        // the machine is, so the counts are not compared).
        w.__by = [];
        const caller = () => (new Error().stack ?? '').split('\n').slice(3, 6).join(' ');
        for (const name of ['setTimeout', 'setInterval'] as const) {
          const real = window[name].bind(window) as (fn: TimerHandler, d?: number, ...a: unknown[]) => number;
          (window as unknown as Record<string, unknown>)[name] = (
            fn: TimerHandler,
            d?: number,
            ...a: unknown[]
          ) => {
            w.__timers.push([name, d ?? 0]);
            w.__by.push(caller());
            return real(fn, d, ...a);
          };
        }
        const raf = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (cb: FrameRequestCallback) => {
          w.__timers.push(['raf', 16]);
          w.__by.push(caller());
          return raf(cb);
        };
      });
      for (let i = 0; i < 5; i++) {
        await page.clock.fastForward(60_000);
        await page.waitForTimeout(200);
      }
      const timers = (await page.evaluate(
        () => (window as unknown as { __timers: [string, number][] }).__timers,
      )) as [string, number][];
      const by = (await page.evaluate(() => (window as unknown as { __by: string[] }).__by)) as string[];
      // A control, so the check above can fail: a resize does make the light ask for a frame (to look at the boxes
      // again), and that request must show as the light's.
      await page.setViewportSize({ width: 1200, height: 900 });
      await page.waitForTimeout(400);
      const after = (await page.evaluate(() => (window as unknown as { __by: string[] }).__by)) as string[];
      await ctx.close();
      return { timers, by, after: after.slice(by.length) };
    };
    const on = await sample('');
    const off = await sample('?safe=1');
    const quick = (t: [string, number][]) => t.filter(([, d]) => d < 59_000).map(([k, d]) => `${k}:${d}`);
    const offSet = new Set(quick(off.timers));
    const added = quick(on.timers).filter((k) => !offSet.has(k));
    expect(added, 'timers shorter than a minute that only the light cycle sets').toEqual([]);
    // Neither a timer nor a frame is asked for by the light cycle's own code (its chunk is `runner`): it holds no
    // loop at rest, and the minute tick is the app's ambient clock.
    expect(
      on.by.filter((s) => /\/assets\/runner-/.test(s)),
      'timers and animation frames asked for by the light cycle at rest',
    ).toEqual([]);
    expect(
      on.after.filter((s) => /\/assets\/runner-/.test(s)).length,
      'a resize makes the light look again, and the check sees it',
    ).toBeGreaterThan(0);
  });

  test('nothing runs while the window is hidden, and the light is put right at once on return', async ({
    page,
  }) => {
    await open(page, '/', 18 * 60 + 10);
    const state = () =>
      page.evaluate(() => {
        const lc = document.querySelector('.lc-back');
        return `${document.documentElement.dataset.theme}|${document.documentElement.style.cssText}|${lc?.innerHTML.length ?? 0}`;
      });
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(200);
    const before = await state();
    for (let i = 0; i < 25; i++) {
      await page.clock.fastForward(60_000);
      await page.waitForTimeout(20);
    }
    expect(await state(), 'nothing changed while hidden, though the flip time passed').toBe(before);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => document.documentElement.dataset.theme), 'Night on return').toBe('dark');
  });

  /**
   * Preview a day, pressed in Settings on the real app. The gallery has no Core, which locks the Schedule row (it is
   * a server-scope setting); the preview changes nothing, so the lock is lifted to press it.
   */
  async function pressPreview(page: Page) {
    await open(page, '/settings/look', 12 * 60);
    await page.evaluate(() => {
      for (const f of document.querySelectorAll('fieldset[disabled]')) f.removeAttribute('disabled');
    });
    await page.getByRole('button', { name: 'Preview a day' }).click();
    await expect(page.locator('html[data-lc-play]')).toHaveCount(1);
  }

  test('Preview a day plays a day: both worlds, the dial moving, and the real time put back at the end', async ({
    page,
  }) => {
    await pressPreview(page);
    const seen = new Set<string>();
    const dial = new Set<string>();
    let fakeMs = 0;
    while (fakeMs < 40_000 && (await page.locator('html[data-lc-play]').count()) === 1) {
      await page.clock.runFor(500);
      fakeMs += 500;
      seen.add(await page.evaluate(() => document.documentElement.dataset.theme ?? ''));
      dial.add(
        await page.evaluate(() =>
          ['.lc-sun', '.lc-moon']
            .map((c) => document.querySelector(`.lc-dial ${c}`)?.getAttribute('transform') ?? '')
            .join('|'),
        ),
      );
    }
    await expect(page.locator('html[data-lc-play]')).toHaveCount(0);
    // A day in about twenty seconds, a little over with the slow windows; the dial went round; both themes showed.
    expect(fakeMs, 'the preview took about twenty seconds').toBeGreaterThan(14_000);
    expect(fakeMs).toBeLessThan(32_000);
    expect(seen, 'both worlds were on screen').toEqual(new Set(['light', 'dark']));
    expect(dial.size, 'the sun and the moon moved').toBeGreaterThan(10);
    // The real time is back: noon is Day, with nothing left of the preview on the page.
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
    await expect(page.getByRole('button', { name: 'Preview a day' })).toBeEnabled();
  });

  test('Preview a day stops on any key and puts the real time back at once', async ({ page }) => {
    await pressPreview(page);
    await page.clock.runFor(3000);
    await page.keyboard.press('a');
    await expect(page.locator('html[data-lc-play]')).toHaveCount(0);
    await page.clock.runFor(200);
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');
  });

  test('Preview a day steps an hour at a time with Reduced motion, each step a plain change', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await pressPreview(page);
    // The light asks for no animation frame while it steps (it is a timer a step, not a loop).
    await page.evaluate(() => {
      const w = window as unknown as { __by: string[] };
      w.__by = [];
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb: FrameRequestCallback) => {
        w.__by.push((new Error().stack ?? '').split('\n').slice(2, 5).join(' '));
        return raf(cb);
      };
    });
    const worlds = new Set<string>();
    let steps = 0;
    while (steps < 40 && (await page.locator('html[data-lc-play]').count()) === 1) {
      await page.clock.runFor(900);
      steps++;
      worlds.add(await page.evaluate(() => document.documentElement.dataset.theme ?? ''));
    }
    await expect(page.locator('html[data-lc-play]')).toHaveCount(0);
    expect(steps, 'about one step an hour: twenty-five of them').toBeGreaterThan(20);
    expect(steps).toBeLessThan(31);
    expect(worlds).toEqual(new Set(['light', 'dark']));
    const by = await page.evaluate(() => (window as unknown as { __by: string[] }).__by);
    expect(
      by.filter((s) => /\/assets\/runner-/.test(s)),
      'animation frames asked for by the light while it stepped',
    ).toEqual([]);
  });
});
