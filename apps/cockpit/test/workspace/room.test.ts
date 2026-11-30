/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: where panes are, focus, and room running out
 *  Ref      |  WS4, Tests (focus functions; room running out)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The rectangles add up, every focus move lands where a
 *           |  person expects, and when the window is too small the
 *           |  tiler stacks or folds instead of squeezing, holds
 *           |  every minimum, and says what it did.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { cycle, lastUsed, neighbour, place, ratioAt, touch } from '../../src/workspace/geometry';
import { actionsKey, display, fitToRoom, groupMin, describeFit as say } from '../../src/workspace/room';
import { labelOf, minimumOf, scaleFor } from '../../src/workspace/surfaces';
import {
  fold,
  groupOf,
  groupsOf,
  single,
  split,
  splitsOf,
  stackOn,
  surfacesOf,
  toggleMaximise,
  togglePin,
  VIEW,
  type WorkspaceLayout,
} from '../../src/workspace/tree';

const GAP = 6;
const HEAD = 32;
const box = (w: number, h = 800) => ({ x: 0, y: 0, w, h });
const minOf = (s: string) => minimumOf(s);
const opts = { gap: GAP, head: HEAD, minOf };

/** A 2 x 2 grid: view | sources over notes | terminal. */
function grid(): WorkspaceLayout {
  let l = split(single(), VIEW, 'right', 'panel:sources');
  l = split(l, VIEW, 'down', 'panel:notes');
  l = split(l, 'panel:sources', 'down', 'terminal');
  return l;
}

const idOf = (l: WorkspaceLayout, s: string) => groupOf(l.root, s)?.id as string;

describe('placing panes', () => {
  it('shares a box exactly, gutters included', () => {
    const l = split(single(), VIEW, 'right', 'panel:sources', 0.3);
    const { groups, gutters } = place(l.root, box(1006, 600), GAP);
    const a = groups.get(idOf(l, VIEW));
    const b = groups.get(idOf(l, 'panel:sources'));
    expect(a).toEqual({ x: 0, y: 0, w: 700, h: 600 });
    expect(b).toEqual({ x: 706, y: 0, w: 300, h: 600 });
    expect(gutters[0]?.rect).toEqual({ x: 700, y: 0, w: 6, h: 600 });
    // Dragging the gutter to x = 503 (its middle at 503) gives an even split.
    expect(ratioAt(gutters[0] as NonNullable<(typeof gutters)[0]>, 503, GAP)).toBeCloseTo(0.5);
  });
});

describe('focus moves', () => {
  const l = grid();
  const { groups } = place(l.root, box(1206, 806), GAP);
  const g = (s: string) => idOf(l, s);

  it('go left, right, up and down to the pane that is there', () => {
    expect(neighbour(groups, g(VIEW), 'right')).toBe(g('panel:sources'));
    expect(neighbour(groups, g(VIEW), 'down')).toBe(g('panel:notes'));
    expect(neighbour(groups, g('terminal'), 'left')).toBe(g('panel:notes'));
    expect(neighbour(groups, g('terminal'), 'up')).toBe(g('panel:sources'));
  });

  it('stop at an edge', () => {
    expect(neighbour(groups, g(VIEW), 'left')).toBeUndefined();
    expect(neighbour(groups, g(VIEW), 'up')).toBeUndefined();
    expect(neighbour(groups, 'nope', 'up')).toBeUndefined();
  });

  it('prefer the nearer and more overlapping pane', () => {
    // view on the left; on the right, sources above a much taller notes.
    let t = split(single(), VIEW, 'right', 'panel:sources');
    t = split(t, 'panel:sources', 'down', 'panel:notes', 0.8);
    const r = place(t.root, box(1006, 1006), GAP).groups;
    expect(neighbour(r, idOf(t, VIEW), 'right')).toBe(idOf(t, 'panel:notes'));
  });

  it('go round in reading order, and back to the one used last', () => {
    const order = groupsOf(l.root).map((x) => x.active);
    expect(order).toEqual([VIEW, 'panel:notes', 'panel:sources', 'terminal']);
    expect(cycle(order, 'terminal', 1)).toBe(VIEW);
    expect(cycle(order, VIEW, -1)).toBe('terminal');
    expect(cycle(order, 'gone', 1)).toBe(VIEW);
    expect(cycle([], VIEW, 1)).toBeUndefined();
    let mru = touch([], VIEW);
    mru = touch(mru, 'terminal');
    mru = touch(mru, 'panel:notes');
    expect(lastUsed(mru, 'panel:notes', () => true)).toBe('terminal');
    expect(lastUsed(mru, 'panel:notes', (s) => s !== 'terminal')).toBe(VIEW);
  });
});

describe('minimums', () => {
  it('scale with type size and density, and widen for touch', () => {
    expect(minimumOf('panel:sources')).toEqual({ w: 240, h: 200 });
    expect(scaleFor({ readSize: 20, density: 'spacious', touch: false })).toBeCloseTo(1.47, 1);
    expect(minimumOf('panel:sources', { readSize: 20, density: 'spacious', touch: false }).w).toBeGreaterThan(
      340,
    );
    expect(minimumOf('panel:sources', { readSize: 15, density: 'comfortable', touch: true }).w).toBe(280);
    expect(minimumOf('panel:sources', { readSize: 13, density: 'compact', touch: false }).w).toBeLessThan(
      240,
    );
  });
});

describe('room running out', () => {
  it('moves an unpinned split to keep each side at its minimum, saying nothing', () => {
    const l = split(single(), VIEW, 'right', 'panel:sources', 0.1);
    const r = fitToRoom(l, box(1000), opts);
    expect(r.actions).toEqual([]);
    const placed = place(r.layout.root, box(1000), GAP).groups;
    expect(placed.get(idOf(l, 'panel:sources'))?.w).toBeGreaterThanOrEqual(240);
  });

  it('leaves a pinned split where it is, and gives way another way', () => {
    const l = split(single(), VIEW, 'right', 'panel:sources', 0.9);
    expect(fitToRoom(l, box(1000), opts).actions).toEqual([]);
    const pinned = togglePin(l, splitsOf(l.root)[0]?.id as string);
    const r = fitToRoom(pinned, box(1000), opts);
    expect(r.actions).toEqual([{ kind: 'folded', surfaces: ['panel:sources'] }]);
  });

  it('gives way with the neighbour when the screen itself is short', () => {
    // The two panels take 0.7 of 700: the screen is left 208 px, under its 360.
    let l = split(single(), VIEW, 'right', 'panel:sources', 0.7);
    l = split(l, 'panel:sources', 'right', 'panel:notes', 0.5);
    const r = fitToRoom(l, box(700), opts);
    expect(r.actions).toEqual([{ kind: 'stacked', surfaces: ['panel:sources'], into: 'panel:notes' }]);
    expect(groupOf(r.layout.root, 'panel:notes')?.tabs).toEqual(['panel:notes', 'panel:sources']);
  });

  it('stacks a side pane as a tab when two side panes no longer fit', () => {
    let l = split(single(), VIEW, 'right', 'panel:sources', 0.4);
    l = split(l, 'panel:sources', 'down', 'panel:notes', 0.5);
    const r = fitToRoom(l, box(1000, 400), opts);
    expect(r.actions).toEqual([{ kind: 'stacked', surfaces: ['panel:notes'], into: 'panel:sources' }]);
    expect(say(r.actions, (s) => labelOf(s))).toBe('Stacked Notes as a tab: not enough room.');
  });

  it('folds a side pane into the bar when its only neighbour is the screen', () => {
    const l = split(single(), VIEW, 'right', 'panel:sources', 0.3);
    const r = fitToRoom(l, box(560), opts);
    expect(r.actions).toEqual([{ kind: 'folded', surfaces: ['panel:sources'] }]);
    expect(surfacesOf(r.layout.root)).toEqual([VIEW]);
    expect(say(r.actions, (s) => labelOf(s))).toBe('Folded Sources into the bar: not enough room.');
  });

  it('never draws a pane under its minimum, at any width', () => {
    const l = stackOn(grid(), 'panel:notes', 'panel:tree');
    for (const w of [380, 520, 640, 800, 1000, 1400, 2560]) {
      for (const h of [420, 640, 900]) {
        const r = fitToRoom(l, box(w, h), opts);
        const placed = place(r.layout.root, box(w, h), GAP).groups;
        const groups = groupsOf(r.layout.root);
        if (groups.length > 1)
          for (const g of groups) {
            const m = groupMin(g, opts);
            const rect = placed.get(g.id);
            expect(rect?.w).toBeGreaterThanOrEqual(m.w - 1);
            expect(rect?.h).toBeGreaterThanOrEqual(m.h - 1);
          }
        // Nothing is lost: what is not drawn is stacked or folded.
        const all = [...surfacesOf(r.layout.root), ...r.layout.folded.flatMap((f) => f.tabs)].sort();
        expect(all).toEqual([...surfacesOf(l.root)].sort());
      }
    }
  });

  it('keys the same squeeze the same way, so it is said once', () => {
    const l = split(single(), VIEW, 'right', 'panel:sources', 0.3);
    expect(actionsKey(fitToRoom(l, box(560), opts).actions)).toBe(
      actionsKey(fitToRoom(l, box(540), opts).actions),
    );
    expect(actionsKey([])).toBe('');
  });
});

describe('what the workspace draws', () => {
  const base = { box: box(1200), gap: GAP, head: HEAD, minOf };

  it('draws one pane with no head', () => {
    const d = display({ ...base, layout: single() });
    expect(d.heads).toBe(false);
    expect(d.placed.groups.size).toBe(1);
  });

  it('draws heads once there are two panes, or tabs', () => {
    expect(display({ ...base, layout: split(single(), VIEW, 'right', 'panel:sources') }).heads).toBe(true);
    expect(display({ ...base, layout: stackOn(single(), VIEW, 'panel:sources') }).heads).toBe(true);
  });

  it('leaves hidden surfaces out, and keeps the screen alone on a small screen', () => {
    const l = split(split(single(), VIEW, 'right', 'panel:sources'), VIEW, 'down', 'terminal');
    const d = display({ ...base, layout: l, hide: (s) => s === 'terminal' });
    expect([...d.placed.groups.keys()].length).toBe(2);
    const n = display({ ...base, layout: l, narrow: true });
    expect(surfacesOf(n.layout.root)).toEqual([VIEW]);
    expect(n.cards).toEqual([]);
  });

  it('shows one surface alone in a popped-out window', () => {
    // Whatever the main window hides (here: everything), the popped-out window shows its surface.
    const d = display({ ...base, layout: grid(), solo: 'usage', hide: () => true });
    expect(surfacesOf(d.layout.root)).toEqual(['usage']);
  });

  it('puts folded panes and the panes behind a maximised one in the bar', () => {
    const l = fold(
      split(split(single(), VIEW, 'right', 'panel:sources'), VIEW, 'down', 'usage'),
      'panel:sources',
    );
    const d = display({ ...base, layout: l });
    expect(d.cards).toEqual([{ tabs: ['panel:sources'], active: 'panel:sources', why: 'folded', index: 0 }]);
    const m = display({ ...base, layout: toggleMaximise(l, 'usage') });
    expect(surfacesOf(m.layout.root)).toEqual(['usage']);
    expect(m.cards.map((c) => c.why)).toEqual(['folded', 'maximised']);
    expect(m.offstage).toContain(VIEW);
  });

  it('puts a pane folded for room in the bar too', () => {
    const d = display({ ...base, box: box(560), layout: split(single(), VIEW, 'right', 'panel:sources') });
    expect(d.cards).toEqual([{ tabs: ['panel:sources'], active: 'panel:sources', why: 'room' }]);
    expect(d.actions).toHaveLength(1);
  });
});
