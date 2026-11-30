/**
 * ------------------------------------------------------------------
 *  Title    |  The workspace's chrome: heads, gutters, moves and keys
 *  Ref      |  WS1, WS4 (spec WS4a)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Everything about the panes that is not their content:
 *           |  each pane's head (its tabs, its menu, the grip it is
 *           |  dragged by), the gutters between panes, and the moves
 *           |  the keys and menus make.
 *  How      |  A chunk of its own, loaded once the shell has drawn, so
 *           |  the first download carries only the workspace's core
 *           |  (Workspace.tsx: the layout, the room and the surfaces).
 *           |  Room for a head is kept from the first frame, so its
 *           |  arrival moves nothing. The drag code is a further chunk.
 * ------------------------------------------------------------------
 */

import { IconButton, Tile, TileTab, TileTabs } from '@nvx/aperture';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import { useBindings } from '../keys/dispatch';
import { useSignal } from '../runtime/signals';
import { sizeClassOf } from '../runtime/sizeClass';
import { Icon } from '../ui/Icon';
import { DropMenu, type MenuEntry } from '../ui/Menu';
import { Tip } from '../ui/primitives';
import { toggleBack } from './back';
import { foldWithMotion } from './foldMotion';
import { cycle, type Gutter, lastUsed, neighbour, type Rect, ratioAt } from './geometry';
import { closeTab, foldPane, land, maximisePane, shift, splitPane, stackPane } from './moves';
import { beginReveal, endReveal } from './reveal';
import type { Display } from './room';
import { change, type DragTarget, focusSurface, noteClosed, say, tell, useWorkspace } from './store';
import { closable, iconOf, minimumOf, specOf, tourTargetOf } from './surfaces';
import {
  activate,
  dock,
  freshPick,
  groupOf,
  groupsOf,
  pathTo,
  resizeBy,
  restore,
  type Side,
  setRatio,
  type TabGroup,
  togglePin,
  unstack,
  VIEW,
  type WorkspaceLayout,
} from './tree';
import { GAP, px, type WorkspaceProps } from './Workspace';
import { windowKeys } from './windowKeys';
import { canFloat, floatPane } from './windowMoves';
import type { WindowEnv } from './windows';
import type { ZonePane } from './zones';

const STEP = 0.05;

/** What the core hands its chrome: where the workspace is, what is drawn, its words and the shell's hooks. */
export interface ChromeApi {
  ws: () => HTMLElement | null;
  display: () => Display;
  /** WS5a: the room windows float in, a head's height and the surfaces' minimums. */
  env: () => WindowEnv;
  /** The tiles as drop targets (a window is tiled back by dropping it on one). */
  zonePanes: () => ZonePane[];
  /** Close a surface the way the pane menu does (the shell's own close first). */
  closeSurface: (surface: string) => void;
  label: (surface: string) => string;
  solo: boolean;
  props: Pick<WorkspaceProps, 'onClose' | 'onActivate' | 'onHidePanels' | 'onPopOut' | 'layouts'>;
}

/* ---- drag binding (the drag code is a chunk of its own) ----------------------------- */

type DragModule = typeof import('./drag');
let dragModule: DragModule | null = null;
let dragLoading: Promise<DragModule> | null = null;
function loadDrag(): Promise<DragModule> {
  dragLoading ??= import('./drag').then((m) => {
    dragModule = m;
    return m;
  });
  return dragLoading;
}

interface DragContext {
  ws: () => HTMLElement | null;
  panes: () => ZonePane[];
  label: (s: string) => string;
  commit: (surface: string, whole: boolean, t: DragTarget) => void;
}

function useDragBind(
  ref: React.RefObject<HTMLElement | null>,
  surface: string,
  whole: boolean,
  ctx: DragContext,
) {
  const latest = useRef(ctx);
  latest.current = ctx;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let off: (() => void) | null = null;
    let alive = true;
    const bind = (m: DragModule) => {
      if (!alive || off) return;
      off = m.bindDrag(el, {
        surface,
        whole,
        ws: () => latest.current.ws(),
        panes: () => latest.current.panes(),
        label: (s) => latest.current.label(s),
        commit: (t) => latest.current.commit(surface, whole, t),
      });
    };
    if (dragModule) bind(dragModule);
    else {
      const arm = () => void loadDrag().then(bind);
      el.addEventListener('pointerenter', arm, { once: true });
      el.addEventListener('focus', arm, { once: true });
      void loadDrag().then(bind);
    }
    return () => {
      alive = false;
      off?.();
    };
  }, [ref, surface, whole]);
}

/* ---- a pane's head ------------------------------------------------------------------ */

function Tab({
  surface,
  group,
  label,
  onPick,
  onClose,
  drag,
}: {
  surface: string;
  group: TabGroup;
  label: string;
  onPick: (s: string) => void;
  onClose: (s: string) => void;
  drag: DragContext;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useDragBind(ref, surface, false, drag);
  // UO1e: the strip (TileTabs) owns the keys; the tab keeps its drag binding and its data.
  return (
    <TileTab
      active={group.active === surface}
      label={label}
      icon={<Icon name={iconOf(surface)} size={14} />}
      title={label}
      onSelect={() => onPick(surface)}
      {...(closable(surface) ? { onClose: () => onClose(surface), closeLabel: `Close ${label}` } : {})}
      buttonRef={ref}
      buttonProps={{
        'data-tab': surface,
        ...(tourTargetOf(surface) ? { 'data-tour': tourTargetOf(surface) } : {}),
        'aria-controls': `ws-surface-${surface.replace(/[^a-z0-9-]/gi, '-')}`,
      }}
    />
  );
}

function Head({
  group,
  rect,
  head,
  focused,
  maximised,
  label,
  menu,
  onPick,
  onClose,
  onRestore,
  onHidePanels,
  drag,
}: {
  group: TabGroup;
  rect: Rect;
  head: number;
  focused: boolean;
  maximised: boolean;
  label: (s: string) => string;
  menu: MenuEntry[];
  onPick: (s: string) => void;
  onClose: (s: string) => void;
  onRestore: () => void;
  onHidePanels?: (() => void) | undefined;
  drag: DragContext;
}) {
  const grip = useRef<HTMLSpanElement>(null);
  const gripStart = useRef<HTMLSpanElement>(null);
  useDragBind(grip, group.active, true, drag);
  // PL1: a handle that is always there, at the start of the head, whatever the tabs do to the room after it.
  useDragBind(gripStart, group.active, true, drag);
  const panels = group.tabs.every((t) => t.startsWith('panel:'));
  // UO1c: each framed pane is a Tile; the surface is placed over its body (Workspace.tsx), so it never remounts.
  const privacy = useSignal('privacy');
  return (
    <Tile
      className="ws-pane"
      intent={specOf(group.active).intent}
      minSize={minimumOf(group.active)}
      focused={focused}
      privacy={privacy?.private ? 'private' : 'public'}
      // TODO(phase-6): Pro seam.
      // TODO(phase-5): live, from the surface's own state (a thread answering, a shell running), once it is a signal.
      style={px(rect)}
      headProps={{ className: 'ws-head', style: { height: head } }}
      head={
        <>
          <span
            ref={gripStart}
            className="ws-head__grip ws-head__grip--start"
            data-grip="start"
            title="Drag to move this pane"
            aria-hidden="true"
          />
          <TileTabs
            label={`${label(group.active)}: tabs`}
            more={
              <DropMenu
                trigger={
                  <IconButton type="button" size="sm" label="All tabs">
                    <Icon name="chevronDown" size={14} />
                  </IconButton>
                }
                items={group.tabs.map((t) => ({
                  label: label(t),
                  icon: iconOf(t),
                  ...(t === group.active ? { detail: 'Open' } : {}),
                  onSelect: () => onPick(t),
                }))}
              />
            }
          >
            {group.tabs.map((t) => (
              <Tab
                key={t}
                surface={t}
                group={group}
                label={label(t)}
                onPick={onPick}
                onClose={onClose}
                drag={drag}
              />
            ))}
          </TileTabs>
          <span ref={grip} className="ws-head__grip" title="Drag to move this pane" aria-hidden="true" />
          {maximised ? (
            <button type="button" className="ws-head__text" onClick={onRestore}>
              Restore
            </button>
          ) : null}
          {panels && onHidePanels ? (
            <Tip label="Hide side panel" binding="drawer.toggle" side="bottom">
              <IconButton
                type="button"
                size="md"
                className="ws-head__more"
                label="Hide side panel"
                tip={false}
                onClick={onHidePanels}
              >
                <Icon name="panelRight" size={14} />
              </IconButton>
            </Tip>
          ) : null}
          <DropMenu
            trigger={
              <IconButton
                type="button"
                size="sm"
                className="ws-head__more"
                label={`${label(group.active)}: pane menu`}
                tip={false}
                title="Pane menu"
              >
                <Icon name="more" size={14} />
              </IconButton>
            }
            items={menu}
          />
          {/* PX1: room for the tile's corner (TileBack draws it), so nothing in the head sits under it. */}
          <span className="ws-head__corner" aria-hidden="true" />
        </>
      }
    />
  );
}

/* ---- a gutter ----------------------------------------------------------------------- */

function GutterBar({ g, onHold }: { g: Gutter; onHold: (text: string | null) => void }) {
  const row = g.dir === 'row';
  const readout = (ratio: number) => {
    const len = Math.round(((row ? g.box.w : g.box.h) - GAP) * ratio);
    return row ? `${len} px, ${sizeClassOf(len)}` : `${len} px`;
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    const ws = el.parentElement;
    if (!ws) return;
    el.setPointerCapture(e.pointerId);
    document.documentElement.dataset.resizing = '';
    // PX1: the panes beside the gutter keep their content at its size; the moving edge uncovers it.
    beginReveal(ws, g);
    const before = useWorkspace.getState().layout;
    const frame = ws.getBoundingClientRect();
    const zoom = ws.clientWidth > 0 ? frame.width / ws.clientWidth : 1;
    const at = (ev: PointerEvent) =>
      ratioAt(g, row ? (ev.clientX - frame.left) / zoom : (ev.clientY - frame.top) / zoom, GAP);
    const move = (ev: PointerEvent) => {
      const r = at(ev);
      change((l) => setRatio(l, g.split, r), { history: false });
      onHold(readout(r));
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      delete document.documentElement.dataset.resizing;
      endReveal(ws);
      onHold(null);
      // One undo step for the whole drag.
      const now = useWorkspace.getState();
      if (now.layout !== before)
        useWorkspace.setState({ past: [...now.past, before].slice(-30), changedAt: Date.now() });
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up, { once: true });
    el.addEventListener('lostpointercapture', up, { once: true });
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const grow = row ? 'ArrowRight' : 'ArrowDown';
    const shrink = row ? 'ArrowLeft' : 'ArrowUp';
    const r =
      e.key === grow
        ? g.ratio + STEP
        : e.key === shrink
          ? g.ratio - STEP
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? 1
              : undefined;
    if (r === undefined) return;
    e.preventDefault();
    change((l) => setRatio(l, g.split, r));
  };
  return (
    <div
      className="ws-gutter"
      data-dir={g.dir}
      data-pinned={g.pinned || undefined}
      role="separator"
      aria-orientation={row ? 'vertical' : 'horizontal'}
      aria-valuenow={Math.round(g.ratio * 100)}
      aria-valuemin={5}
      aria-valuemax={95}
      aria-label={g.pinned ? 'Resize panes (pinned: the tiler keeps this split)' : 'Resize panes'}
      tabIndex={0}
      style={px(g.rect)}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={() => change((l) => setRatio(l, g.split, 0.5), { say: 'Panes shared evenly' })}
    />
  );
}

/* ---- the moves, for heads, menus and keys --------------------------------------------- */

function useMoves(api: ChromeApi, keys: boolean) {
  const { label } = api;
  const p = api.props;
  const solo = !keys;
  const ref = useMemo(
    () => ({
      get current() {
        return api.ws();
      },
    }),
    [api],
  );
  const latest = useMemo(
    () => ({
      get current() {
        return api.display();
      },
    }),
    [api],
  );
  const d = api.display();
  /* drag */
  const dragCtx = useMemo<DragContext>(
    () => ({
      ws: () => ref.current,
      panes: () =>
        groupsOf(latest.current.layout.root).map((g) => ({
          id: g.id,
          active: g.active,
          tabs: g.tabs,
          rect: latest.current.placed.groups.get(g.id) as Rect,
        })),
      label: (s) => label(s),
      commit: (surface, whole, t) => {
        const m = land(useWorkspace.getState().layout, surface, whole, t, label);
        change(() => m.layout, { say: m.words });
      },
    }),
    [label, latest.current.layout.root, ref.current, latest.current.placed.groups.get],
  );
  // The drag code comes in once there is something to drag.
  useEffect(() => {
    if (!d.heads || dragModule) return;
    const idle =
      typeof requestIdleCallback === 'function' ? requestIdleCallback : (f: () => void) => setTimeout(f, 200);
    // The window frame (WS5a) comes in with it, so the first float draws its head at once.
    idle(() => {
      void loadDrag().catch(() => undefined);
      void import('./WindowFrame').catch(() => undefined);
    });
  }, [d.heads]);

  /* the moves */
  const _focused = d.layout.focus && groupOf(d.layout.root, d.layout.focus) ? d.layout.focus : VIEW;
  const paneOf = useCallback(
    (s: string) => groupOf(latest.current.layout.root, s),
    [latest.current.layout.root],
  );
  const focusDom = useCallback(
    (s: string) => {
      requestAnimationFrame(() => {
        const el = ref.current?.querySelector<HTMLElement>(`[data-surface="${CSS.escape(s)}"]`);
        el?.focus({ preventScroll: true });
      });
    },
    [ref.current?.querySelector],
  );
  const goTo = useCallback(
    (s: string | undefined) => {
      if (!s) return;
      focusSurface(s);
      focusDom(s);
      say(label(s));
    },
    [focusDom, label],
  );
  const act = useCallback((fn: (l: WorkspaceLayout) => { layout: WorkspaceLayout; words: string }) => {
    const m = fn(useWorkspace.getState().layout);
    change(() => m.layout, { say: m.words });
  }, []);
  const closeSurface = useCallback(
    (s: string) => {
      // PL1: a pane that goes away is listed as hidden (Panes button, status bar, Keystone) and says so with Undo.
      if (p.onClose?.(s)) {
        noteClosed(s);
        tell(`${label(s)} hidden. Show it from the Panes button or Ctrl+K.`);
        return;
      }
      act((l) => closeTab(l, s, label));
      noteClosed(s);
      tell(`${label(s)} closed`, true);
    },
    [act, label, p.onClose],
  );
  const pick = useCallback(
    (s: string) => {
      change((l) => activate(l, s), { history: false });
      p.onActivate?.(s);
      focusDom(s);
    },
    [focusDom, p.onActivate],
  );

  const neighbourOf = (s: string, side: Side) => {
    const g = paneOf(s);
    if (!g) return undefined;
    const n = neighbour(latest.current.placed.groups, g.id, side);
    return n ? groupsOf(latest.current.layout.root).find((x) => x.id === n)?.active : undefined;
  };
  const current = () => useWorkspace.getState().layout.focus ?? VIEW;
  const order = () => groupsOf(latest.current.layout.root).map((g) => g.active);
  // WS5a: the keys for windows, and the pane keys that act on a window while one is in focus (windowKeys.ts).
  const win = windowKeys({
    env: () => api.env(),
    label,
    paneRect: (s) => {
      const g = groupOf(latest.current.layout.root, s);
      return g ? (latest.current.placed.groups.get(g.id) ?? null) : null;
    },
    focusDom,
  });
  const splitBy = (side: 'right' | 'down') => act((l) => splitPane(l, current(), side, freshPick(l), label));

  useBindings(
    {
      ...win.wrap({
        'pane.focusLeft': () => goTo(neighbourOf(current(), 'left')),
        'pane.focusRight': () => goTo(neighbourOf(current(), 'right')),
        'pane.focusUp': () => goTo(neighbourOf(current(), 'up')),
        'pane.focusDown': () => goTo(neighbourOf(current(), 'down')),
        'pane.focusNext': () => goTo(cycle(order(), paneOf(current())?.active ?? current(), 1)),
        'pane.focusPrev': () => goTo(cycle(order(), paneOf(current())?.active ?? current(), -1)),
        'pane.focusLast': () =>
          goTo(
            lastUsed(useWorkspace.getState().mru, current(), (s) => !!groupOf(latest.current.layout.root, s)),
          ),
        'pane.moveLeft': () => act((l) => shift(l, current(), 'left', neighbourOf(current(), 'left'), label)),
        'pane.moveRight': () =>
          act((l) => shift(l, current(), 'right', neighbourOf(current(), 'right'), label)),
        'pane.moveUp': () => act((l) => shift(l, current(), 'up', neighbourOf(current(), 'up'), label)),
        'pane.moveDown': () => act((l) => shift(l, current(), 'down', neighbourOf(current(), 'down'), label)),
        'pane.splitRight': () => splitBy('right'),
        'pane.splitDown': () => splitBy('down'),
        'pane.stack': () => act((l) => stackPane(l, current(), label)),
        'pane.unstack': () =>
          act((l) => ({ layout: unstack(l, current()), words: `${label(current())} in a pane of its own` })),
        'pane.maximise': () => act((l) => maximisePane(l, current(), label)),
        'pane.fold': () => foldWithMotion(current(), () => act((l) => foldPane(l, current(), label))),
        'pane.close': () => closeSurface(current()),
        'pane.grow': () => change((l) => resizeBy(l, current(), STEP), { say: `${label(current())} larger` }),
        'pane.shrink': () =>
          change((l) => resizeBy(l, current(), -STEP), { say: `${label(current())} smaller` }),
        'pane.back': () => {
          // A pane alone has no head and so no corner to turn; say so, and leave nothing half-open.
          if (!api.display().heads)
            return say('Split this pane first: the back belongs to a pane with a head.');
          toggleBack(current(), 'key');
        },
      }),
      ...win.bindings,
    },
    keys && !solo,
  );

  /* menus */
  const menuFor = (g: TabGroup): MenuEntry[] => {
    const s = g.active;
    const items: MenuEntry[] = [
      {
        label: 'Split right',
        icon: 'panelRight',
        keys: 'mod+alt+\\',
        onSelect: () => act((l) => splitPane(l, s, 'right', freshPick(l), label)),
      },
      {
        label: 'Split down',
        icon: 'layout',
        keys: 'mod+alt+-',
        onSelect: () => act((l) => splitPane(l, s, 'down', freshPick(l), label)),
      },
      {
        label: d.layout.maximised ? 'Restore' : 'Maximise',
        icon: 'expand',
        keys: 'mod+alt+enter',
        onSelect: () => act((l) => maximisePane(l, s, label)),
      },
    ];
    items.push({
      label: 'Settings for this pane',
      icon: 'cog',
      keys: 'mod+alt+,',
      onSelect: () => toggleBack(s, 'key'),
    });
    if (canFloat(useWorkspace.getState().layout, s))
      items.push({
        label: 'Float as a window',
        icon: 'ext',
        keys: 'mod+alt+f',
        onSelect: () =>
          act((l) => floatPane(l, s, latest.current.placed.groups.get(g.id) ?? null, api.env(), label)),
      });
    if (!g.tabs.includes(VIEW))
      items.push({
        label: 'Fold into the bar',
        icon: 'minus',
        keys: 'mod+alt+m',
        onSelect: () => foldWithMotion(s, () => act((l) => foldPane(l, s, label))),
      });
    items.push({
      kind: 'sub',
      label: 'Dock',
      icon: 'grid',
      items: (['left', 'right', 'down'] as const).map((side) => ({
        label: side === 'down' ? 'At the bottom' : side === 'left' ? 'At the left' : 'At the right',
        onSelect: () =>
          change((l) => dock(l, s, side, side === 'down' ? 0.32 : 0.28), {
            say: `${label(s)} docked at the ${side === 'down' ? 'bottom' : side}`,
          }),
      })),
    });
    if (groupsOf(d.layout.root).length > 1)
      items.push({
        label: 'Stack as a tab of its neighbour',
        icon: 'versions',
        keys: 'mod+alt+t',
        onSelect: () => act((l) => stackPane(l, s, label)),
      });
    const near = pathTo(d.layout.root, g.id)?.at(-1)?.split;
    if (near)
      items.push({
        label: near.pinned ? 'Unpin the split beside it' : 'Pin the split beside it',
        icon: 'pin',
        onSelect: () =>
          change((l) => togglePin(l, near.id), {
            say: near.pinned ? 'Split unpinned' : 'Split pinned: the tiler keeps it',
          }),
      });
    if (p.onPopOut)
      items.push({ label: 'Open in a new window', icon: 'ext', onSelect: () => p.onPopOut?.(s) });
    const more = p.layouts?.();
    if (more?.length)
      items.push({ kind: 'separator' }, { kind: 'sub', label: 'Layouts', icon: 'layout', items: more });
    if (closable(s))
      items.push(
        { kind: 'separator' },
        { label: `Close ${label(s)}`, icon: 'close', keys: 'mod+alt+w', onSelect: () => closeSurface(s) },
      );
    return items;
  };

  return { menuFor, pick, closeSurface, dragCtx };
}

/** A pane's head, with its menu and the moves behind it. */
export function PaneHead({
  api,
  group,
  rect,
  head,
  focused,
  maximised,
}: {
  api: ChromeApi;
  group: TabGroup;
  rect: Rect;
  head: number;
  focused: boolean;
  maximised: boolean;
}) {
  const m = useMoves(api, false);
  return (
    <Head
      group={group}
      rect={rect}
      head={head}
      focused={focused}
      maximised={maximised}
      label={api.label}
      menu={m.menuFor(group)}
      onPick={m.pick}
      onClose={m.closeSurface}
      onRestore={() => change((l) => restore(l), { say: 'Every pane is back' })}
      onHidePanels={api.props.onHidePanels}
      drag={m.dragCtx}
    />
  );
}

/** The tiler's keys (Ctrl+Alt chords), registered once for the workspace. */
export function PaneKeys({ api }: { api: ChromeApi }) {
  useMoves(api, !api.solo);
  return null;
}

export { GutterBar };
