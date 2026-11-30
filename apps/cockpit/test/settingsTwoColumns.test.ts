/**
 * 25 Nov: Settings' two columns left a hole under a short block beside a tall one. The blocks are now two stacks cut
 * where the two end nearest each other.
 */
import { describe, expect, it } from 'vitest';
import { bestSplit } from '../src/routes/settings/TwoColumns';

describe('where the two columns are cut', () => {
  it('ends the two stacks as near each other as it can', () => {
    // World (tall) and Schedule first, then three short blocks: the tall one stands alone.
    expect(bestSplit([620, 220, 290, 150, 70])).toBe(1);
    expect(bestSplit([100, 100, 100, 100])).toBe(2);
    expect(bestSplit([70, 70, 70, 600])).toBe(3);
  });

  it('keeps one block or none in the first column', () => {
    expect(bestSplit([])).toBe(0);
    expect(bestSplit([300])).toBe(1);
  });
});
