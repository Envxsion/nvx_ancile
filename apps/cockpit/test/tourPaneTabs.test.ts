/**
 * SW2: the tours "Notes as files" and "Repo workspace" light the drawer's Notes and Repo tabs by name. The workspace's
 * pane tabs replaced that strip, and nothing carried the names, so those steps said "not on this screen" (found by
 * the sweep's tours test, which presses every step in the running app).
 */
import { describe, expect, it } from 'vitest';
import { TOURS } from '../src/help/tours';
import { tourTargetOf } from '../src/workspace/surfaces';

describe('pane tabs and tour targets', () => {
  it('the Notes and Repo panes carry the names the tours point at', () => {
    expect(tourTargetOf('panel:notes')).toBe('drawer-notes');
    expect(tourTargetOf('panel:repo')).toBe('drawer-repo');
    expect(tourTargetOf('panel:sources')).toBeUndefined();
  });
  it('every drawer-* target a tour names is one a pane tab carries', () => {
    const named = new Set<string>();
    for (const t of Object.values(TOURS))
      for (const s of t.steps) {
        const targets = ([] as string[]).concat((s.target as string | string[] | undefined) ?? []);
        for (const x of targets) if (x.startsWith('drawer-')) named.add(x);
      }
    const carried = new Set(['panel:notes', 'panel:repo'].map((p) => tourTargetOf(p)));
    for (const n of named) expect(carried.has(n), `${n} is carried by a pane tab`).toBe(true);
  });
});
