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
import {
  annotation,
  faultFinding,
  groupFaults,
  MAX_ANNOTATIONS,
  mergeFresh,
  pickFindings,
  SUMMARY_LIMIT,
  summaryMarkdown,
  // @ts-expect-error plain ESM script, no types
} from '../../../tests/gallery/lib/groups.mjs';
import { compare, merge } from '../../../tests/gallery/lib/judge';
import { type Baseline, type CellResult, type Fault, fingerprint } from '../../../tests/gallery/lib/types';
// @ts-expect-error plain ESM script, no types
import { judgeParts, staleAcross } from '../../../tests/gallery/merge-shards.mjs';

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

/** What a part leaves in results.json under `fresh`: one fault, as the reporter writes it. */
const found = (over: Partial<Fresh> = {}): Fresh => ({
  id: 'sources.card',
  state: 'error',
  variant: 'base',
  rule: 'clip',
  target: '.source-card__meta > span.source-card__detail (ellipsis)',
  message: '.source-card__meta > span.source-card__detail shows only about 5 characters before the ellipsis',
  hint: 'Give the box room.',
  where: ['tile-240 night normal'],
  engines: ['chromium'],
  ...over,
});
interface Fresh {
  id: string;
  state: string;
  variant: string;
  rule: string;
  target: string;
  message: string;
  hint: string;
  where: string[];
  engines: string[];
}

describe('the faults of every part, grouped for the run page (GL1)', () => {
  it('counts a fault that two parts or two engines both found once, and joins where it was seen', () => {
    const merged = mergeFresh([
      { fresh: [found()] },
      { fresh: [found({ where: ['tile-360 day normal'], engines: ['webkit'] })] },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].where).toEqual(['tile-240 night normal', 'tile-360 day normal']);
    expect(merged[0].engines).toEqual(['chromium', 'webkit']);
  });

  it('groups by story and check, biggest first, with an example from the place seen most', () => {
    const faults = mergeFresh([
      {
        fresh: [
          found({ state: 'noKey' }),
          found({ state: 'error', where: ['tile-240 night normal', 'tile-240 day normal'] }),
          found({ id: 'thread.message', rule: 'spill', state: 'cited' }),
          found({ rule: 'spill', state: 'error' }),
        ],
      },
    ]);
    const groups = groupFaults(faults);
    expect(groups.map((g: { key: string; faults: unknown[] }) => [g.key, g.faults.length])).toEqual([
      ['sources.card / clip', 2],
      ['sources.card / spill', 1],
      ['thread.message / spill', 1],
    ]);
    expect(groups[0].states).toEqual(['error', 'noKey']);
    expect(groups[0].example.state).toBe('error');
  });

  it('shows at most ten annotations however many groups there are, and says what it left out', () => {
    const many = Array.from({ length: 23 }, (_, i) =>
      found({ id: `story.n${String(i).padStart(2, '0')}`, state: 's', where: [] }),
    );
    // The second group has three faults, so it is shown before the single ones.
    many.push(found({ id: 'story.n01', state: 'other' }), found({ id: 'story.n01', state: 'third' }));
    const findings = pickFindings([], groupFaults(mergeFresh([{ fresh: many }])).map(faultFinding));
    expect(findings).toHaveLength(MAX_ANNOTATIONS);
    expect(findings[0].title).toBe('Gallery story.n01 / clip: 3 new faults');
    const last = findings[MAX_ANNOTATIONS - 1];
    expect(last.title).toBe('Gallery: 14 more groups not shown here');
    expect(last.message).toContain('job summary');
    // Nothing is left out when the groups fit.
    expect(
      pickFindings([], groupFaults(mergeFresh([{ fresh: many.slice(0, 4) }])).map(faultFinding)),
    ).toHaveLength(4);
  });

  it('keeps the run’s own problems in front, and counts them among the ten', () => {
    const problem = { title: 'Gallery parts', message: 'expected 8 parts and found 7', count: 1 };
    const groups = groupFaults(
      mergeFresh([{ fresh: Array.from({ length: 12 }, (_, i) => found({ id: `s.n${i}`, state: 'x' })) }]),
    );
    const findings = pickFindings([problem], groups.map(faultFinding));
    expect(findings).toHaveLength(MAX_ANNOTATIONS);
    expect(findings[0]).toBe(problem);
  });

  it('writes one line a group with its count and an example, as one workflow command that cannot be cut short', () => {
    const [g] = groupFaults(mergeFresh([{ fresh: [found({ message: '50% of it\nruns on, here: 5px' })] }]));
    const line = annotation(faultFinding(g));
    expect(line.startsWith('::error title=Gallery sources.card / clip%3A 1 new fault::')).toBe(true);
    expect(line).not.toMatch(/\n|\r/);
    expect(line).toContain('50%25 of it%0Aruns on, here: 5px');
    expect(line).toContain('Fix: Give the box room.');
  });

  it('gathers the new faults and the stale entries of every part into one verdict', () => {
    const shows = { ...part([cell({ faults: [fault] })]) };
    const covers = { ...part([cell({ world: 'day' })]) };
    const ok = judgeParts({
      parts: [shows, covers],
      results: [{ fresh: [] }, {}],
      entries: [entry()],
      expect: 2,
    });
    expect(ok.problems).toEqual([]);
    const bad = judgeParts({
      parts: [covers],
      results: [{ fresh: [found(), found({ state: 'noKey' })] }],
      entries: [entry()],
      expect: 2,
    });
    expect(bad.problems).toEqual([
      'expected 2 parts and found 1: a part did not report',
      '2 faults not in the baseline, in 1 group (listed in the job summary)',
      '1 baseline entry no longer shows in any part',
    ]);
    expect(bad.findings.map((f: { title: string }) => f.title)).toEqual([
      'Gallery parts',
      'Gallery sources.card / clip: 2 new faults',
      'Gallery baseline: 1 stale entry for thread.composer',
    ]);
  });

  it('writes every fault to the job summary, with a table of the groups first', () => {
    const faults = mergeFresh([
      { fresh: Array.from({ length: 60 }, (_, i) => found({ id: `story.n${i % 17}`, state: `state${i}` })) },
    ]);
    const md = summaryMarkdown({
      title: 'States gallery',
      parts: 8,
      problems: ['a problem'],
      faults,
      stale: [],
    });
    expect(md).toContain('60 faults outside the baseline in 17 groups');
    expect(md.indexOf('| Story / check |')).toBeLessThan(md.indexOf('### Every new fault'));
    for (const f of faults) expect(md).toContain(`\`${f.state}\``);
    expect(md.length).toBeLessThan(SUMMARY_LIMIT);
  });

  it('cuts a summary that would not fit, and says so', () => {
    const faults = mergeFresh([
      { fresh: Array.from({ length: 4000 }, (_, i) => found({ state: `s${i}`, message: 'x'.repeat(300) })) },
    ]);
    const md = summaryMarkdown({ title: 'States gallery', parts: 8, problems: [], faults, stale: [] });
    expect(md.length).toBeLessThanOrEqual(SUMMARY_LIMIT + 400);
    expect(md).toContain('cut at the summary');
  });
});
