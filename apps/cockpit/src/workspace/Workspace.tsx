/**
 * ------------------------------------------------------------------
 *  Title    |  The workspace
 *  Ref      |  WS1, WS4 (spec WS4a) · contracts/workspace.ts (UR3)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw the layout: each pane a sheet with a head of
 *           |  tabs, gutters between them, every surface in its pane,
 *           |  sized to it; and every move by mouse or keyboard.
 *  How      |  `display` (room.ts) turns the saved layout and the
 *           |  room into rectangles. Surfaces are one flat list keyed
 *           |  by surface id and placed absolutely, so moving a pane
 *           |  never changes its React parent and never remounts it
 *           |  (a thread keeps its scroll, the terminal its shell).
 *           |  Each surface sits in a UR1 Pane (container `tile`, the
 *           |  size class written on it). One pane alone draws no
 *           |  head and no containment: the screen looks as it always
 *           |  did. Gutters are separators you can drag, focus and
 *           |  move with the arrows. The drag layer and the drag code
 *           |  load as chunks of their own.
 *  Motion   |  Panes move from where they were to where they are on
 *           |  Transform after a change of layout (not on a window
 *           |  resize, not while a gutter is held); Reduced motion and
 *           |  Performance change at once (workspace.css).
 *  Note     |  Keys reach only the pane in use: each pane is a
 *           |  KeyGate (keys/gate.ts). The tiler's own keys are
 *           |  Ctrl+Alt chords, so typing keeps its keys.
 * ------------------------------------------------------------------
 */

import { tileFootClass } from '@nvx/aperture';
import {
  type CSSProperties,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { KeyGate } from '../keys/gate';
import { useInputMode } from '../runtime/context';
import { Pane } from '../runtime/sizeClass';
import { lazyHost } from '../ui/lazyHost';
import type { MenuEntry } from '../ui/Menu';
import { WorkspaceNote } from './BarCards';
import type { Rect } from './geometry';
import { actionsKey, describeFit, display } from './room';
import { foldRank, isSide } from './sideSpace';
import { change, focusSurface, noteClosed, tell, useWorkspace } from './store';
import { DEFAULT_MINIMUM_CONTEXT, type MinimumContext, minimumOf, specOf } from './surfaces';
import { close, groupOf, groupsOf, surfacesOf, VIEW } from './tree';
import type { ChromeApi } from './WorkspaceChrome';
import { useWinLive } from './windowLive';
import { isWindow, type WindowEnv } from './windows';

const DragLayer = lazyHost(() => import('./DragLayer'), 'DragLayer');
// The heads, gutters and keys load once the shell has drawn (WorkspaceChrome.tsx).
const PaneHead = lazyHost(() => import('./WorkspaceChrome'), 'PaneHead');
const GutterBar = lazyHost(() => import('./WorkspaceChrome'), 'GutterBar');
const PaneKeys = lazyHost(() => import('./WorkspaceChrome'), 'PaneKeys');
// PX1: the tiles' corners and backs, a chunk of their own that loads once the heads are drawn.
const PaneBacks = lazyHost(() => import('./TileBack'), 'PaneBacks');
// WS5a: a window's frame, edges and guides, a chunk that loads once a window exists.
const WindowFrame = lazyHost(() => import('./WindowFrame'), 'WindowFrame');
const WindowGuides = lazyHost(() => import('./WindowFrame'), 'WindowGuides');

export const GAP = 6;
/** Said after a pane folds for room, so a person knows the way back (UX1a). */
const COME_BACK = 'Choose it in the bar to show it.';
export const HEAD = 32;

/** A pane's head: 32 px, or the drawn control size on touch and with large targets (44 or 48). */
export function headFor(el: Element | null): number {
  if (!el || typeof getComputedStyle === 'undefined') return HEAD;
  const ctl = Number.parseFloat(getComputedStyle(el).getPropertyValue('--ctl'));
  return Number.isFinite(ctl) ? Math.max(HEAD, Math.round(ctl)) : HEAD;
}
const _STEP = 0.05;

export interface WorkspaceProps {
  /** A surface's content. Keep it stable (useCallback): it is called again only when its pane's tab changes. */
  render: (surface: string) => ReactNode;
  /** A surface's words (the screen's title, a thread's title). */
  label: (surface: string) => string;
  /** Surfaces not shown now (a hidden side panel, the terminal while hidden, Focus mode). */
  hide?: (surface: string) => boolean;
  /** Small screens: the screen alone. */
  narrow?: boolean;
  minimum?: MinimumContext;
  /** The shell's own close for surfaces it owns (hiding the terminal); true when it handled it. */
  onClose?: (surface: string) => boolean;
  /** A tab was chosen (a side panel tab tells the shell which tab is open). */
  onActivate?: (surface: string) => void;
  /** "Hide panel" on the side panel's head. */
  onHidePanels?: () => void;
  /** Open a surface in a window of its own. */
  onPopOut?: (surface: string) => void;
  /** The Layouts menu's entries. */
  layouts?: () => MenuEntry[];
  /** Draw the tiler's note inside the workspace (when the status bar, its home, is hidden). */
  note?: boolean;
  /** A fixed size (the gallery); otherwise the element's own. */
  size?: { w: number; h: number };
}

/* ---- size --------------------------------------------------------------------- */

function useBox(ref: React.RefObject<HTMLDivElement | null>, fixed?: { w: number; h: number }) {
  const [box, setBox] = useState(() => fixed ?? { w: 0, h: 0 });
  const fw = fixed?.w;
  const fh = fixed?.h;
  useLayoutEffect(() => {
    if (fw !== undefined && fh !== undefined) {
      setBox((b) => (b.w === fw && b.h === fh ? b : { w: fw, h: fh }));
      return;
    }
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      setBox((b) => (b.w === w && b.h === h ? b : { w, h }));
    };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, fw, fh]);
  return box;
}

export const px = (r: Rect) => ({ transform: `translate(${r.x}px, ${r.y}px)`, width: r.w, height: r.h });

/* ---- a surface ---------------------------------------------------------------------- */

const Content = memo(function Content({ id, render }: { id: string; render: (s: string) => ReactNode }) {
  return <>{render(id)}</>;
});

function SurfaceBox({
  id,
  rect,
  shown,
  framed,
  focused,
  label,
  render,
  win,
  windowFocused = false,
}: {
  id: string;
  rect: Rect;
  shown: boolean;
  framed: boolean;
  focused: boolean;
  label: string;
  render: (s: string) => ReactNode;
  /** WS5a: the surface of a floating window, with its place in the stack (over its frame, under its edges). */
  win?: number;
  /** A window has the focus: a lone, unframed tile hands its keys to it (a thread's own keys go to one pane). */
  windowFocused?: boolean;
}) {
  return (
    <section
      // UO1c: a framed surface sits over its Tile's body and takes the tile's cut at its foot. A window's
      // body is its own frame's, so it takes no cut.
      className={framed && win === undefined ? `ws-surface ${tileFootClass}` : 'ws-surface'}
      data-surface={id}
      data-framed={framed || undefined}
      data-window={win !== undefined || undefined}
      data-layer={win !== undefined ? '' : undefined}
      data-focused={(framed && focused) || undefined}
      hidden={!shown}
      style={win === undefined ? px(rect) : ({ ...px(rect), '--wz': win } as CSSProperties)}
      id={`ws-surface-${id.replace(/[^a-z0-9-]/gi, '-')}`}
      aria-label={framed ? label : undefined}
      tabIndex={-1}
      onPointerDownCapture={() => focusSurface(id)}
      onFocusCapture={() => focusSurface(id)}
    >
      <KeyGate.Provider value={shown && (focused || (!framed && !windowFocused))}>
        <Pane className="ws-surface__pane">
          <Content id={id} render={render} />
        </Pane>
      </KeyGate.Provider>
    </section>
  );
}

/* ---- the workspace ------------------------------------------------------------------- */

export function Workspace(p: WorkspaceProps) {
  const ref = useRef<HTMLDivElement>(null);
  const box = useBox(ref, p.size);
  // The head grows with the input's control size; read again when the input changes.
  const input = useInputMode();
  const [head, setHead] = useState(HEAD);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `input` is the reason to read the size again
  useLayoutEffect(() => setHead(headFor(ref.current)), [input]);
  const layout = useWorkspace((s) => s.layout);
  const solo = useWorkspace((s) => s.solo);
  const dragging = useWorkspace((s) => s.drag !== null);
  // A held window draws the landing place only; the tiles' own outlines wait for Shift (tile it back).
  const quietTiles = useWorkspace((s) => !!s.drag?.window && !s.drag.window.tile);
  const live = useWinLive((s) => s.live);
  const said = useWorkspace((s) => s.said);
  const minimum = p.minimum ?? DEFAULT_MINIMUM_CONTEXT;
  const { label, hide, narrow } = p;
  // With panes in the side space the thread asks for room for its readable measure (UX1a).
  const hasSide = useMemo(() => layout.root && surfacesOf(layout.root).some(isSide), [layout]);
  const minOf = useCallback((s: string) => minimumOf(s, { ...minimum, side: !!hasSide }), [minimum, hasSide]);

  const d = useMemo(
    () =>
      display({
        layout,
        box: { x: 0, y: 0, w: box.w, h: box.h },
        gap: GAP,
        head,
        minOf,
        foldRank,
        ...(hide && { hide }),
        narrow: !!narrow,
        solo,
      }),
    [layout, box.w, box.h, head, minOf, hide, narrow, solo],
  );
  const latest = useRef(d);
  latest.current = d;
  const groups = groupsOf(d.layout.root);
  // Nothing is said or published until the workspace has been measured: a box of 0 would fold everything.
  const ready = box.w > 0 && box.h > 0;

  // Panes move on Transform after a change of layout, never on a window resize.
  const [moving, setMoving] = useState(false);
  const firstLayout = useRef(layout);
  useEffect(() => {
    if (firstLayout.current === layout) return;
    setMoving(true);
    const t = setTimeout(() => setMoving(false), 360);
    return () => clearTimeout(t);
  }, [layout]);

  // The bar draws the cards; the shell lets its chrome show between panes that have heads.
  const cardsKey = ready ? JSON.stringify(d.cards) : '';
  useEffect(() => {
    if (cardsKey && useWorkspace.getState().cards.key !== cardsKey)
      useWorkspace.setState({ cards: { key: cardsKey, list: latest.current.cards } });
  }, [cardsKey]);
  useEffect(() => {
    if (useWorkspace.getState().heads !== d.heads) useWorkspace.setState({ heads: d.heads });
  }, [d.heads]);

  // Room ran out: say what gave way, once per squeeze; Undo when a change of yours caused it.
  const fitKey = ready ? actionsKey(d.actions) : '';
  const lastFit = useRef('');
  useEffect(() => {
    if (fitKey && fitKey !== lastFit.current) {
      const recent = Date.now() - useWorkspace.getState().changedAt < 1500;
      tell(describeFit(latest.current.actions, label, COME_BACK), recent);
    }
    lastFit.current = fitKey;
  }, [fitKey, label]);

  // The chrome (heads, gutters, keys) reads what is drawn through this, always the latest.
  const envRef = useRef<WindowEnv>({ room: { x: 0, y: 0, w: 0, h: 0 }, head, minOf });
  envRef.current = { room: { x: 0, y: 0, w: box.w, h: box.h }, head, minOf };
  const api = useMemo<ChromeApi>(
    () => ({
      ws: () => ref.current,
      display: () => latest.current,
      env: () => envRef.current,
      zonePanes: () =>
        groupsOf(latest.current.layout.root).map((g) => ({
          id: g.id,
          active: g.active,
          tabs: g.tabs,
          rect: latest.current.placed.groups.get(g.id) as Rect,
        })),
      closeSurface: (s) => {
        if (p.onClose?.(s)) {
          noteClosed(s);
          tell(`${label(s)} hidden. Show it from the Panes button or Ctrl+K.`);
          return;
        }
        change((l) => close(l, s), { say: `${label(s)} closed` });
        // PL1: listed as hidden, with Undo for a few seconds.
        noteClosed(s);
        tell(`${label(s)} closed`, true);
      },
      label,
      solo: !!solo,
      props: {
        onClose: p.onClose,
        onActivate: p.onActivate,
        onHidePanels: p.onHidePanels,
        onPopOut: p.onPopOut,
        layouts: p.layouts,
      },
    }),
    [label, solo, p.onClose, p.onActivate, p.onHidePanels, p.onPopOut, p.layouts],
  );
  const focused =
    d.layout.focus && (groupOf(d.layout.root, d.layout.focus) || isWindow(d.layout, d.layout.focus))
      ? d.layout.focus
      : VIEW;

  /* what to draw: each pane's head, then its surfaces, in reading order, so Tab follows what the eye reads */
  const [held, setHeld] = useState<string | null>(null);
  const body = (r: Rect): Rect =>
    d.heads ? { x: r.x, y: r.y + head, w: r.w, h: Math.max(0, r.h - head) } : r;
  const surfaceBox = (id: string, rect: Rect, shown: boolean, win?: number) => (
    <SurfaceBox
      key={id}
      id={id}
      rect={ready ? rect : { x: 0, y: 0, w: box.w, h: box.h }}
      shown={shown}
      framed={d.heads || win !== undefined}
      focused={id === focused}
      label={label(id)}
      render={p.render}
      windowFocused={isWindow(d.layout, focused)}
      {...(win !== undefined && { win })}
    />
  );
  const drawn: ReactNode[] = [];
  for (const g of groups) {
    const r = d.placed.groups.get(g.id) as Rect;
    if (ready && d.heads)
      drawn.push(
        <PaneHead
          key={g.id}
          api={api}
          group={g}
          rect={r}
          head={head}
          focused={g.tabs.includes(focused)}
          maximised={!!d.layout.maximised}
        />,
      );
    // The active tab, and any tab that keeps its place while hidden (the screen, a thread, a shell).
    for (const t of g.tabs)
      if (t === g.active || specOf(t).keepAlive) drawn.push(surfaceBox(t, body(r), t === g.active));
  }
  // The screen stays mounted behind a maximised pane: it is never taken down.
  if (!groups.some((g) => g.tabs.includes(VIEW)))
    drawn.push(surfaceBox(VIEW, { x: 0, y: 0, w: box.w, h: box.h }, false));
  // WS5a: windows float over the tiles, in the same flat keyed list, so a surface never remounts when it floats
  // or tiles back. One that is minimised or wholly covered is suspended: not drawn, and kept mounted (hidden)
  // only when its surface keeps its place while hidden (a thread's scroll, a shell).
  // In a steady order (by surface), not the stacking order: raising a window changes its z-index only. Moving
  // its nodes in the page would drop a held pointer and reset the scroll of what it holds.
  for (const w of [...d.windows].sort((a, b) =>
    a.surface < b.surface ? -1 : a.surface > b.surface ? 1 : 0,
  )) {
    if (w.suspended) {
      if (specOf(w.surface).keepAlive)
        drawn.push(surfaceBox(w.surface, { x: 0, y: 0, w: 0, h: 0 }, false, w.z));
      continue;
    }
    const r = live?.surface === w.surface ? live.rect : w.rect;
    if (ready)
      drawn.push(
        <WindowFrame
          key={`win:${w.surface}`}
          api={api}
          w={w}
          rect={r}
          room={envRef.current.room}
          head={head}
          focused={w.surface === focused}
        />,
      );
    drawn.push(
      surfaceBox(w.surface, { x: r.x, y: r.y + head, w: r.w, h: Math.max(0, r.h - head) }, true, w.z),
    );
  }

  return (
    <div
      ref={ref}
      className="ws"
      // Windows are layers bound by the workspace, not the browser window (the gallery's onscreen rule).
      data-layer-room=""
      data-heads={d.heads || undefined}
      data-moving={(moving && !dragging) || undefined}
      data-dragging={dragging || undefined}
    >
      {drawn}
      <PaneKeys api={api} />
      {ready && d.heads ? (
        <PaneBacks
          panes={groups.map((g) => ({
            id: g.id,
            active: g.active,
            tabs: g.tabs,
            rect: d.placed.groups.get(g.id) as Rect,
          }))}
          head={head}
          label={label}
          ws={() => ref.current}
        />
      ) : null}
      {ready && d.heads
        ? d.placed.gutters.map((g) => <GutterBar key={g.split} g={g} onHold={setHeld} />)
        : null}
      {held ? (
        <span className="ws-readout" data-text="meta">
          {held}
        </span>
      ) : null}
      {dragging ? (
        <DragLayer panes={quietTiles ? [] : groups.map((g) => d.placed.groups.get(g.id) as Rect)} box={box} />
      ) : null}
      {live?.guides.length ? <WindowGuides box={box} /> : null}
      {p.note ? <WorkspaceNote inside /> : null}
      <div className="sr-only" role="status" aria-live="polite">
        {said.text}
      </div>
    </div>
  );
}
