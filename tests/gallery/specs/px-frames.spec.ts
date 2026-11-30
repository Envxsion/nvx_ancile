/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery: frame cost of PX1's details
 *  Ref      |  PX1 · DX4 (frame budgets) · apps/cockpit/src/workspace/frameBudgets.ts
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  Each detail that moves (the tile's back, resize, fold,
 *           |  the needle, the lamps, the start) is played in the real
 *           |  gallery page and its frames are counted: the share that
 *           |  are slow, as the frame governor counts one (over 1.5
 *           |  frames of this display and over 20 ms), and the worst.
 *  How      |  A requestAnimationFrame sampler runs while the detail
 *           |  is set off with real input (a click, a drag, a key) or,
 *           |  for a CSS transition, by changing the value. The
 *           |  measure is held to the detail's intent budget (the same
 *           |  numbers as motion/intents.ts) plus a margin for a busy
 *           |  machine; the measured figures are attached to the test.
 *  Note     |  Chromium only (WebKit's timers differ and this is a
 *           |  budget, not a cross-engine claim). One cell, Day.
 * ------------------------------------------------------------------
 */

import { appendFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { PX_DETAILS, type PxDetail } from '../../../apps/cockpit/src/workspace/frameBudgets';
import { INTENTS } from '../../../packages/aperture/src/motion/intents';
import { test } from '../lib/fixtures';
import { cellKey, prepare, show } from '../lib/pass';

/** What a busy machine adds to the intent's own slow-frame share before the test calls it a regression. */
const MARGIN_PCT = 10;
const CELL = { kind: 'tile', w: 900 } as const;

interface Sample {
  frames: number;
  slowPct: number;
  worstMs: number;
}

/** Count frames for `ms` while `act` runs. A frame is slow past 25 ms (1.5 frames at 60 Hz, and over 20 ms). */
async function frames(page: Page, ms: number, act: () => Promise<void>): Promise<Sample> {
  await page.evaluate(() => {
    const w = window as unknown as { __px?: { t: number[]; stop: boolean } };
    const run = { t: [] as number[], stop: false };
    w.__px = run;
    let last = performance.now();
    const f = (now: number) => {
      run.t.push(now - last);
      last = now;
      if (!run.stop) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
  await act();
  await page.waitForTimeout(ms);
  const t = await page.evaluate(() => {
    const w = window as unknown as { __px: { t: number[]; stop: boolean } };
    w.__px.stop = true;
    return w.__px.t;
  });
  // The first frame measures the gap before the sampler began; drop it.
  const ts = t.slice(1);
  const slow = ts.filter((d) => d > 25).length;
  return {
    frames: ts.length,
    slowPct: ts.length ? Math.round((slow / ts.length) * 1000) / 10 : 0,
    worstMs: Math.round(Math.max(0, ...ts) * 10) / 10,
  };
}

async function open(page: Page, detail: PxDetail): Promise<void> {
  const d = PX_DETAILS[detail];
  await prepare([page], { width: 1400, height: 900 });
  await show(page, { id: d.story, state: d.state, data: 'normal', world: 'day', cells: [CELL] });
}

const cell = (page: Page) => page.locator(`[data-cell="${cellKey(CELL)}"]`);

const acts: Record<PxDetail, (page: Page) => Promise<void>> = {
  back: async (page) => {
    await cell(page).locator('.ws-corner').first().click();
  },
  resize: async (page) => {
    const g = cell(page).locator('.ws-gutter').first();
    const b = (await g.boundingBox()) as { x: number; y: number; width: number; height: number };
    const x = b.x + b.width / 2;
    const y = b.y + b.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 120, y, { steps: 24 });
    await page.mouse.move(x + 60, y, { steps: 24 });
    await page.mouse.up();
  },
  fold: async (page) => {
    const pane = cell(page).locator('.ws-surface[data-surface="panel:sources"]').first();
    await pane.focus();
    await page.keyboard.press('Control+Alt+m');
  },
  needle: async (page) => {
    await cell(page)
      .locator('.u-needle__hand')
      .first()
      .evaluate((el) => {
        (el as unknown as SVGElement).style.transform = 'rotate(-80deg)';
      });
  },
  lamps: async (page) => {
    await cell(page)
      .locator('.px-lamp')
      .evaluateAll((els) => {
        for (const el of els as HTMLElement[]) {
          el.style.animation = 'none';
          void el.offsetWidth;
          el.style.animation = '';
        }
      });
  },
  start: async (page) => {
    await cell(page)
      .locator('.px-start__row[data-light="lit"] .px-start__lamp')
      .evaluateAll((els) => {
        for (const el of els as HTMLElement[]) {
          el.style.animation = 'none';
          void el.offsetWidth;
          el.style.animation = '';
        }
      });
  },
};

for (const detail of Object.keys(PX_DETAILS) as PxDetail[])
  test(`px.frames / ${detail}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'chromium', 'frame budgets are measured in Chromium');
    const d = PX_DETAILS[detail];
    await open(page, detail);
    const s = await frames(page, d.playMs, () => acts[detail](page));
    const budget = INTENTS[d.intent].budget;
    await info.attach(`frames-${detail}`, {
      body: JSON.stringify({ detail, intent: d.intent, budget, ...s }, null, 2),
      contentType: 'application/json',
    });
    // The figures, one line a detail, for the handoff note (the gallery report does not carry attachments).
    const out = resolve(info.config.rootDir, '../../../gallery-report');
    mkdirSync(out, { recursive: true });
    appendFileSync(
      resolve(out, 'px-frames.jsonl'),
      `${JSON.stringify({ detail, intent: d.intent, budgetPct: budget.slowFramePct, ...s })}
`,
    );
    expect(s.frames, `${detail} drew no frames`).toBeGreaterThan(5);
    expect(
      s.slowPct,
      `${detail}: ${s.slowPct}% of frames were slow; the ${d.intent} budget is ${budget.slowFramePct}%`,
    ).toBeLessThanOrEqual(budget.slowFramePct + MARGIN_PCT);
  });
