/**
 * ------------------------------------------------------------------
 *  Title    |  The gallery's parts, judged together
 *  Ref      |  docs/testing.md (States gallery, In CI)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  CI runs the gallery in parts. One part cannot call a
 *           |  baseline entry stale, because another part may show it;
 *           |  merge-shards.mjs judges them together. Here it gives the
 *           |  same verdict as the judge for one part, and the right one
 *           |  for several: an entry some part shows is kept, one no
 *           |  part shows is stale, and an engine nobody ran is left
 *           |  alone.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { compare, merge } from '../../../tests/gallery/lib/judge';
import { type Baseline, type CellResult, type Fault, fingerprint } from '../../../tests/gallery/lib/types';
// @ts-expect-error plain ESM script, no types
import { staleAcross } from '../../../tests/gallery/merge-shards.mjs';

const fault: Fault = {
  rule: 'spill',
  label: '.a > .b',
  target: '.a > .b',
  message: '.a > .b runs 10px past the right of .a',
  hint: 'Let the parent shrink it.',
  rect: null,
  cell: 'tile-240',
};
const cell = (over: Partial<CellResult> = {}): CellResult => ({
  id: 'thread.composer',
  state: 'draft',
  variant: 'base',
  data: 'hard',
  world: 'night',
  cell: 'tile-240',
  window: 1400,
  engine: 'chromium',
  faults: [],
  optOuts: [],
  harness: [],
  stats: { elements: 10, texts: 3, targets: 1, tabStops: 1 },
  ...over,
});
const entry = (over: Partial<Baseline['entries'][number]> = {}): Baseline['entries'][number] => ({
  id: 'thread.composer',
  state: 'draft',
  variant: 'base',
  rule: 'spill',
  target: '.a > .b',
  row: 'UO1',
  ...over,
});
/** What a part leaves in its shard.json (reporter.ts). */
const part = (cells: CellResult[]) => {
  const m = merge(cells);
  return { engines: [...m.engines], covered: [...m.covered], seen: [...m.seen.keys()] };
};
const NONE = new Set<string>();
const baseline = (entries: Baseline['entries']): Baseline => ({ version: 1, note: '', entries });

describe('gallery parts judged together', () => {
  it('gives the judge’s own verdict when there is one part', () => {
    const cells = [cell({ faults: [fault] }), cell({ state: 'empty' })];
    const entries = [entry(), entry({ state: 'empty' }), entry({ rule: 'clip', target: '.gone' })];
    const alone = compare(merge(cells), baseline(entries), NONE).stale.map(fingerprint);
    expect(staleAcross([part(cells)], entries).map(fingerprint)).toEqual(alone);
    expect(alone).toHaveLength(2);
  });

  it('keeps an entry that one part shows and another part, covering the same state, does not', () => {
    const shows = part([cell({ faults: [fault] })]);
    const covers = part([cell({ world: 'day' })]);
    // Alone, the second part would call the entry stale.
    expect(compare(merge([cell({ world: 'day' })]), baseline([entry()]), NONE).stale).toHaveLength(1);
    expect(staleAcross([shows, covers], [entry()])).toEqual([]);
  });

  it('calls an entry stale when no part shows it', () => {
    const parts = [part([cell()]), part([cell({ world: 'day' })])];
    expect(staleAcross(parts, [entry()])).toHaveLength(1);
  });

  it('leaves alone an entry for a state no part covered, one only another engine shows, and a flaky one', () => {
    const parts = [part([cell()])];
    expect(staleAcross(parts, [entry({ state: 'other' })])).toEqual([]);
    expect(staleAcross(parts, [entry({ engines: ['webkit'] })])).toEqual([]);
    expect(staleAcross(parts, [entry({ flaky: true })])).toEqual([]);
  });
});
