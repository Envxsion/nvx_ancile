/**
 * ------------------------------------------------------------------
 *  Title    |  Picking up a tab or a pane
 *  Ref      |  WS4 · D11 (Lift and settle)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Drag a tab, or a pane by its head, to a new place,
 *           |  with the places it can land drawn while it is held.
 *  How      |  A chunk of its own, loaded once the workspace has more
 *           |  than one pane (or a pointer comes near a head). Each
 *           |  tab and head is bound to aperture's liftDrag: a fine
 *           |  pointer lifts after 4 px, touch and pen after a still
 *           |  hold, so scrolling still works. While it is held the
 *           |  target under the pointer goes to the store, which the
 *           |  drag layer draws. On the drop it settles into the
 *           |  target's corner and the move is made (`land`); Esc
 *           |  sends it home along the way it came. Reduced motion
 *           |  and Performance: liftDrag lands it with no travel.
 * ------------------------------------------------------------------
 */

import { liftDrag } from '@nvx/aperture';
import type { Rect } from './geometry';
import { type DragTarget, useWorkspace } from './store';
import { targetAt, type ZonePane } from './zones';

export interface DragBinding {
  surface: string;
  whole: boolean;
  /** The workspace element. */
  ws: () => HTMLElement | null;
  /** The panes on screen now, in the workspace's own pixels. */
  panes: () => ZonePane[];
  label: (surface: string) => string;
  commit: (target: DragTarget) => void;
}

/** The pointer in the workspace's own pixels (the page may be zoomed). */
function local(
  ws: HTMLElement,
  x: number,
  y: number,
): { x: number; y: number; frame: DOMRect; zoom: number } {
  const frame = ws.getBoundingClientRect();
  const zoom = ws.clientWidth > 0 ? frame.width / ws.clientWidth : 1;
  return { x: (x - frame.left) / zoom, y: (y - frame.top) / zoom, frame, zoom };
}

/** Bind a tab or a head; returns what unbinds it. */
export function bindDrag(el: HTMLElement, b: DragBinding): () => void {
  let last: DragTarget | null = null;
  const find = (x: number, y: number): DragTarget | null => {
    const ws = b.ws();
    if (!ws) return null;
    const p = local(ws, x, y);
    const box: Rect = { x: 0, y: 0, w: ws.clientWidth, h: ws.clientHeight };
    return targetAt(b.panes(), box, p, b.surface, b.whole, b.label);
  };
  const d = liftDrag(el, {
    onLift: () => {
      last = null;
      useWorkspace.setState({ drag: { surface: b.surface, whole: b.whole, targets: [], hot: -1 } });
      document.documentElement.dataset.tiling = '';
    },
    onMove: (e) => {
      const t = find(e.x, e.y);
      if (t?.label === last?.label && t?.kind === last?.kind) return;
      last = t;
      useWorkspace.setState({
        drag: { surface: b.surface, whole: b.whole, targets: t ? [t] : [], hot: t ? 0 : -1 },
      });
    },
    onDrop: (e) => {
      last = find(e.x, e.y);
      const ws = b.ws();
      if (!last || !ws) return null;
      const p = local(ws, 0, 0);
      // It settles at the corner of where it lands, at its own size.
      return {
        left: p.frame.left + (last.rect.x + 8) * p.zoom,
        top: p.frame.top + (last.rect.y + 6) * p.zoom,
        width: e.box.width,
        height: e.box.height,
      };
    },
    onSettle: ({ cancelled }) => {
      useWorkspace.setState({ drag: null });
      delete document.documentElement.dataset.tiling;
      if (!cancelled && last) b.commit(last);
      last = null;
    },
  });
  return () => d.destroy();
}
