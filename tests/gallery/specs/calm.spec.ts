/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery: the calm thread
 *  Ref      |  design note: calm thread · LI1 (docs/testing.md, States gallery)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  The aim was "see how clean and visible all
 *           |  the UI is". Four things were changed to meet it, and
 *           |  a jsdom test cannot measure a box, so they are measured
 *           |  here, in a real browser, in a full window at 768, 1280
 *           |  and 1920 px, in Night and Day:
 *           |    1. the message box does not move when a dozen notices
 *           |       arrive, and the last message is never under the
 *           |       pills;
 *           |    2. a blocker stands above the box, alone, and the box
 *           |       moves by no more than that blocker is tall;
 *           |    3. a folded turn is one line, and pressing it leaves
 *           |       that line where it was on screen;
 *           |    4. a message's bar holds three actions and More.
 *           |  The layout rules (spill, clip, overlap, onscreen, text
 *           |  size, tap, focus and the rest) run on every state of
 *           |  thread.calm at the same sizes; a fault that is not in the
 *           |  baseline fails the test.
 * ------------------------------------------------------------------
 */

import { expect } from '@playwright/test';
import { WORLD_IDS } from '../../../apps/cockpit/testbed/gallery/dims';
import { test } from '../lib/fixtures';
import { loadManifest } from '../lib/manifest';
import { cellKey, measure, play, prepare, show } from '../lib/pass';

const SIZES = [
  { width: 768, height: 900 },
  { width: 1280, height: 900 },
  { width: 1920, height: 1080 },
] as const;

const STAGE = [{ kind: 'stage', at: 'tl', fill: true }] as const;
const ID = 'thread.calm';

const states = () => (loadManifest().find((s) => s.id === ID)?.states ?? []).filter((s) => !s.na);

for (const world of WORLD_IDS)
  for (const size of SIZES) {
    const at = `${size.width}px, ${world}`;

    test(`calm 1: a dozen notices do not move the message box, and the last message is not under the pills (${at})`, async ({
      page,
    }) => {
      await prepare([page], size);
      const top = async (state: string) => {
        await show(page, { id: ID, state, data: 'normal', world, cells: [...STAGE] });
        await page.locator('.thread__composer .composer').waitFor();
        return page.locator('.thread__composer .composer').evaluate((el) => el.getBoundingClientRect().top);
      };
      const quiet = await top('quiet');
      const busy = await top('manyNotices');
      expect(Math.abs(busy - quiet), `the box moved by ${busy - quiet}px`).toBeLessThanOrEqual(0.5);

      // Pills: at most three, a count chip for the rest, all inside the column and above the box.
      const row = page.locator('.track__row');
      await row.waitFor();
      expect(await page.locator('.track__pill:not(.track__more)').count()).toBeLessThanOrEqual(3);
      const chip = page.locator('.track__more');
      await expect(chip).toHaveText(/^\+\d+$/);
      const r = await row.boundingBox();
      const comp = await page.locator('.thread__composer .composer').boundingBox();
      expect(r && comp && r.y + r.height <= comp.y + 0.5, 'the row is above the box').toBe(true);

      // The last message ends above the row when the thread is scrolled to its end: the room is reserved.
      const clear = await page.evaluate(() => {
        const scroller = document.querySelector('.thread__scroll') as HTMLElement;
        scroller.scrollTop = scroller.scrollHeight;
        const last = [...document.querySelectorAll('.thread__messages > li')].at(-1) as HTMLElement;
        const row = document.querySelector('.track__row') as HTMLElement;
        return row.getBoundingClientRect().top - last.getBoundingClientRect().bottom;
      });
      expect(clear, 'the last message is clear of the pills').toBeGreaterThanOrEqual(0);

      // A pill opens its whole notice, with its buttons, without moving the box either.
      await page.locator('.track__pill').first().click();
      await page.locator('.track-pop').waitFor();
      expect(
        Math.abs(
          (await page
            .locator('.thread__composer .composer')
            .evaluate((el) => el.getBoundingClientRect().top)) - quiet,
        ),
      ).toBeLessThanOrEqual(0.5);
      await page.keyboard.press('Escape');
      await expect(page.locator('.track-pop')).toHaveCount(0);
    });

    test(`calm 2: a blocker stands above the box alone; the pills wait in the row (${at})`, async ({
      page,
    }) => {
      await prepare([page], size);
      await show(page, { id: ID, state: 'quiet', data: 'normal', world, cells: [...STAGE] });
      await page.locator('.thread__composer .composer').waitFor();
      const quiet = await page
        .locator('.thread__composer .composer')
        .evaluate((el) => el.getBoundingClientRect().top);
      await show(page, { id: ID, state: 'blocker', data: 'normal', world, cells: [...STAGE] });
      const blocker = page.locator('.track__blocker');
      await blocker.waitFor();
      expect(await blocker.count(), 'one blocker').toBe(1);
      const b = await blocker.boundingBox();
      const comp = await page.locator('.thread__composer .composer').boundingBox();
      expect(b && comp && b.y + b.height <= comp.y + 1, 'above the box').toBe(true);
      // The box moves by the blocker's height and its margin, no more: the pills add nothing.
      expect(Math.abs((comp?.y ?? 0) - quiet)).toBeLessThanOrEqual((b?.height ?? 0) + 16);
      expect(await page.locator('.track__pill').count(), 'pills still in the row').toBeGreaterThan(0);
      // Its words and its button are in the page for anyone to press, not behind a pill.
      await expect(blocker.getByRole('button', { name: 'Send with this model' })).toBeVisible();
    });

    test(`calm 3: a folded turn is one counted line; pressing it keeps that line where it was (${at})`, async ({
      page,
    }) => {
      await prepare([page], size);
      await show(page, { id: ID, state: 'foldedTurn', data: 'normal', world, cells: [...STAGE] });
      const summary = page.locator('details.tool-group > summary').first();
      await summary.waitFor();
      const line = (await summary.locator('.tool-group__title').textContent()) ?? '';
      expect(line).toBe('Edited 4 files, ran 1 command, read 1 file, and searched twice');
      await expect(summary.locator('.tool-group__took')).toContainText('Worked for');
      // One line, whatever the width: the closed row is as tall as it was.
      const h = (await summary.boundingBox())?.height ?? 0;
      expect(h).toBeLessThanOrEqual(46);
      // The answer is outside the fold.
      await expect(page.locator('.msg[data-role="assistant"] .md').last()).toContainText('keeps its session');

      const before = (await summary.boundingBox())?.y ?? 0;
      await summary.click();
      await expect(page.locator('details.tool-group')).toHaveAttribute('open', '');
      await page.waitForTimeout(450);
      const after = (await summary.boundingBox())?.y ?? 0;
      expect(Math.abs(after - before), `the line moved by ${after - before}px`).toBeLessThanOrEqual(1);
      // And back.
      await summary.click();
      await page.waitForTimeout(450);
      expect(Math.abs(((await summary.boundingBox())?.y ?? 0) - before)).toBeLessThanOrEqual(1);
    });

    test(`calm 4: a message's bar holds three actions and More; keys and focus reach it (${at})`, async ({
      page,
    }) => {
      await prepare([page], size);
      await show(page, { id: ID, state: 'actionsAnswer', data: 'normal', world, cells: [...STAGE] });
      const answer = page.locator('.msg[data-role="assistant"]').first();
      await answer.waitFor();
      await answer.hover();
      const bar = answer.locator('.msg__actions');
      await expect(bar).toHaveCSS('opacity', '1');
      expect(await bar.getByRole('button').allTextContents()).toHaveLength(4);
      await expect(bar.getByRole('button', { name: 'Copy' })).toBeVisible();
      await expect(bar.getByRole('button', { name: 'Regenerate' })).toBeVisible();
      await expect(bar.getByRole('button', { name: 'Branch from here' })).toBeVisible();
      await expect(bar.getByRole('button', { name: 'More actions' })).toBeVisible();

      // Keyboard focus alone shows it: the pointer goes away, a Tab arrives.
      await page.mouse.move(-20, -20);
      await expect(bar).toHaveCSS('opacity', '0');
      await bar.getByRole('button', { name: 'Copy' }).focus();
      await expect(bar).toHaveCSS('opacity', '1');

      // More holds the rest, with their keys.
      await bar.getByRole('button', { name: 'More actions' }).click();
      const menu = page.getByRole('menu');
      await menu.waitFor();
      for (const name of [
        /Fact-check/,
        /Show sources/,
        /Beam this question/,
        /Save as note/,
        /Delete from here/,
      ])
        await expect(menu.getByRole('menuitem', { name })).toBeVisible();
      const box = await menu.boundingBox();
      expect(
        box && box.x >= 0 && box.x + box.width <= size.width && box.y >= 0,
        'the menu is on screen',
      ).toBe(true);
    });

    test(`calm 5: the layout rules hold on every state of thread.calm (${at})`, async ({ page }, info) => {
      test.slow();
      await prepare([page], size);
      const { readBaseline } = await import('../lib/baselineStore');
      const known = readBaseline('tests/gallery/baseline').entries;
      const unknown: string[] = [];
      for (const st of states()) {
        const cells = [...STAGE];
        await show(page, { id: ID, state: st.name, data: 'normal', world, cells: [...cells] });
        if (st.play.length) await play(page, page.locator(`[data-cell="${cellKey(cells[0])}"]`), st.play);
        const out = await measure(page, {
          info: { ...st, storyId: ID },
          data: 'normal',
          variant: 'base',
          worlds: [world],
          cells: [...cells],
          windowWidth: size.width,
          engine: info.project.name,
          walk: false,
          shots: false,
        });
        for (const r of out)
          for (const f of r.faults)
            if (
              !known.some(
                (k) => k.id === ID && k.state === st.name && k.rule === f.rule && k.target === f.target,
              )
            )
              unknown.push(`${st.name}: ${f.rule}: ${f.message}`);
      }
      expect(unknown, unknown.join('\n')).toEqual([]);
    });
  }
