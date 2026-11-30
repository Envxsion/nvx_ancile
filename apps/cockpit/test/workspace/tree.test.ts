/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the layout tree
 *  Ref      |  WS4, Tests (the tree)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every operation and the rules it keeps: ratios in
 *           |  range, no empty groups, each surface once, one view.
 *           |  Serialise, and migrate from version 1.
 * ------------------------------------------------------------------
 */

import {
  migrateLayout,
  readLayoutFile,
  WORKSPACE_VERSION,
  WorkspaceLayout,
  WorkspaceState,
} from '@nvx/contracts/workspace';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LAYOUT, PRESETS } from '../../src/workspace/presets';
import {
  activate,
  adjacentGroup,
  check,
  close,
  dock,
  fold,
  freshPick,
  groupOf,
  groupsOf,
  has,
  type WorkspaceLayout as Layout,
  move,
  moveGroup,
  normalise,
  open,
  prune,
  replace,
  resizeBy,
  restore,
  setRatio,
  single,
  split,
  splitsOf,
  stackIntoNeighbour,
  stackOn,
  surfacesOf,
  swap,
  toggleMaximise,
  togglePin,
  unfold,
  unstack,
  VIEW,
} from '../../src/workspace/tree';

const sound = (l: Layout) => {
  expect(check(l)).toEqual([]);
  // Serialises and reads back to the same thing.
  const back = WorkspaceLayout.parse(JSON.parse(JSON.stringify(l)));
  expect(back).toEqual(l);
  return l;
};

/** view | sources, the start of most tests. */
const two = () => sound(split(single(), VIEW, 'right', 'panel:sources', 0.3));

describe('the layout tree', () => {
  it('starts with the screen alone', () => {
    const l = sound(single());
    expect(surfacesOf(l.root)).toEqual([VIEW]);
    expect(l.focus).toBe(VIEW);
  });

  it('splits on each side, with the new pane taking its share', () => {
    for (const side of ['left', 'right', 'up', 'down'] as const) {
      const l = sound(split(single(), VIEW, side, 'terminal', 0.3));
      const s = splitsOf(l.root)[0];
      expect(s?.dir).toBe(side === 'left' || side === 'right' ? 'row' : 'column');
      const first = side === 'left' || side === 'up';
      expect(s?.ratio).toBeCloseTo(first ? 0.3 : 0.7);
      expect(surfacesOf(l.root)).toEqual(first ? ['terminal', VIEW] : [VIEW, 'terminal']);
      expect(l.focus).toBe('terminal');
    }
  });

  it('does nothing when a pane is split with itself', () => {
    const l = single();
    expect(split(l, VIEW, 'right', VIEW)).toBe(l);
  });

  it('closes a tab, and an emptied pane folds its split away', () => {
    const l = two();
    const c = sound(close(l, 'panel:sources'));
    expect(groupsOf(c.root)).toHaveLength(1);
    expect(splitsOf(c.root)).toHaveLength(0);
    expect(c.focus).toBe(VIEW);
  });

  it('never closes the screen itself: it is the way out', () => {
    const l = two();
    expect(close(l, VIEW)).toBe(l);
  });

  it('moves focus to what took the closed tab’s place', () => {
    let l = stackOn(two(), 'panel:sources', 'panel:notes');
    l = activate(l, 'panel:notes');
    const c = sound(close(l, 'panel:notes'));
    expect(c.focus).toBe('panel:sources');
  });

  it('stacks as tabs and unstacks into a pane of its own', () => {
    let l = sound(stackOn(two(), 'panel:sources', 'panel:notes'));
    expect(groupOf(l.root, 'panel:sources')?.tabs).toEqual(['panel:sources', 'panel:notes']);
    expect(groupOf(l.root, 'panel:notes')?.active).toBe('panel:notes');
    l = sound(unstack(l, 'panel:notes', 'down'));
    expect(groupsOf(l.root)).toHaveLength(3);
    expect(groupOf(l.root, 'panel:notes')?.tabs).toEqual(['panel:notes']);
    // A pane of one tab has nothing to unstack.
    expect(unstack(l, 'panel:notes')).toBe(l);
  });

  it('moves a tab to another pane’s side, or onto it as a tab', () => {
    let l = sound(stackOn(two(), 'panel:sources', 'panel:notes'));
    l = sound(move(l, 'panel:notes', VIEW, 'left', 0.25));
    expect(surfacesOf(l.root)).toEqual(['panel:notes', VIEW, 'panel:sources']);
    l = sound(move(l, 'panel:notes', 'panel:sources', 'center'));
    expect(groupOf(l.root, 'panel:sources')?.tabs).toEqual(['panel:sources', 'panel:notes']);
    expect(move(l, VIEW, VIEW, 'left')).toBe(l);
  });

  it('moves a whole pane with all its tabs', () => {
    let l = sound(stackOn(two(), 'panel:sources', 'panel:notes'));
    l = sound(moveGroup(l, 'panel:notes', VIEW, 'left'));
    expect(surfacesOf(l.root)).toEqual(['panel:notes', 'panel:sources', VIEW]);
    expect(groupOf(l.root, 'panel:sources')?.tabs).toHaveLength(2);
    expect(groupOf(l.root, 'panel:sources')?.active).toBe('panel:notes');
  });

  it('swaps two panes, keeping the shape', () => {
    const l = two();
    const s = sound(swap(l, VIEW, 'panel:sources'));
    expect(surfacesOf(s.root)).toEqual(['panel:sources', VIEW]);
    expect(splitsOf(s.root)[0]?.ratio).toBe(splitsOf(l.root)[0]?.ratio);
    expect(swap(l, VIEW, VIEW)).toBe(l);
  });

  it('stacks a pane into its neighbour', () => {
    const l = sound(split(two(), 'panel:sources', 'down', 'panel:notes'));
    const s = sound(stackIntoNeighbour(l, 'panel:notes'));
    expect(groupOf(s.root, 'panel:sources')?.tabs).toEqual(['panel:sources', 'panel:notes']);
  });

  it('docks at an edge of the whole workspace', () => {
    let l = sound(split(two(), VIEW, 'down', 'panel:notes'));
    l = sound(dock(l, 'terminal', 'down', 0.3));
    const root = l.root;
    expect(root.kind).toBe('split');
    if (root.kind === 'split') {
      expect(root.dir).toBe('column');
      expect(root.b.kind === 'group' && root.b.tabs).toEqual(['terminal']);
    }
    // A pane alone has nothing to dock beside.
    const one = single();
    expect(dock(one, VIEW, 'left')).toBe(one);
  });

  it('maximises a pane and restores the rest', () => {
    const l = two();
    const m = sound(toggleMaximise(l, 'panel:sources'));
    expect(m.maximised).toBe('panel:sources');
    expect(sound(toggleMaximise(m, 'panel:sources')).maximised).toBeNull();
    expect(sound(restore(m)).maximised).toBeNull();
    // One pane alone has nothing to maximise over.
    const one = single();
    expect(toggleMaximise(one, VIEW)).toBe(one);
  });

  it('resizes by a step along the nearest split, and keeps ratios in range', () => {
    const l = two();
    const bigger = sound(resizeBy(l, 'panel:sources', 0.05));
    expect(splitsOf(bigger.root)[0]?.ratio).toBeCloseTo(0.65);
    let edge = l;
    for (let i = 0; i < 40; i++) edge = resizeBy(edge, 'panel:sources', 0.1);
    sound(edge);
    expect(splitsOf(edge.root)[0]?.ratio).toBe(0.05);
    expect(resizeBy(single(), VIEW, 0.1).root).toEqual(single().root);
  });

  it('pins and unpins a split, and sets a ratio', () => {
    const l = two();
    const id = splitsOf(l.root)[0]?.id as string;
    const p = sound(togglePin(l, id));
    expect(splitsOf(p.root)[0]?.pinned).toBe(true);
    expect(splitsOf(sound(togglePin(p, id)).root)[0]?.pinned).toBeUndefined();
    expect(splitsOf(sound(setRatio(l, id, 2)).root)[0]?.ratio).toBe(0.95);
  });

  it('folds a pane into the bar and unfolds it back to its place', () => {
    const l = two();
    const f = sound(fold(l, 'panel:sources'));
    expect(surfacesOf(f.root)).toEqual([VIEW]);
    expect(f.folded).toEqual([
      { tabs: ['panel:sources'], active: 'panel:sources', near: VIEW, side: 'right' },
    ]);
    expect(has(f, 'panel:sources')).toBe(true);
    const u = sound(unfold(f, 0));
    expect(surfacesOf(u.root)).toEqual([VIEW, 'panel:sources']);
    expect(u.folded).toEqual([]);
    // The screen's own pane never folds.
    expect(fold(l, VIEW)).toBe(l);
  });

  it('opens each kind of surface where it belongs', () => {
    let l = single();
    l = sound(open(l, 'panel:sources'));
    l = sound(open(l, 'panel:notes'));
    expect(groupOf(l.root, 'panel:notes')?.tabs).toEqual(['panel:sources', 'panel:notes']);
    l = sound(open(l, 'terminal'));
    expect(l.root.kind === 'split' && l.root.dir).toBe('column');
    l = sound(open(l, 'thread:abc'));
    expect(surfacesOf(l.root).indexOf('thread:abc')).toBe(surfacesOf(l.root).indexOf(VIEW) + 1);
    l = sound(open(fold(l, 'panel:notes'), 'panel:notes'));
    expect(l.folded).toEqual([]);
    expect(l.focus).toBe('panel:notes');
  });

  it('turns a pick pane into what was picked', () => {
    let l = single();
    const pick = freshPick(l);
    l = sound(split(l, VIEW, 'right', pick));
    expect(freshPick(l)).toBe('pick:2');
    l = sound(replace(l, pick, 'usage'));
    expect(surfacesOf(l.root)).toEqual([VIEW, 'usage']);
  });

  it('prunes hidden surfaces for drawing without touching the saved layout', () => {
    const l = sound(open(open(two(), 'terminal'), 'panel:notes'));
    const p = prune(l, (s) => s.startsWith('panel:'));
    sound(p);
    expect(surfacesOf(p.root)).toEqual([VIEW, 'terminal']);
    expect(surfacesOf(l.root)).toContain('panel:sources');
    expect(prune(l, () => false)).toBe(l);
  });

  it('finds the pane across a split', () => {
    const l = split(two(), 'panel:sources', 'down', 'panel:notes');
    const g = groupOf(l.root, VIEW)?.id as string;
    expect(adjacentGroup(l.root, g)?.active).toBe('panel:sources');
  });
});

describe('the rules (normalise)', () => {
  it('mends a broken layout: duplicates, empty groups, a missing view, bad ratios and ids', () => {
    const broken = {
      version: WORKSPACE_VERSION,
      root: {
        kind: 'split',
        id: 's1',
        dir: 'row',
        ratio: 7,
        a: { kind: 'group', id: 'g1', tabs: ['panel:sources', 'panel:sources'], active: 'usage' },
        b: { kind: 'group', id: 'g1', tabs: ['panel:sources'], active: 'panel:sources' },
      },
      focus: 'terminal',
      maximised: 'terminal',
      folded: [{ tabs: ['view', 'panel:sources'], active: 'view', near: null, side: 'left' }],
    } as unknown as Layout;
    const l = normalise(broken);
    expect(check(l)).toEqual([]);
    expect(surfacesOf(l.root).sort()).toEqual(['panel:sources', VIEW].sort());
    expect(l.focus).toBe(VIEW);
    expect(l.maximised).toBeNull();
    expect(l.folded).toEqual([]);
  });

  it('says what is wrong', () => {
    const bad = {
      version: WORKSPACE_VERSION,
      root: { kind: 'group', id: 'g1', tabs: ['usage'], active: 'terminal' },
      focus: 'terminal',
      maximised: null,
      folded: [],
      windows: [],
    } as unknown as Layout;
    expect(check(bad)).toEqual(
      expect.arrayContaining([
        'g1: its active tab is not one of its tabs',
        'the view is not placed',
        'focus terminal is not placed',
      ]),
    );
  });

  it('leaves a sound layout as the same object', () => {
    const l = two();
    expect(normalise(l)).toBe(l);
  });
});

describe('saving and migrating', () => {
  it('migrates version 1 (the shell before the tiler) to the same arrangement', () => {
    const l = migrateLayout({ version: 1, drawer: { width: 432, tab: 'notes' }, terminal: { height: 258 } });
    expect(l).not.toBeNull();
    sound(l as Layout);
    expect(surfacesOf((l as Layout).root)).toEqual([
      VIEW,
      'panel:sources',
      'panel:notes',
      'panel:tree',
      'panel:evidence',
      'terminal',
    ]);
    expect(groupOf((l as Layout).root, 'panel:notes')?.active).toBe('panel:notes');
    const [outer, inner] = splitsOf((l as Layout).root);
    expect(outer?.ratio).toBeCloseTo(0.7);
    expect(inner?.ratio).toBeCloseTo(0.632);
    expect(migrateLayout({ version: 1 })).toEqual(DEFAULT_LAYOUT);
  });

  it('refuses what is not a layout', () => {
    expect(migrateLayout(null)).toBeNull();
    expect(migrateLayout({ version: 4 })).toBeNull();
    expect(migrateLayout({ version: 3 })).toBeNull();
    expect(migrateLayout({ version: 2, root: { kind: 'group' } })).toBeNull();
  });

  it('reads an exported file, and says why one cannot be read', () => {
    const file = JSON.stringify({ kind: 'nvx-ancile-layout', version: 2, name: 'Mine', layout: two() });
    expect(readLayoutFile(file)).toMatchObject({ ok: true, name: 'Mine' });
    expect(readLayoutFile('not json')).toEqual({ ok: false, code: 'workspace.import_invalid' });
    expect(
      readLayoutFile(JSON.stringify({ kind: 'nvx-ancile-layout', version: 9, name: 'x', layout: {} })),
    ).toEqual({
      ok: false,
      code: 'workspace.import_too_new',
    });
    expect(
      readLayoutFile(
        JSON.stringify({ kind: 'nvx-ancile-layout', version: 1, name: 'Old', layout: { version: 1 } }),
      ),
    ).toMatchObject({ ok: true, name: 'Old' });
  });

  it('keeps the saved state in one schema', () => {
    const s = WorkspaceState.parse({ version: 2, at: 1, current: two() });
    expect(s.saved).toEqual([]);
    expect(s.notebooks).toEqual({});
  });

  it('has sound presets', () => {
    for (const p of PRESETS) sound(p.layout);
    sound(DEFAULT_LAYOUT);
  });
});
