/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery: UX2 layout checks
 *  Ref      |  UX2 (spec UX2) · LI1
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  Measure, in a real browser and through the screens as
 *           |  the app mounts them, what three
 *           |  screenshots once showed: a Settings row whose
 *           |  words collapse to a sliver beside a long run of chips,
 *           |  a glossary word drawn as a terminal card, a row of
 *           |  buttons squeezed into one column, and (item 3) a
 *           |  thread whose prose, composer and notices sat in a
 *           |  narrow column beside tables and cards that did not.
 *  How      |  Each test shows one story state in a full window at
 *           |  1280 px and at 2560 by 1354 px, in Night and Day, and
 *           |  reads boxes and computed styles from the page. The
 *           |  one-column tests (item 3) run at 900, 1280, 1920 and
 *           |  2560 px and compare real box edges within 1 px.
 *  Note     |  A jsdom test cannot measure a box, so these live here.
 * ------------------------------------------------------------------
 */

import { expect } from '@playwright/test';
import { WORLD_IDS } from '../../../apps/cockpit/testbed/gallery/dims';
import { test } from '../lib/fixtures';
import { prepare, show } from '../lib/pass';

const SIZES = [
  { width: 1280, height: 900 },
  { width: 2560, height: 1354 },
] as const;

for (const world of WORLD_IDS)
  for (const size of SIZES) {
    const at = `${size.width}px, ${world}`;

    test(`UX2 1: Accounts and keys keeps a readable label beside its chips (${at})`, async ({ page }) => {
      await prepare([page], size);
      await show(page, {
        id: 'settings.screen',
        state: 'models',
        data: 'normal',
        world,
        cells: [{ kind: 'stage', at: 'tl', fill: true }],
      });
      const row = page.locator('[data-setting="models.apiKeys"]');
      await row.waitFor();
      // The row is an Aperture section now: its words (name and line) are .ap-section__words.
      const words = (await row.locator('.ap-section__words').boundingBox())?.width ?? 0;
      const name = (await row.locator('.st-row__name').boundingBox())?.height ?? 0;
      // 15rem is 240px: the label may not go under it, and one line of name is about 30px tall.
      expect(words).toBeGreaterThanOrEqual(235);
      expect(name).toBeLessThan(70);
      const ctl = await row.locator('.st-row__ctl').boundingBox();
      const rowBox = await row.boundingBox();
      expect(ctl && rowBox && ctl.x + ctl.width <= rowBox.x + rowBox.width + 1).toBe(true);
    });

    test(`UX2 2: a glossary word keeps the sentence's face and the buttons wrap under it (${at})`, async ({
      page,
    }) => {
      await prepare([page], size);
      await show(page, {
        id: 'settings.screen',
        state: 'modelsYours',
        data: 'normal',
        world,
        cells: [{ kind: 'stage', at: 'tl', fill: true }],
      });
      const word = page.locator('.admin__lede .gloss-term').first();
      await word.waitFor();
      const look = await word.evaluate((el) => {
        const s = getComputedStyle(el);
        const p = getComputedStyle(el.parentElement as HTMLElement);
        return {
          family: s.fontFamily === p.fontFamily,
          size: s.fontSize === p.fontSize,
          shadow: s.boxShadow,
          bg: s.backgroundColor,
        };
      });
      expect(look.family).toBe(true);
      expect(look.size).toBe(true);
      expect(look.shadow).toBe('none');
      expect(look.bg).toBe('rgba(0, 0, 0, 0)');
      // No button is squeezed narrower than its own label: each is wider than it is tall.
      const buttons = await page.locator('.admin__bar-actions .ap-btn').evaluateAll((els) =>
        els.map((e) => {
          const r = e.getBoundingClientRect();
          return { w: r.width, h: r.height };
        }),
      );
      expect(buttons.length).toBeGreaterThan(0);
      for (const b of buttons) expect(b.w).toBeGreaterThan(b.h * 1.5);
    });
  }

/* UX2 3: one column. The window sizes are common screens and the widths past them. 900 is a pane narrower than the
   cap (the column is the pane less its gutters, as before); the rest are wider than the cap. */
const COLUMN_SIZES = [
  { width: 900, height: 900 },
  { width: 1280, height: 900 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1354 },
] as const;

interface Edge {
  l: number;
  r: number;
}

for (const world of WORLD_IDS)
  for (const size of COLUMN_SIZES) {
    test(`UX2 3: the title, both sides of the talk, a table, a surface, the notice and the composer share one column (${size.width}px, ${world})`, async ({
      page,
    }) => {
      await prepare([page], size);
      await show(page, {
        id: 'thread.wide',
        state: 'wholeThread',
        data: 'normal',
        world,
        cells: [{ kind: 'stage', at: 'tl', fill: true }],
      });
      await page.locator('.thread__composer .composer').waitFor();
      await page.locator('.msg figure.sf:not([data-state="loading"])').first().waitFor();
      await page.locator('.msg figure.code').first().waitFor();

      const edges = await page.evaluate(() => {
        const edge = (sel: string): Edge | null => {
          const el = document.querySelector(sel);
          if (!el) return null;
          const b = el.getBoundingClientRect();
          return { l: b.left, r: b.right };
        };
        const scroll = document.querySelector('.thread__scroll');
        return {
          title: edge('.thread__title'),
          list: edge('.thread__messages'),
          bubble: edge('.msg[data-role="user"] .msg__body'),
          prose: edge('.msg[data-role="assistant"] .md > p'),
          table: edge('.msg [data-streamdown="table-wrapper"]'),
          surface: edge('.msg figure.sf'),
          code: edge('.msg figure.code'),
          notice: edge('.thread__composer .cc-notice'),
          composer: edge('.thread__composer .composer'),
          page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          scroll: scroll ? scroll.scrollWidth - scroll.clientWidth : 0,
        };
      });

      const name = (k: string) => `${k} (${size.width}px, ${world})`;
      const at = (
        k: 'title' | 'list' | 'bubble' | 'prose' | 'table' | 'surface' | 'code' | 'notice' | 'composer',
      ) => {
        const e = edges[k];
        if (!e) throw new Error(`no ${name(k)}`);
        return e;
      };
      // The column is the list's own box, and every block that is not short has the same left and right edges.
      // Prose is short by nature, in the other sense: a paragraph keeps the reading measure inside the column (the
      // setting's 60 to 80 characters), so it starts on the column's edge and may end before it.
      const col = at('list');
      expect(col.r - col.l, name('the column has a width')).toBeGreaterThan(300);
      for (const k of ['title', 'table', 'surface', 'code', 'notice', 'composer'] as const) {
        expect(Math.abs(at(k).l - col.l), `${name(k)} left`).toBeLessThanOrEqual(1);
        expect(Math.abs(at(k).r - col.r), `${name(k)} right`).toBeLessThanOrEqual(1);
      }
      const prose = at('prose');
      expect(Math.abs(prose.l - col.l), name('prose left')).toBeLessThanOrEqual(1);
      expect(prose.r, name('prose stays inside the column')).toBeLessThanOrEqual(col.r + 1);
      // Your message keeps its side (the start) and sits wholly inside the column.
      const you = at('bubble');
      expect(you.l, name('your message starts at the column edge')).toBeGreaterThanOrEqual(col.l - 1);
      expect(you.l - col.l, name('your message sits on the start side')).toBeLessThanOrEqual(1);
      expect(you.r, name('your message ends inside the column')).toBeLessThanOrEqual(col.r + 1);
      // The column grows with the pane and stops at the cap (1040 to 1100), centred in the window.
      const width = col.r - col.l;
      if (size.width >= 1280) {
        expect(width, name('the column reaches the cap')).toBeGreaterThanOrEqual(1040);
        expect(width, name('the column stops at the cap')).toBeLessThanOrEqual(1100);
        expect(
          Math.abs(col.l + width / 2 - size.width / 2),
          name('the column is centred'),
        ).toBeLessThanOrEqual(2);
      } else {
        expect(width, name('a narrower pane keeps its gutters')).toBeGreaterThan(size.width * 0.8);
        expect(col.l, name('left gutter')).toBeGreaterThanOrEqual(16);
        expect(size.width - col.r, name('right gutter')).toBeGreaterThanOrEqual(16);
      }
      // No sideways scroll: not the thread, not the page.
      expect(edges.scroll, name('the thread does not scroll sideways')).toBeLessThanOrEqual(1);
      expect(edges.page, name('the page does not scroll sideways')).toBeLessThanOrEqual(1);
    });

    test(`UX2 3: the hover toolbar sits at the column edge, not the pane's (${size.width}px, ${world})`, async ({
      page,
    }) => {
      await prepare([page], size);
      await show(page, {
        id: 'thread.wide',
        state: 'wholeThread',
        data: 'normal',
        world,
        cells: [{ kind: 'stage', at: 'tl', fill: true }],
      });
      const answer = page.locator('.msg[data-role="assistant"]').first();
      await answer.waitFor();
      await answer.hover();
      const bar = answer.locator('.msg__actions');
      await bar.waitFor();
      // The bar fades in on hover; wait for it to be visible, then measure.
      await expect(bar).toHaveCSS('opacity', '1');
      const b = (await bar.boundingBox()) ?? { x: 0, width: 0 };
      // The column is the list's box: the bar sits at its edge, and a paragraph (kept to the reading measure) may end
      // before it.
      const col = (await page.locator('.thread__messages').boundingBox()) ?? { x: 0, width: 0 };
      expect(Math.abs(b.x + b.width - (col.x + col.width))).toBeLessThanOrEqual(1);
    });
  }
