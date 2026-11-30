/**
 * ------------------------------------------------------------------
 *  Title    |  The branch tree: lanes and hues (RP1bc item 1)
 *  Ref      |  RP1bc · docs/repos.md
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  Lanes are laid out from commits in git's topological
 *           |  order: a branch keeps its lane, a merge joins two, a
 *           |  parent shared by two lanes ends the right-hand one at
 *           |  it, and each lane is drawn in its branch's identity hue.
 *           |  The window of rows to draw depends only on the scroll
 *           |  position, so a huge history draws what is on screen.
 *  How      |  Pure functions: no Core, no DOM.
 * ------------------------------------------------------------------
 */

import type { GraphCommit } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { branchHue, layoutGraph, visibleRows, zoomStep } from '../src/repos/graphLayout';

const c = (sha: string, parents: string[], refs: GraphCommit['refs'] = []): GraphCommit => ({
  sha,
  short: sha.slice(0, 7),
  parents,
  subject: `commit ${sha}`,
  author: 'T',
  at: '2026-11-22T00:00:00.000Z',
  refs,
});
const main = (current = false) => [{ name: 'main', kind: 'branch' as const, ...(current && { current }) }];

describe('lanes', () => {
  it('keeps a straight history in one lane', () => {
    const l = layoutGraph([c('c', ['b'], main(true)), c('b', ['a']), c('a', [])]);
    expect(l.rows.map((r) => r.lane)).toEqual([0, 0, 0]);
    expect(l.lanes).toBe(1);
    expect(l.rows[0]?.hasTop).toBe(false);
    expect(l.rows[1]?.hasTop).toBe(true);
    expect(l.rows[2]?.outs).toEqual([]);
  });

  it('draws a merge as a second lane that joins back, and keeps main on the left', () => {
    // M merges S2 (via side) into B; side forked from A.
    const l = layoutGraph([
      c('M', ['B', 'S2'], main(true)),
      c('S2', ['S1'], [{ name: 'side', kind: 'branch' }]),
      c('S1', ['A']),
      c('B', ['A']),
      c('A', []),
    ]);
    expect(l.rows.map((r) => r.lane)).toEqual([0, 1, 1, 0, 0]);
    // M's second parent goes down the second lane; that is a merge line.
    expect(l.rows[0]?.outs).toEqual([
      expect.objectContaining({ to: 0, merge: false }),
      expect.objectContaining({ to: 1, merge: true }),
    ]);
    // Both lanes reach A: the right-hand one ends there, joining it.
    expect(l.rows[4]?.ends).toEqual([1]);
    expect(l.rows[4]?.through).toEqual([]);
    expect(l.lanes).toBe(2);
  });

  it('starts a lane for each branch tip and gives a freed lane back', () => {
    // Two tips (main, feature) fork from base; after the fork only lane 0 is left.
    const l = layoutGraph([
      c('F', ['base'], [{ name: 'feature', kind: 'branch' }]),
      c('M', ['base'], main(true)),
      c('base', []),
    ]);
    expect(l.rows.map((r) => r.lane)).toEqual([0, 1, 0]);
    expect(l.rows[2]?.ends).toEqual([1]);
    const after = layoutGraph([
      ...l.rows.map((r) => r.commit),
      c('x', [], [{ name: 'other', kind: 'branch' }]),
    ]);
    // The new tip reuses the lane the join freed.
    expect(after.rows[3]?.lane).toBe(0);
  });

  it('lets a lane pass through rows it has nothing to do with', () => {
    const l = layoutGraph([
      c('M', ['B', 'S2'], main(true)),
      c('B', ['A']),
      c('S2', ['A'], [{ name: 'side', kind: 'branch' }]),
      c('A', []),
    ]);
    // On B's row the side lane (1) passes straight through.
    expect(l.rows[1]?.through).toEqual([1]);
  });

  it('draws a branch whose parent was not loaded as a lane that runs off the bottom', () => {
    const l = layoutGraph([c('b', ['a'], main(true))]);
    expect(l.rows[0]?.outs).toEqual([expect.objectContaining({ to: 0, merge: false })]);
    expect(l.open).toEqual(['a']);
  });

  it('a lane that lost its commit (a parent missing from a shallow clone) does not break the next rows', () => {
    const l = layoutGraph([c('b', ['gone'], main(true)), c('z', [], [{ name: 'z', kind: 'branch' }])]);
    expect(l.rows[1]?.lane).toBe(1);
  });
});

describe('hues', () => {
  it('gives the trunk the neutral hue and every other branch one from its name, the same every time', () => {
    expect(branchHue('main')).toBe('chalk');
    expect(branchHue('master')).toBe('chalk');
    const h = branchHue('feature/login-fix');
    expect(['azure', 'coral', 'jade', 'amber', 'cyan', 'magenta']).toContain(h);
    expect(branchHue('feature/login-fix')).toBe(h);
    // A remote branch has the hue of its local name.
    expect(branchHue('origin/feature/login-fix')).toBe(h);
    expect(branchHue('v1')).not.toBeUndefined();
  });

  it('colours a lane from the branch at its top, and back-fills a merged lane once its branch is found', () => {
    const l = layoutGraph([
      c('M', ['B', 'S2'], main(true)),
      c('S2', ['S1'], [{ name: 'feature/x', kind: 'branch' }]),
      c('S1', ['A']),
      c('B', ['A']),
      c('A', []),
    ]);
    const side = branchHue('feature/x');
    // The merge line into the side lane is drawn in the side branch's hue, though it was met before the branch was.
    expect(l.rows[0]?.outs[1]?.hue.hue).toBe(side);
    expect(l.rows[1]?.hue.hue).toBe(side);
    expect(l.rows[2]?.hue.hue).toBe(side);
    // Main stays neutral.
    expect(l.rows[0]?.hue.hue).toBe('chalk');
    expect(l.rows[3]?.hue.hue).toBe('chalk');
  });
});

describe('the window', () => {
  it('draws only the rows on screen, with a little over, however long the history', () => {
    const w = visibleRows({
      total: 100_000,
      rowHeight: 28,
      scrollTop: 28 * 5_000,
      viewport: 560,
      overscan: 6,
    });
    expect(w.start).toBe(5_000 - 6);
    expect(w.end).toBe(5_000 + 20 + 6);
    expect(w.end - w.start).toBeLessThan(40);
    expect(w.height).toBe(28 * 100_000);
    // Never out of range.
    expect(visibleRows({ total: 10, rowHeight: 28, scrollTop: 0, viewport: 560, overscan: 6 })).toMatchObject(
      {
        start: 0,
        end: 10,
      },
    );
    expect(
      visibleRows({ total: 10, rowHeight: 28, scrollTop: 999_999, viewport: 560, overscan: 6 }).start,
    ).toBeGreaterThanOrEqual(0);
  });

  it('zooms between overview, the tree and one commit, and stops at each end', () => {
    expect(zoomStep('tree', 1)).toBe('detail');
    expect(zoomStep('tree', -1)).toBe('overview');
    expect(zoomStep('detail', 1)).toBe('detail');
    expect(zoomStep('overview', -1)).toBe('overview');
  });
});
