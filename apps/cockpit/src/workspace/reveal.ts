/**
 * ------------------------------------------------------------------
 *  Title    |  Resize: content drawn out from under the moving edge
 *  Ref      |  PX1 · DESIGN §13.14 · WS4a (gutters)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  While a gutter is held, the panes either side of it
 *           |  change size on every pixel. Without this their content
 *           |  lays itself out again on every one of them, and text
 *           |  re-wraps in jumps. With it the content keeps the size
 *           |  it had when the gutter was taken, fixed to the edge
 *           |  that does not move, and the moving edge covers or
 *           |  uncovers it, like a drawer. On release the content
 *           |  lays out once, at the new size.
 *  How      |  beginReveal() marks the surfaces beside the gutter
 *           |  (data-reveal = axis-anchor) and sets their frozen size;
 *           |  workspace.css holds the content at that size while
 *           |  html[data-resizing] is set. endReveal() clears them.
 *           |  revealOf() is the pure part: which side a surface is on.
 *  Note     |  Nothing is animated and no layout is read per move, so
 *           |  the frame cost is lower than before, not higher. The
 *           |  same at every graphics level and under Reduced motion.
 * ------------------------------------------------------------------
 */

import type { Gutter, Rect } from './geometry';

export interface Reveal {
  axis: 'x' | 'y';
  /** Which edge of the surface stays put: its start (left, top) or its end (right, bottom). */
  anchor: 'start' | 'end';
}

const EPS = 1.5;
const inside = (r: Rect, box: Rect): boolean =>
  r.x >= box.x - EPS &&
  r.y >= box.y - EPS &&
  r.x + r.w <= box.x + box.w + EPS &&
  r.y + r.h <= box.y + box.h + EPS;

/**
 * How a surface at `r` is held while `g` moves: null when it is not in the box the gutter shares out.
 * Left of (or above) the gutter the surface's start edge stays put; right of (or below) it, the end edge does.
 */
export function revealOf(r: Rect, g: Pick<Gutter, 'dir' | 'rect' | 'box'>): Reveal | null {
  if (!inside(r, g.box)) return null;
  if (g.dir === 'row') {
    if (r.x + r.w <= g.rect.x + EPS) return { axis: 'x', anchor: 'start' };
    if (r.x >= g.rect.x + g.rect.w - EPS) return { axis: 'x', anchor: 'end' };
    return null;
  }
  if (r.y + r.h <= g.rect.y + EPS) return { axis: 'y', anchor: 'start' };
  if (r.y >= g.rect.y + g.rect.h - EPS) return { axis: 'y', anchor: 'end' };
  return null;
}

/** Hold the content of every surface beside the gutter at the size it has now. */
export function beginReveal(ws: HTMLElement, g: Gutter): void {
  for (const el of ws.querySelectorAll<HTMLElement>('.ws-surface[data-framed]')) {
    const t = el.style.transform.match(/translate\(\s*(-?[\d.]+)px,\s*(-?[\d.]+)px\)/);
    if (!t) continue;
    const r: Rect = { x: Number(t[1]), y: Number(t[2]), w: el.offsetWidth, h: el.offsetHeight };
    const how = revealOf(r, g);
    if (!how) continue;
    el.dataset.reveal = `${how.axis}-${how.anchor}`;
    if (how.axis === 'x') el.style.setProperty('--ws-fw', `${r.w}px`);
    else el.style.setProperty('--ws-fh', `${r.h}px`);
  }
}

/** Let go: the content lays out once, at the new size. */
export function endReveal(ws: HTMLElement | null): void {
  if (!ws) return;
  for (const el of ws.querySelectorAll<HTMLElement>('.ws-surface[data-reveal]')) {
    delete el.dataset.reveal;
    el.style.removeProperty('--ws-fw');
    el.style.removeProperty('--ws-fh');
  }
}
