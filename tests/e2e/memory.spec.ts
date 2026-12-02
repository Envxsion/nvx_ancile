/**
 * Phase 4: memory. Suggestions wait in the inbox; "Not this" drops one,
 * "Remember" keeps one and writes a commit you can see and undo in
 * History. The files every answer is built around cannot be deleted.
 * Runs on the seeded test profile (`pnpm seed --e2e`).
 */
import { expect, test } from '@playwright/test';
import { BACKEND } from './playwright.config';

test.describe('memory', () => {
  test.describe.configure({ mode: 'serial' });
  test.beforeEach(({ page }) => {
    test.skip(!BACKEND, 'needs Core (E2E_BACKEND=1)');
    return page.addInitScript(() => sessionStorage.setItem('nvx.ancile.setup-offered', '1'));
  });

  test('the inbox: drop one suggestion, keep another, then undo it from History', async ({ page }) => {
    const proposals = await (await page.request.get('/api/v1/memory/proposals')).json();
    const waiting = (proposals.items ?? proposals) as { id: string; status?: string }[];
    test.skip(
      waiting.filter((p) => !p.status || p.status === 'proposed').length < 2,
      'needs two suggestions (pnpm seed --e2e)',
    );

    await page.goto('/admin/memory');
    await page.getByRole('tab', { name: /Inbox/ }).click();
    // Waiting suggestions are the cards that still offer Remember ("Lately" lists the decided ones).
    const cards = page
      .getByRole('tabpanel', { name: 'Inbox' })
      .getByRole('listitem')
      .filter({ has: page.getByRole('button', { name: /Remember/ }) });
    const before = await cards.count();
    expect(before).toBeGreaterThanOrEqual(2);

    await cards
      .first()
      .getByRole('button', { name: /Not this/ })
      .click();
    await expect(cards).toHaveCount(before - 1, { timeout: 10_000 });

    const kept = cards.first();
    const text = ((await kept.locator('.mem-card__text').textContent()) ?? '').trim().slice(0, 30);
    await kept.getByRole('button', { name: /Remember/ }).click();
    await expect(cards).toHaveCount(before - 2, { timeout: 10_000 });

    await page.getByRole('tab', { name: 'History' }).click();
    const latest = page.getByRole('tabpanel', { name: 'History' }).getByRole('listitem').first();
    await expect(latest).toBeVisible();
    // The one History view (HI1): open the newest change, and Restore puts it back with a revert commit, which
    // then heads the list. (It used to be Undo this change, then Press again to undo.)
    await latest.getByRole('button', { expanded: false }).first().click();
    await latest.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(page.getByRole('tabpanel', { name: 'History' }).getByRole('listitem').first()).toContainText(
      /Revert|undo/i,
      { timeout: 10_000 },
    );
    expect(text.length).toBeGreaterThan(0);
  });

  test('USER.md and AGENTS.md cannot be deleted, whatever their case', async ({ request }) => {
    for (const path of ['USER.md', 'user.md', 'AGENTS.md']) {
      const r = await request.delete(`/api/v1/memory/files/${path}`);
      expect(r.status(), path).toBeGreaterThanOrEqual(400);
    }
    expect((await request.get('/api/v1/memory/files/USER.md')).ok()).toBe(true);
  });

  test('the files tab lists the memory files', async ({ page }) => {
    await page.goto('/admin/memory');
    await page.getByRole('tab', { name: 'Files' }).click();
    await expect(page.getByRole('tabpanel', { name: 'Files' })).toContainText('USER.md');
  });

  // M6: edit, move and remove one entry in place, each undone from its notice. The journey makes
  // its own two files through the file API, so it never depends on (or touches) the seed's entries.
  test.describe('one entry, by hand', () => {
    const SOURCE = 'FAILURES/m6-source.md';
    const TARGET = 'FAILURES/m6-target.md';
    const WORDS = 'Check the kettle is plugged in first.';

    async function put(request: import('@playwright/test').APIRequestContext, path: string, content: string) {
      const cur = await request.get(`/api/v1/memory/files/${path}`);
      const base = cur.ok() ? ((await cur.json()) as { version: string }).version : null;
      const r = await request.put(`/api/v1/memory/files/${path}`, { data: { content, base_sha: base } });
      expect(r.ok(), await r.text()).toBe(true);
    }

    test.beforeEach(async ({ request }) => {
      await put(request, SOURCE, `# M6 source\n\n## Lessons\n\n- ${WORDS}\n`);
      await put(request, TARGET, '# M6 target\n\n## Lessons\n\n- Warm the cup.\n');
    });
    test.afterEach(async ({ request }) => {
      for (const p of [SOURCE, TARGET]) await request.delete(`/api/v1/memory/files/${p}`);
    });

    async function openSource(page: import('@playwright/test').Page) {
      await page.goto('/admin/memory');
      await page.getByRole('tab', { name: 'Files' }).click();
      await page.getByRole('button', { name: /M6 source/ }).click();
      return page.getByRole('listitem').filter({ hasText: WORDS });
    }

    test('edit, move and remove an entry, and undo each from the notice', async ({ page }) => {
      const row = await openSource(page);
      await expect(row).toBeVisible();

      // Edit: the pencil appears on hover; Enter saves; the notice offers Undo.
      await row.hover();
      await row.getByRole('button', { name: 'Edit entry' }).click();
      const box = page.getByRole('textbox', { name: 'Edit entry' });
      await box.fill('Check the kettle is plugged in and full.');
      await box.press('Enter');
      await expect(page.getByText('Entry saved')).toBeVisible();
      const edited = page.getByRole('listitem').filter({ hasText: 'plugged in and full' });
      await expect(edited).toBeVisible();
      await page.getByRole('button', { name: 'Undo' }).last().click();
      await expect(page.getByRole('listitem').filter({ hasText: WORDS })).toBeVisible();

      // Move: the picker lists existing files; both files change in one commit.
      const again = page.getByRole('listitem').filter({ hasText: WORDS });
      await again.hover();
      await again.getByRole('button', { name: 'More for this entry' }).click();
      await page.getByRole('menuitem', { name: /Move to/ }).click();
      await page.getByRole('option', { name: /M6 target/ }).click();
      await expect(page.getByText('Moved to M6 target')).toBeVisible();
      await expect(page.getByRole('listitem').filter({ hasText: WORDS })).toHaveCount(0);
      const history = await (await page.request.get(`/api/v1/memory/history/${TARGET}?limit=1`)).json();
      expect(history.items[0]).toMatchObject({ op: 'move', moved: { from: SOURCE, to: TARGET } });
      await page.getByRole('button', { name: 'Undo' }).last().click();
      await expect(page.getByRole('listitem').filter({ hasText: WORDS })).toBeVisible();

      // Remove: Delete on the focused row; Undo brings it back.
      const last = page.getByRole('listitem').filter({ hasText: WORDS });
      await last.focus();
      await last.press('Delete');
      await expect(page.getByText('Removed from M6 source')).toBeVisible();
      await expect(page.getByRole('listitem').filter({ hasText: WORDS })).toHaveCount(0);
      await page.getByRole('button', { name: 'Undo' }).last().click();
      await expect(page.getByRole('listitem').filter({ hasText: WORDS })).toBeVisible();
    });

    test('shows both wordings when the entry changed in the file while it was being edited', async ({
      page,
      request,
    }) => {
      const row = await openSource(page);
      await row.hover();
      await row.getByRole('button', { name: 'Edit entry' }).click();
      const box = page.getByRole('textbox', { name: 'Edit entry' });
      await box.fill('Check the kettle is plugged in and full.');
      // Meanwhile the line is reworded and saved from outside the Cockpit, keeping its key.
      const f = await (await request.get(`/api/v1/memory/files/${SOURCE}`)).json();
      const key = f.entries[0].key as string;
      await put(
        request,
        SOURCE,
        `# M6 source\n\n## Lessons\n\n- Fill the kettle before anything else. <!-- m:${key} -->\n`,
      );
      await box.press('Enter');
      await expect(page.getByText('Saved meanwhile')).toBeVisible();
      await expect(page.getByText('Fill the kettle before anything else.')).toBeVisible();
      await expect(page.getByText('Your edit')).toBeVisible();
    });

    test('keeps every row inside its box at four widths, with a very long entry and hover', async ({
      page,
      request,
    }) => {
      const long = `Remember ${'u'.repeat(300)} and ${'a long unbroken reason '.repeat(30)}`;
      await put(request, SOURCE, `# M6 source\n\n## Lessons\n\n- ${WORDS}\n- ${long}\n`);
      for (const width of [360, 768, 1280, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        const row = await openSource(page);
        await expect(row).toBeVisible();
        const before = await row.boundingBox();
        await row.hover();
        const after = await row.boundingBox();
        // The pencil and the menu take the date's place: the row neither grows nor shifts.
        expect(Math.round(after?.height ?? 0), `row height at ${width}px`).toBe(
          Math.round(before?.height ?? -1),
        );
        const overflow = await page.evaluate(() => ({
          page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          rows: [...document.querySelectorAll<HTMLElement>('.mem-entry')].filter(
            (el) => el.scrollWidth > el.clientWidth + 1,
          ).length,
        }));
        expect(overflow, `sideways overflow at ${width}px`).toEqual({ page: 0, rows: 0 });
      }
    });
  });
});
