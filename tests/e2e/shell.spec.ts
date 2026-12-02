/**
 * Phase 1: the shell renders with the full identity, the theme works with
 * no flash, and the page is accessible in both themes.
 */
import { expect, test } from '@playwright/test';
import { expectAccessible, openPalette, resolvedTheme, THEME_KEY } from './fixtures';

test.describe('shell', () => {
  test('renders the frame: titlebar, rail, thread area; the status bar is off until asked for', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/NVX Ancile/);
    await expect(page.getByRole('banner')).toBeVisible();
    await expect(page.getByRole('banner').getByLabel('NVX Ancile')).toBeVisible();
    await expect(page.getByRole('navigation').first()).toBeVisible();
    await expect(page.getByRole('main')).toBeVisible();
    // Quiet by default: the status bar is a setting, shown from the palette (QU1).
    await expect(page.getByRole('contentinfo')).toHaveCount(0);
    const palette = await openPalette(page);
    await page.keyboard.type('Show status bar');
    await palette.getByRole('option', { name: /Show status bar/ }).click();
    await expect(page.getByRole('contentinfo')).toBeVisible();
  });

  test('empty thread view teaches the next action', async ({ page }) => {
    await page.goto('/');
    const main = page.getByRole('main');
    // One sentence and one action, never a blank screen.
    await expect(main.getByRole('button').or(main.getByRole('textbox')).first()).toBeVisible();
  });

  test('follows the system theme by default', async ({ page }, info) => {
    await page.goto('/');
    // Chromium reports light when a project sets no scheme.
    const expected = (info.project.use.colorScheme ?? 'light') === 'dark' ? 'dark' : 'light';
    expect(await resolvedTheme(page)).toBe(expected);
  });

  test('theme choice persists across reloads with no flash', async ({ page }) => {
    await page.goto('/');
    await page.evaluate((key) => localStorage.setItem(key, 'light'), THEME_KEY);
    // Record the theme at the earliest moment the document exists.
    await page.addInitScript(() => {
      new MutationObserver((_, obs) => {
        if (document.documentElement) {
          (window as unknown as { __firstTheme?: string }).__firstTheme =
            document.documentElement.dataset.theme;
          obs.disconnect();
        }
      }).observe(document, { childList: true, subtree: true });
    });
    await page.reload();
    expect(await resolvedTheme(page)).toBe('light');
    const first = await page.evaluate(() => (window as unknown as { __firstTheme?: string }).__firstTheme);
    // The boot script sets the theme in <head>, before the body paints.
    expect(first === undefined || first === 'light').toBeTruthy();
  });

  test('the day or night choice is reachable by keyboard and changes the ground', async ({ page }) => {
    await page.goto('/');
    const before = await resolvedTheme(page);
    // The theme button left the title bar (TB2): day or night is the first row of Quick settings, which has a
    // button of its own there, so the whole way is by keyboard.
    const quick = page.getByRole('button', { name: 'Quick settings' });
    await quick.focus();
    await expect(quick).toBeFocused();
    await page.keyboard.press('Enter');
    const panel = page.getByRole('dialog', { name: 'Quick settings' });
    await expect(panel).toBeVisible();
    const choice = panel
      .getByRole('radiogroup', { name: 'World' })
      .getByRole('radio', { name: before === 'dark' ? 'Day' : 'Night', exact: true });
    await choice.focus();
    await expect(choice).toBeFocused();
    await page.keyboard.press('Space');
    await expect.poll(() => resolvedTheme(page)).not.toBe(before);
  });

  test('is accessible', async ({ page }) => {
    await page.goto('/');
    await expectAccessible(page);
  });

  test('respects reduced motion', async ({ page }, info) => {
    test.skip(info.project.name !== 'reduced-motion');
    await page.goto('/');
    const duration = await page.evaluate(() => {
      const el = document.querySelector('.ancile-mark .inner');
      return el ? getComputedStyle(el).animationDuration : '0s';
    });
    expect(parseFloat(duration)).toBeLessThan(0.1);
  });
});
