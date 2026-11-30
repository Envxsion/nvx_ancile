/**
 * ------------------------------------------------------------------
 *  Title    |  The gallery's verdict
 *  Ref      |  LI1 · docs/testing.md (States gallery, The baseline)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The baseline ratchet works as written: a fault that is
 *           |  not listed fails, a listed entry that no longer shows
 *           |  fails, a repeat across worlds and tiles is one fault,
 *           |  an advisory variant (forced colours) never fails, and a
 *           |  run that did not measure a story leaves its entries
 *           |  alone (the `--only` fast path).
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { compare, merge } from '../../../tests/gallery/lib/judge';
import type { Baseline, CellResult, Fault } from '../../../tests/gallery/lib/types';

const fault = (over: Partial<Fault> = {}): Fault => ({
  rule: 'spill',
  label: '.a > .b',
  target: '.a > .b',
  message: '.a > .b runs 10px past the right of .a',
  hint: 'Let the parent shrink it.',
  rect: null,
  cell: 'tile-240',
  ...over,
});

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

const baseline = (entries: Baseline['entries']): Baseline => ({ version: 1, note: '', entries });
const entry = (over: Partial<Baseline['entries'][number]> = {}) => ({
  id: 'thread.composer',
  state: 'draft',
  variant: 'base',
  rule: 'spill',
  target: '.a > .b',
  row: 'UO1',
  ...over,
});
const NONE = new Set<string>();

describe('the gallery verdict', () => {
  it('fails a fault the baseline does not list', () => {
    const m = merge([cell({ faults: [fault()] })]);
    expect(compare(m, baseline([]), NONE).fresh).toHaveLength(1);
  });

  it('passes a fault the baseline lists, and a clean cell', () => {
    const m = merge([cell({ faults: [fault()] }), cell({ state: 'empty' })]);
    const c = compare(m, baseline([entry()]), NONE);
    expect(c.fresh).toEqual([]);
    expect(c.stale).toEqual([]);
  });

  it('fails a baseline entry that no longer shows, so the list only shrinks', () => {
    const m = merge([cell()]);
    expect(compare(m, baseline([entry()]), NONE).stale).toHaveLength(1);
  });

  it('merges the same fault in every world and tile into one', () => {
    const m = merge([
      cell({ faults: [fault()] }),
      cell({ world: 'day', faults: [fault()] }),
      cell({ cell: 'tile-360', faults: [fault()] }),
      cell({ engine: 'webkit', faults: [fault()] }),
    ]);
    expect(m.seen.size).toBe(1);
    const only = [...m.seen.values()][0];
    expect([...(only?.where ?? [])].sort()).toEqual([
      'tile-240 day hard',
      'tile-240 night hard',
      'tile-360 night hard',
    ]);
    expect([...(only?.engines ?? [])].sort()).toEqual(['chromium', 'webkit']);
  });

  it('never fails an advisory variant, and does not need it in the baseline', () => {
    const m = merge([
      cell({ variant: 'forced-colours', faults: [fault({ rule: 'focus', target: 'button' })] }),
    ]);
    const c = compare(m, baseline([]), new Set(['forced-colours']));
    expect(c.fresh).toEqual([]);
    expect(c.advisory).toHaveLength(1);
  });

  it('turns a blocking variant into a failure when it leaves the advisory list', () => {
    const m = merge([
      cell({ variant: 'forced-colours', faults: [fault({ rule: 'focus', target: 'button' })] }),
    ]);
    expect(compare(m, baseline([]), NONE).fresh).toHaveLength(1);
  });

  it('leaves the entries of a story it did not measure alone (the fast path)', () => {
    const m = merge([cell({ id: 'ui.menu', state: 'long' })]);
    const c = compare(m, baseline([entry({ id: 'thread.composer' })]), NONE);
    expect(c.stale).toEqual([]);
  });

  it('leaves an entry only another engine shows alone, and checks it when that engine runs', () => {
    const onlyWebkit = baseline([entry({ engines: ['webkit'] })]);
    expect(compare(merge([cell({ engine: 'chromium' })]), onlyWebkit, NONE).stale).toEqual([]);
    expect(compare(merge([cell({ engine: 'webkit' })]), onlyWebkit, NONE).stale).toHaveLength(1);
  });

  it('does not call an entry marked flaky stale when it does not show', () => {
    const m = merge([cell()]);
    expect(compare(m, baseline([entry({ flaky: true })]), NONE).stale).toEqual([]);
  });

  it('keeps a harness problem and an opt-out apart from the faults', () => {
    const m = merge([
      cell({
        harness: ['a call nobody declared: GET /x'],
        optOuts: [
          { rule: 'overlap', reason: 'the badge sits on the avatar', label: 'span', cell: 'tile-240' },
        ],
      }),
    ]);
    expect(m.harness.size).toBe(1);
    expect(m.opt.size).toBe(1);
    expect(m.seen.size).toBe(0);
  });
});
