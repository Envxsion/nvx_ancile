/**
 * ------------------------------------------------------------------
 *  Title    |  Viewport media queries only fall
 *  Ref      |  LI1 · docs/testing.md (Container queries)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A component in a tile must answer to the tile's width,
 *           |  not the window's. Every `@media (max-width)` or
 *           |  `(min-width)` in the app's own stylesheets answers to
 *           |  the window, so the count is a ratchet: it may fall (a
 *           |  rule moves to `@container`) and may not rise.
 *  How      |  BUDGET is the count today (22 Oct 2026). A rule added
 *           |  makes this fail: write it as `@container <name> (min-
 *           |  width: ...)` on the component's own root, or, for the
 *           |  shell chrome (titlebar, rail, status bar, drawer as a
 *           |  sheet), say why in the change and raise the number. A
 *           |  rule removed makes it fail too, until BUDGET is lowered
 *           |  to match, so the number is always the truth.
 *  Note     |  Allowed anywhere: `hover`, `pointer`, `prefers-*` and
 *           |  `forced-colors` queries; they are not width queries.
 * ------------------------------------------------------------------
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The viewport width media rules in apps/cockpit/src/styles and packages/aperture/src. */
// 34 since 1 Dec: shell.css's phone rule for the title bar (TB2). The bar always spans the window, so the window's
// width is its own; a container on the bar would also change how its pop-ups stack.
const BUDGET = 34;

const COCKPIT = resolve(__dirname, '..');
const FOLDERS = [join(COCKPIT, 'src', 'styles'), join(COCKPIT, '..', '..', 'packages', 'aperture', 'src')];
const WIDTH_MEDIA = /@media[^{]*\(\s*(?:min|max)-width\s*:/g;

function count(): { total: number; byFile: Record<string, number> } {
  const byFile: Record<string, number> = {};
  let total = 0;
  for (const dir of FOLDERS)
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.css'))) {
      const n = (readFileSync(join(dir, name), 'utf8').match(WIDTH_MEDIA) ?? []).length;
      if (n) byFile[name] = n;
      total += n;
    }
  return { total, byFile };
}

describe('viewport media queries in the app styles', () => {
  it('are no more than the budget, and the budget is the count', () => {
    const { total, byFile } = count();
    const where = Object.entries(byFile)
      .map(([f, n]) => `${f} ${n}`)
      .join(', ');
    expect(
      total,
      `a width media query was added; use @container on the component's root. Now: ${where}`,
    ).toBeLessThanOrEqual(BUDGET);
    expect(total, `a width media query was removed: lower BUDGET in this test to ${total}`).toBe(BUDGET);
  });
});
