/**
 * ------------------------------------------------------------------
 *  Title    |  Moving and sizing a window by pointer
 *  Ref      |  WS5a ( items 2 and 3) · D11 (Lift and settle) · drag.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Drag a window by its head, resize it from an edge or
 *           |  a corner, with the place it will land drawn while it
 *           |  is held, and the move made as one undo step.
 *  How      |  A chunk of its own, loaded with the window chrome. The
 *           |  window follows the pointer (clamped: its head stays in
 *           |  the room). The landing place is the real one: a snap
 *           |  zone under the pointer (snap.ts), else the edges of other
 *           |  windows within 8 px, else none; with Shift held the
 *           |  tiler's own drop targets show instead, and a drop tiles
 *           |  the window back (zones.ts, moves.ts). The live rectangle
 *           |  is held in `useWinLive`, not in the layout, so a drag
 *           |  writes nothing until the drop. Esc puts it back. On the
 *           |  drop the layout changes once and the workspace's own
 *           |  change-of-layout motion settles it on the spring
 *           |  (workspace.css); reduced motion and Performance: at once.
 *  Note     |  `resizedRect` is pure and tested.
 * ------------------------------------------------------------------
 */

import type { Rect } from './geometry';
import { land } from './moves';
import { type Guide, magnet, type Sides, SNAP_WORDS, snapAt } from './snap';
import { change, type DragTarget, say, useWorkspace } from './store';
import type { Size } from './surfaces';
import { useWinLive } from './windowLive';
import { clampRect, setRect, type WindowEnv, windowMin } from './windows';
import { targetAt, type ZonePane } from './zones';

export type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export const EDGES: readonly Edge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

/** `r0` with the edges `edge` names moved by (`dx`, `dy`): never under `min`, never past the room. */
export function resizedRect(r0: Rect, edge: Edge, dx: number, dy: number, min: Size, room: Rect): Rect {
  let { x, y, w, h } = r0;
  if (edge.includes('e')) w = r0.w + dx;
  if (edge.includes('s')) h = r0.h + dy;
  if (edge.includes('w')) {
    w = r0.w - dx;
    x = r0.x + dx;
  }
  if (edge.includes('n')) {
    h = r0.h - dy;
    y = r0.y + dy;
  }
  // The edge being dragged stops at the minimum; the opposite edge stays.
  if (w < min.w) {
    if (edge.includes('w')) x = r0.x + r0.w - min.w;
    w = min.w;
  }
  if (h < min.h) {
    if (edge.includes('n')) y = r0.y + r0.h - min.h;
    h = min.h;
  }
  if (edge.includes('w') && x < room.x) {
    w += x - room.x;
    x = room.x;
  }
  if (edge.includes('n') && y < room.y) {
    h += y - room.y;
    y = room.y;
  }
  if (edge.includes('e') && x + w > room.x + room.w) w = room.x + room.w - x;
  if (edge.includes('s') && y + h > room.y + room.h) h = room.y + room.h - y;
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

const sidesOf = (edge: Edge): Sides => ({
  left: edge.includes('w'),
  right: edge.includes('e'),
  top: edge.includes('n'),
  bottom: edge.includes('s'),
});

export interface WinGesture {
  surface: string;
  ws: () => HTMLElement | null;
  /** Where the window is drawn now. */
  rect: () => Rect;
  env: () => WindowEnv;
  /** The other windows that are shown, for their edges. */
  others: () => Rect[];
  /** The tiles, for tiling back with Shift held. */
  panes: () => ZonePane[];
  label: (surface: string) => string;
}

/** The pointer in the workspace's own pixels (the page may be zoomed). */
function frameOf(ws: HTMLElement) {
  const frame = ws.getBoundingClientRect();
  const zoom = ws.clientWidth > 0 ? frame.width / ws.clientWidth : 1;
  return { to: (x: number, y: number) => ({ x: (x - frame.left) / zoom, y: (y - frame.top) / zoom }), zoom };
}

const SLOP = 4;

/** The outline the landing place is drawn with: the workspace's own drag layer (DragLayer.tsx). */
function show(surface: string, targets: DragTarget[], tile: boolean): void {
  useWorkspace.setState({
    drag: { surface, whole: false, targets, hot: targets.length ? 0 : -1, window: { tile } },
  });
}

function finish(): void {
  useWinLive.setState({ live: null });
  useWorkspace.setState({ drag: null });
  delete document.documentElement.dataset.tiling;
}

/**
 * Start moving a window from a press on its head. Returns nothing: it listens on the element that was
 * pressed, which holds the pointer until the drop or Esc.
 */
export function startMove(e: PointerEvent, el: HTMLElement, g: WinGesture): void {
  const ws = g.ws();
  if (!ws || e.button !== 0) return;
  const { to, zoom } = frameOf(ws);
  const start = g.rect();
  const sx = e.clientX;
  const sy = e.clientY;
  let began = false;
  let result: {
    rect: Rect;
    snap?: { rect: Rect; words: string; label: string };
    tile?: DragTarget;
  } = { rect: start };
  el.setPointerCapture(e.pointerId);

  const move = (ev: PointerEvent) => {
    const dx = (ev.clientX - sx) / zoom;
    const dy = (ev.clientY - sy) / zoom;
    if (!began && Math.hypot(dx, dy) < SLOP) return;
    began = true;
    document.documentElement.dataset.tiling = '';
    const env = g.env();
    const live = clampRect({ ...start, x: start.x + dx, y: start.y + dy }, g.surface, env);
    const p = to(ev.clientX, ev.clientY);
    let preview: Rect | null = null;
    let guides: Guide[] = [];
    result = { rect: live };
    if (ev.shiftKey) {
      const t = targetAt(g.panes(), env.room, p, g.surface, false, g.label);
      if (t && t.kind !== 'fold') {
        result = { rect: live, tile: t };
        show(g.surface, [t], true);
      } else show(g.surface, [], true);
    } else {
      const snap = snapAt(env.room, p);
      if (snap) {
        preview = clampRect(snap.rect, g.surface, env);
        result = {
          rect: live,
          snap: {
            rect: preview,
            words: `snapped to ${SNAP_WORDS[snap.shape]}`,
            label: `Snap to ${SNAP_WORDS[snap.shape]}`,
          },
        };
      } else {
        const m = magnet(
          live,
          g.others(),
          env.room,
          { left: true, right: true, top: true, bottom: true },
          true,
        );
        guides = m.guides;
        if (m.guides.length) {
          preview = clampRect(m.rect, g.surface, env);
          result = { rect: live, snap: { rect: preview, words: 'moved', label: 'Line up with the edge' } };
        }
      }
      show(
        g.surface,
        preview ? [{ kind: 'snap', rect: preview, label: result.snap?.label ?? '' }] : [],
        false,
      );
    }
    useWinLive.setState({ live: { surface: g.surface, rect: live, guides } });
  };

  const end = (cancelled: boolean) => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('lostpointercapture', lost);
    window.removeEventListener('keydown', key, true);
    const done = began && !cancelled;
    const r = result;
    finish();
    if (!done) return;
    const env = g.env();
    const name = g.label(g.surface);
    if (r.tile) {
      const tile = r.tile;
      change((l) => land(l, g.surface, false, tile, g.label).layout, { say: `${name} is back in the tiles` });
    } else {
      const target = r.snap?.rect ?? r.rect;
      change((l) => setRect(l, g.surface, target, env), {
        say:
          r.snap?.words === undefined || r.snap.words === 'moved'
            ? `${name} moved`
            : `${name} ${r.snap.words}`,
      });
    }
  };
  const up = () => end(false);
  const lost = () => end(true);
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape') return;
    ev.stopPropagation();
    ev.preventDefault();
    end(true);
    say(`${g.label(g.surface)} stays where it was`);
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up, { once: true });
  el.addEventListener('lostpointercapture', lost, { once: true });
  window.addEventListener('keydown', key, true);
}

/** Start sizing a window from a press on an edge or a corner. */
export function startResize(e: PointerEvent, el: HTMLElement, edge: Edge, g: WinGesture): void {
  const ws = g.ws();
  if (!ws || e.button !== 0) return;
  e.stopPropagation();
  const { zoom } = frameOf(ws);
  const start = g.rect();
  const sx = e.clientX;
  const sy = e.clientY;
  let began = false;
  let latest: Rect = start;
  el.setPointerCapture(e.pointerId);
  document.documentElement.dataset.resizing = '';

  const move = (ev: PointerEvent) => {
    const dx = (ev.clientX - sx) / zoom;
    const dy = (ev.clientY - sy) / zoom;
    if (!began && Math.hypot(dx, dy) < 2) return;
    began = true;
    const env = g.env();
    const raw = resizedRect(start, edge, dx, dy, windowMin(g.surface, env), env.room);
    const m = magnet(raw, g.others(), env.room, sidesOf(edge), false);
    latest = resizedRect(m.rect, edge, 0, 0, windowMin(g.surface, env), env.room);
    useWinLive.setState({ live: { surface: g.surface, rect: latest, guides: m.guides } });
  };
  const end = (cancelled: boolean) => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('lostpointercapture', lost);
    window.removeEventListener('keydown', key, true);
    delete document.documentElement.dataset.resizing;
    const done = began && !cancelled;
    const r = latest;
    useWinLive.setState({ live: null });
    if (done) {
      const env = g.env();
      change((l) => setRect(l, g.surface, r, env), { say: `${g.label(g.surface)} resized` });
    }
  };
  const up = () => end(false);
  const lost = () => end(true);
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape') return;
    ev.stopPropagation();
    ev.preventDefault();
    end(true);
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up, { once: true });
  el.addEventListener('lostpointercapture', lost, { once: true });
  window.addEventListener('keydown', key, true);
}
