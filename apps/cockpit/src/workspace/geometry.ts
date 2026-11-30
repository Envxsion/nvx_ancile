/**
 * ------------------------------------------------------------------
 *  Title    |  Where each pane is, and which is next to which
 *  Ref      |  WS4 · Orca's pure focus functions (MIT, NOTICE.md), written afresh
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Turn a layout tree and a box into rectangles (one per
 *           |  pane, one per gutter), and answer the focus moves:
 *           |  the pane to the left, right, above or below; the next
 *           |  and previous in reading order; the one used last.
 *  How      |  Pure. A split shares its box less one gutter by its
 *           |  ratio, rounded to whole pixels so neighbours meet
 *           |  exactly. A directional neighbour lies wholly on that
 *           |  side and overlaps along the other axis; the nearest
 *           |  edge wins, then the larger overlap, then the closer
 *           |  centre.
 * ------------------------------------------------------------------
 */

import { isGroup, type LayoutNode, type Side, type SplitNode } from './tree';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Gutter {
  split: string;
  dir: SplitNode['dir'];
  ratio: number;
  pinned: boolean;
  /** The gutter itself. */
  rect: Rect;
  /** The box the split shares out, for turning a pointer position back into a ratio. */
  box: Rect;
}

export interface Placed {
  /** Each group's rectangle, by group id, in reading order. */
  groups: Map<string, Rect>;
  gutters: Gutter[];
}

/** Lay the tree out in `box`, with `gap` pixels between neighbours. */
export function place(root: LayoutNode, box: Rect, gap: number): Placed {
  const groups = new Map<string, Rect>();
  const gutters: Gutter[] = [];
  const walk = (n: LayoutNode, b: Rect) => {
    if (isGroup(n)) {
      groups.set(n.id, b);
      return;
    }
    const row = n.dir === 'row';
    const len = (row ? b.w : b.h) - gap;
    const first = Math.max(0, Math.round(len * n.ratio));
    const second = Math.max(0, len - first);
    const a: Rect = row ? { ...b, w: first } : { ...b, h: first };
    const g: Rect = row
      ? { x: b.x + first, y: b.y, w: gap, h: b.h }
      : { x: b.x, y: b.y + first, w: b.w, h: gap };
    const c: Rect = row
      ? { x: b.x + first + gap, y: b.y, w: second, h: b.h }
      : { x: b.x, y: b.y + first + gap, w: b.w, h: second };
    gutters.push({ split: n.id, dir: n.dir, ratio: n.ratio, pinned: !!n.pinned, rect: g, box: b });
    walk(n.a, a);
    walk(n.b, c);
  };
  walk(root, box);
  return { groups, gutters };
}

/** The ratio a gutter dragged to `at` (a pointer x for a row, y for a column, in the same space as `box`) gives. */
export function ratioAt(g: Pick<Gutter, 'dir' | 'box'>, at: number, gap: number): number {
  const start = g.dir === 'row' ? g.box.x : g.box.y;
  const len = (g.dir === 'row' ? g.box.w : g.box.h) - gap;
  return len > 0 ? (at - start - gap / 2) / len : 0.5;
}

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);

/** The pane on `dir` of pane `from`, or undefined at an edge. */
export function neighbour(rects: Map<string, Rect>, from: string, dir: Side): string | undefined {
  const r = rects.get(from);
  if (!r) return undefined;
  let best: { id: string; dist: number; over: number; centre: number } | undefined;
  for (const [id, c] of rects) {
    if (id === from) continue;
    const horizontal = dir === 'left' || dir === 'right';
    const dist =
      dir === 'left'
        ? r.x - (c.x + c.w)
        : dir === 'right'
          ? c.x - (r.x + r.w)
          : dir === 'up'
            ? r.y - (c.y + c.h)
            : c.y - (r.y + r.h);
    if (dist < -1) continue;
    const over = horizontal
      ? overlap(r.y, r.y + r.h, c.y, c.y + c.h)
      : overlap(r.x, r.x + r.w, c.x, c.x + c.w);
    if (over <= 0) continue;
    const centre = horizontal
      ? Math.abs(r.y + r.h / 2 - (c.y + c.h / 2))
      : Math.abs(r.x + r.w / 2 - (c.x + c.w / 2));
    if (
      !best ||
      dist < best.dist ||
      (dist === best.dist && (over > best.over || (over === best.over && centre < best.centre)))
    )
      best = { id, dist, over, centre };
  }
  return best?.id;
}

/** The next (`step` 1) or previous (-1) pane in reading order, going round. */
export function cycle(order: readonly string[], from: string, step: 1 | -1): string | undefined {
  if (!order.length) return undefined;
  const i = order.indexOf(from);
  if (i < 0) return order[0];
  return order[(i + step + order.length) % order.length];
}

/** The surface used before `current` that is still on screen (most recent first in `mru`). */
export function lastUsed(
  mru: readonly string[],
  current: string,
  present: (s: string) => boolean,
): string | undefined {
  return mru.find((s) => s !== current && present(s));
}

/** `mru` with `surface` moved to the front, at most `max` long. */
export function touch(mru: readonly string[], surface: string, max = 24): string[] {
  return [surface, ...mru.filter((s) => s !== surface)].slice(0, max);
}
