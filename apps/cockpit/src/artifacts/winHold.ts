/**
 * ------------------------------------------------------------------
 *  Title    |  Artifact windows: holding a window
 *  Ref      |  docs/artifacts.md (Windows)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Moving and resizing a window by pointer (mouse, pen,
 *           |  touch) and by key, kept out of the window's drawing.
 *           |  A hold by the head moves a floating window, or pulls a
 *           |  docked one out; an edge or corner resizes it; a dock's
 *           |  inner edge sets the dock's size. Held at the room's edge
 *           |  a window offers a dock (or the whole room at the top).
 *  How      |  Pointer capture on the element held, so the hold goes on
 *           |  over a sandboxed frame; the window also draws a clear
 *           |  shield over its frame while held, for the windows the
 *           |  pointer crosses. Positions are measured in the room's own
 *           |  pixels: the page may be zoomed (--ui-zoom), so the ratio
 *           |  of what is drawn to what is laid out turns a pointer's
 *           |  distance back into the room's. The context engine is told
 *           |  a hold is on, so the layout does not change under it.
 *           |  Keys: arrows move 16 px (Shift 64); Alt with the arrows
 *           |  sizes from the bottom right; on a dock the arrows along
 *           |  its axis size it. Esc puts a hold back where it began.
 *  Note     |  The store is written on every move (the room's pixels
 *           |  only) and the placement is remembered once, at the end.
 * ------------------------------------------------------------------
 */

import { type KeyboardEvent, type PointerEvent as RPointerEvent, useEffect, useRef, useState } from 'react';
import { contextEngine } from '../runtime/context';
import { useArtifacts } from './store';
import {
  BIG,
  clampRect,
  type Direction,
  type DockEdge,
  defaultDock,
  dockSize,
  type Handle,
  initialSize,
  MIN,
  moveBy,
  type Offer,
  offerAt,
  type Rect,
  resizeByKey,
  resizeFrom,
  STEP,
  snapToEdges,
} from './winGeometry';
import { edgeOf, isDock, type WindowState } from './winModel';

/** A press that moves less than this is a click, not a hold (more for a finger: it is not still). */
const SLOP = { mouse: 4, touch: 9 } as const;

type Hold =
  | { kind: 'move'; pid: number; sx: number; sy: number; start: Rect; moved: boolean; docked: boolean }
  | { kind: 'size'; pid: number; sx: number; sy: number; start: Rect; handle: Handle }
  | { kind: 'dock'; pid: number; sx: number; sy: number; start: number; edge: DockEdge };

export interface HoldDeps {
  win: WindowState;
  /** Where the window is drawn now. */
  rect: Rect;
  room: Rect;
  /** The layer the window is in: pointer positions are made relative to it. */
  layer: () => HTMLElement | null;
  /** What each edge takes when a window is put there (the kind's remembered size, else the default). */
  wants: Partial<Record<DockEdge, number>>;
  /** What a hold offers right now (or null), so the host can outline it. */
  onOffer: (offer: Offer) => void;
  /** Said to the live region. */
  say: (words: string) => void;
}

/** The ratio of what the layer draws to what it lays out: the page's zoom, which a pointer's distance carries. */
function zoomOf(el: HTMLElement | null): number {
  if (!el?.offsetWidth) return 1;
  const z = el.getBoundingClientRect().width / el.offsetWidth;
  return Number.isFinite(z) && z > 0.1 ? z : 1;
}

export function useWindowHold(deps: HoldDeps) {
  const ref = useRef(deps);
  ref.current = deps;
  const hold = useRef<Hold | null>(null);
  const release = useRef<(() => void) | null>(null);
  const offer = useRef<Offer>(null);
  const [holding, setHolding] = useState(false);

  const end = () => {
    hold.current = null;
    release.current?.();
    release.current = null;
    // Frames take the pointer again.
    delete document.documentElement.dataset.artHold;
    offer.current = null;
    ref.current.onOffer(null);
    setHolding(false);
  };
  // A window that unmounts mid-hold (closed from elsewhere) lets the layout go.
  useEffect(
    () => () => {
      release.current?.();
      delete document.documentElement.dataset.artHold;
    },
    [],
  );

  // The layer's place on the page and the page's zoom are read once, when a hold begins, and not on every move: reading
  // layout between the writes of a drag forces the browser to lay out again each time.
  const frame = useRef({ left: 0, top: 0, z: 1 });
  const point = (e: { clientX: number; clientY: number }) => {
    const f = frame.current;
    return { x: (e.clientX - f.left) / f.z, y: (e.clientY - f.top) / f.z, z: f.z };
  };

  const begin = (e: RPointerEvent<HTMLElement>, h: Hold) => {
    const el = ref.current.layer();
    const b = el?.getBoundingClientRect();
    frame.current = { left: b?.left ?? 0, top: b?.top ?? 0, z: zoomOf(el) };
    e.currentTarget.setPointerCapture(e.pointerId);
    hold.current = h;
    release.current ??= contextEngine().hold('artifact-window');
    // A clear layer over every window's frame (artifact-windows.css) so no frame takes the pointer mid-hold.
    document.documentElement.dataset.artHold = '';
    useArtifacts.getState().focusWindow(ref.current.win.id);
  };

  const store = () => useArtifacts.getState();

  /* ---- move ---- */
  const startMove = (e: RPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, a, input, select, [role="menuitem"]'))
      return;
    const { win, rect } = ref.current;
    if (win.mode === 'max' || win.mode === 'tab' || win.mode === 'min') return;
    begin(e, {
      kind: 'move',
      pid: e.pointerId,
      sx: e.clientX,
      sy: e.clientY,
      start: rect,
      moved: false,
      docked: isDock(win.mode),
    });
  };

  const doMove = (e: RPointerEvent<HTMLElement>, h: Extract<Hold, { kind: 'move' }>) => {
    const { win, room } = ref.current;
    const p = point(e);
    if (!h.moved) {
      const slop = e.pointerType === 'touch' ? SLOP.touch : SLOP.mouse;
      if (Math.hypot(e.clientX - h.sx, e.clientY - h.sy) < slop) return;
      h.moved = true;
      setHolding(true);
      if (h.docked) {
        // Pulled out of its dock: it floats at its usual size with its head under the pointer.
        const size = initialSize(room);
        const out = clampRect({ x: p.x - size.w / 2, y: p.y - 18, ...size }, room);
        store().place(win.id, 'float');
        store().setRect(win.id, out, room, false);
        h.start = out;
        h.sx = e.clientX;
        h.sy = e.clientY;
        h.docked = false;
      }
    }
    const dx = (e.clientX - h.sx) / p.z;
    const dy = (e.clientY - h.sy) / p.z;
    const next = snapToEdges(moveBy(h.start, dx, dy, room), room);
    store().setRect(win.id, next, room, false);
    offer.current = offerAt(p, room);
    ref.current.onOffer(offer.current);
  };

  const finishMove = (h: Extract<Hold, { kind: 'move' }>) => {
    const { win, room, wants, say } = ref.current;
    if (!h.moved) return;
    const o = offer.current;
    if (o?.kind === 'fill') {
      store().maximise(win.id);
      say('Maximised');
    } else if (o?.kind === 'dock') {
      store().place(win.id, `dock-${o.edge}`, room);
      store().setDock(win.id, dockSize(o.edge, wants[o.edge] ?? defaultDock(o.edge, room), room), room, true);
      say(`Docked ${o.edge === 'bottom' ? 'at the bottom' : o.edge}`);
    } else {
      const r = useArtifacts.getState().windows.find((w) => w.id === win.id)?.rect;
      if (r) store().setRect(win.id, r, room, true);
    }
  };

  /* ---- size ---- */
  const startSize = (handle: Handle) => (e: RPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const { win, rect } = ref.current;
    if (win.mode !== 'float') return;
    begin(e, { kind: 'size', pid: e.pointerId, sx: e.clientX, sy: e.clientY, start: rect, handle });
    setHolding(true);
  };

  const startDock = (e: RPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const { win, rect } = ref.current;
    if (!isDock(win.mode)) return;
    const edge = edgeOf(win.mode);
    begin(e, {
      kind: 'dock',
      pid: e.pointerId,
      sx: e.clientX,
      sy: e.clientY,
      start: edge === 'bottom' ? rect.h : rect.w,
      edge,
    });
    setHolding(true);
  };

  const onMove = (e: RPointerEvent<HTMLElement>) => {
    const h = hold.current;
    if (!h || h.pid !== e.pointerId) return;
    const { win, room } = ref.current;
    if (h.kind === 'move') return doMove(e, h);
    const z = point(e).z;
    const dx = (e.clientX - h.sx) / z;
    const dy = (e.clientY - h.sy) / z;
    if (h.kind === 'size') store().setRect(win.id, resizeFrom(h.start, h.handle, dx, dy, room), room, false);
    else {
      const raw = h.edge === 'left' ? h.start + dx : h.edge === 'right' ? h.start - dx : h.start - dy;
      store().setDock(win.id, dockSize(h.edge, raw, room), room, false);
    }
  };

  const onUp = (e: RPointerEvent<HTMLElement>) => {
    const h = hold.current;
    if (!h || h.pid !== e.pointerId) return;
    const { win, room } = ref.current;
    if (h.kind === 'move') finishMove(h);
    else {
      const w = useArtifacts.getState().windows.find((x) => x.id === win.id);
      if (h.kind === 'size' && w?.rect) store().setRect(win.id, w.rect, room, true);
      if (h.kind === 'dock' && w?.dock != null) store().setDock(win.id, w.dock, room, true);
    }
    end();
  };

  // Esc puts a hold back where it began; a hold that ends some other way (focus lost) lets go as it is.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `end` and the store are stable; `holding` is when to listen
  useEffect(() => {
    if (!holding && !hold.current) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const h = hold.current;
      if (e.key !== 'Escape' || !h) return;
      e.preventDefault();
      const { win, room } = ref.current;
      if (h.kind === 'dock') store().setDock(win.id, h.start, room, false);
      else store().setRect(win.id, h.start, room, false);
      end();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [holding]);

  const common = { onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: onUp };

  return {
    holding,
    /** Spread on the head (the part of it that is not a button). */
    headProps: { ...common, onPointerDown: startMove },
    /** Spread on an edge or corner of a floating window. */
    edgeProps: (handle: Handle) => ({ ...common, onPointerDown: startSize(handle) }),
    /** Spread on a dock's inner edge. */
    dockProps: { ...common, onPointerDown: startDock },
  };
}

/* ---- keys ------------------------------------------------------------------------------ */

const DIRS: Record<string, Direction> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

/**
 * What the arrow keys do on a window's grip: move a floating window, size it with Alt (from the bottom right), size a
 * dock along its axis. Returns what to say, or null when the key means nothing here.
 */
export function keyHold(e: KeyboardEvent, d: Pick<HoldDeps, 'win' | 'rect' | 'room'>): string | null {
  const dir = DIRS[e.key];
  if (!dir) return null;
  const { win, rect, room } = d;
  const amount = e.shiftKey ? BIG : STEP;
  const st = useArtifacts.getState();
  if (win.mode === 'float') {
    if (e.altKey) {
      const next = resizeByKey(rect, dir, amount, room);
      st.setRect(win.id, next, room, true);
      return `${next.w} by ${next.h}`;
    }
    const dx = dir === 'left' ? -amount : dir === 'right' ? amount : 0;
    const dy = dir === 'up' ? -amount : dir === 'down' ? amount : 0;
    const next = moveBy(rect, dx, dy, room, MIN);
    st.setRect(win.id, next, room, true);
    return `At ${next.x}, ${next.y}`;
  }
  if (isDock(win.mode)) {
    const edge = edgeOf(win.mode);
    const along = edge === 'bottom' ? dir === 'up' || dir === 'down' : dir === 'left' || dir === 'right';
    if (!along) return null;
    // A dock grows toward the middle: for the left dock that is right, for the right dock left, for the bottom up.
    const grows =
      (edge === 'left' && dir === 'right') ||
      (edge === 'right' && dir === 'left') ||
      (edge === 'bottom' && dir === 'up');
    const cur = edge === 'bottom' ? rect.h : rect.w;
    const size = dockSize(edge, cur + (grows ? amount : -amount), room);
    st.setDock(win.id, size, room, true);
    return `${size} pixels`;
  }
  return null;
}
