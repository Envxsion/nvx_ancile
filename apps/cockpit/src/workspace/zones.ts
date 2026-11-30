/**
 * ------------------------------------------------------------------
 *  Title    |  Where a dragged pane can land
 *  Ref      |  WS4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Given the panes on screen and the pointer, the one
 *           |  place a drop would land: beside a pane (left, right,
 *           |  above, below), on it as a tab, docked at an edge of the
 *           |  workspace, or folded into the bar; with the outline to
 *           |  draw and its words.
 *  How      |  Pure. Near an edge of the workspace (16 px) docks at
 *           |  that edge. Inside a pane, the side the pointer is
 *           |  nearest wins when it is within 28% of that side;
 *           |  nearer the middle it stacks. Below the workspace (the
 *           |  bar) folds.
 * ------------------------------------------------------------------
 */

import type { Rect } from './geometry';
import type { DragTarget } from './store';
import type { Side } from './tree';

export interface ZonePane {
  /** The pane's group id, its active surface, every tab in it, and where it is. */
  id: string;
  active: string;
  tabs: readonly string[];
  rect: Rect;
}

export const EDGE_PX = 16;
const SIDE_SHARE = 0.28;

const SIDE_WORDS: Record<Side, string> = { left: 'Left of', right: 'Right of', up: 'Above', down: 'Below' };
const EDGE_WORDS: Record<Side, string> = {
  left: 'Dock at the left',
  right: 'Dock at the right',
  up: 'Dock at the top',
  down: 'Dock at the bottom',
};

function half(r: Rect, side: Side): Rect {
  switch (side) {
    case 'left':
      return { ...r, w: Math.round(r.w / 2) };
    case 'right':
      return { ...r, x: r.x + Math.round(r.w / 2), w: r.w - Math.round(r.w / 2) };
    case 'up':
      return { ...r, h: Math.round(r.h / 2) };
    default:
      return { ...r, y: r.y + Math.round(r.h / 2), h: r.h - Math.round(r.h / 2) };
  }
}

/**
 * The target under point `p` (workspace pixels) for `surface`, dragged alone or (`whole`) with its pane.
 * `label` names a surface. Null: nowhere to land, so it goes home.
 */
export function targetAt(
  panes: readonly ZonePane[],
  ws: Rect,
  p: { x: number; y: number },
  surface: string,
  whole: boolean,
  label: (s: string) => string,
): DragTarget | null {
  const own = panes.find((g) => g.tabs.includes(surface));
  // The screen's own pane never folds: it is the way out.
  const carries = whole ? (own?.tabs ?? [surface]) : [surface];
  if (p.y > ws.y + ws.h)
    return carries.includes('view')
      ? null
      : { kind: 'fold', rect: { ...ws, y: ws.y + ws.h - 4, h: 4 }, label: 'Fold into the bar' };
  if (p.x < ws.x || p.x > ws.x + ws.w || p.y < ws.y) return null;
  const alone = panes.length < 2 && (own?.tabs.length ?? 0) < 2;
  const edges: [Side, number][] = [
    ['left', p.x - ws.x],
    ['right', ws.x + ws.w - p.x],
    ['up', p.y - ws.y],
    ['down', ws.y + ws.h - p.y],
  ];
  const [edge, d] = edges.reduce((a, b) => (b[1] < a[1] ? b : a));
  if (d <= EDGE_PX && !alone) {
    const share = edge === 'left' || edge === 'right' ? 0.28 : 0.32;
    const r: Rect =
      edge === 'left'
        ? { ...ws, w: Math.round(ws.w * share) }
        : edge === 'right'
          ? { ...ws, x: ws.x + ws.w - Math.round(ws.w * share), w: Math.round(ws.w * share) }
          : edge === 'up'
            ? { ...ws, h: Math.round(ws.h * share) }
            : { ...ws, y: ws.y + ws.h - Math.round(ws.h * share), h: Math.round(ws.h * share) };
    return { kind: 'dock', side: edge, rect: r, label: EDGE_WORDS[edge] };
  }
  const pane = panes.find(
    (g) => p.x >= g.rect.x && p.x <= g.rect.x + g.rect.w && p.y >= g.rect.y && p.y <= g.rect.y + g.rect.h,
  );
  if (!pane) return null;
  const mine = pane.tabs.includes(surface);
  // A pane cannot land beside or on itself; a tab can leave its own pane for a side of it.
  if (mine && (whole || pane.tabs.length < 2)) return null;
  const fx = (p.x - pane.rect.x) / Math.max(1, pane.rect.w);
  const fy = (p.y - pane.rect.y) / Math.max(1, pane.rect.h);
  const sides: [Side, number][] = [
    ['left', fx],
    ['right', 1 - fx],
    ['up', fy],
    ['down', 1 - fy],
  ];
  const [side, near] = sides.reduce((a, b) => (b[1] < a[1] ? b : a));
  const target = mine ? (pane.tabs.find((t) => t !== surface) as string) : pane.active;
  if (near < SIDE_SHARE)
    return {
      kind: 'split',
      target,
      side,
      rect: half(pane.rect, side),
      label: `${SIDE_WORDS[side]} ${label(pane.active)}`,
    };
  if (mine) return null;
  return { kind: 'stack', target, rect: pane.rect, label: 'Stack as a tab' };
}
