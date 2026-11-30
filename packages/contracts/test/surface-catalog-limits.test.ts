/**
 * ST1 (stale audit, 25 Nov): the compare guide said it refused "more than 5 by 8" while the checker allowed
 * 6 by 10. A guide that names a number now reads it from the same limits the checker reads.
 */
import { describe, expect, it } from 'vitest';
import { SURFACE_LIMITS } from '../src/surface';
import { surfaceGuide } from '../src/surface-catalog';
import { checkSurface } from '../src/surface-check';

describe('the compare guide names the limits the checker enforces', () => {
  const L = SURFACE_LIMITS;
  const cells = (n: number) => Array.from({ length: n }, (_, i) => `v${i}`);
  const spec = (items: number, attrs: number) => ({
    items: Array.from({ length: items }, (_, i) => ({
      id: `i${i}`,
      label: `Item ${i}`,
      cells: cells(attrs).map((c, j) => `${c}-${i * j}`),
    })),
    attributes: Array.from({ length: attrs }, (_, i) => ({ id: `a${i}`, label: `Attribute ${i}` })),
  });

  it('says the biggest table it accepts, and the checker accepts exactly that', () => {
    const guide = surfaceGuide('compare');
    expect(guide).toContain(`more than ${L.compareItemsMax} items by ${L.compareAttrsMax} attributes`);
    expect(guide).not.toContain('more than 5 by 8');
    const ok = checkSurface({ kind: 'compare', spec: spec(L.compareItemsMax, L.compareAttrsMax) } as never);
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    const over = checkSurface({ kind: 'compare', spec: spec(L.compareItemsMax + 1, 3) } as never);
    expect(over.ok).toBe(false);
  });
});
