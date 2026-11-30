/**
 * ------------------------------------------------------------------
 *  Title    |  The tile's back
 *  Ref      |  PX1 · DESIGN §13.14 · WS4a · SK1 (one home per setting)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Lift a pane's corner (drag it, press and hold it, or
 *           |  Ctrl+Alt+,) and the pane turns over to show its back:
 *           |  that pane's privacy and edition, its model, its history
 *           |  and its layout. Let go early and it settles back.
 *  How      |  A chunk of its own, drawn once the workspace has heads.
 *           |  For each pane a corner (a dog-ear that shows on hover or
 *           |  focus, and always on touch) and, for the pane that is
 *           |  turned, its back. Every setting on a back is the
 *           |  Settings row for a registry entry (back.ts lists the
 *           |  ids); the back never states a setting of its own.
 *           |  The back is a dialog: focus moves in, Tab stays inside,
 *           |  Escape or "Turn back" closes it and focus returns to
 *           |  the corner. A pane under 320 by 260 opens it as a
 *           |  popover from the corner. Approval controls are never
 *           |  listed (back.ts).
 *  Note     |  The sheet under the front is empty while the corner is
 *           |  held and fills when it stays turned, so lifting costs
 *           |  nothing but a clip-path.
 * ------------------------------------------------------------------
 */

import { Button, Popover } from '@nvx/aperture';
import { entryById } from '@nvx/contracts/settings-registry';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { HistoryView } from '../history/HistoryView';
import { openHistory } from '../history/open';
import { keyText } from '../keys/registry';
import { useConnection } from '../lib/connection';
import { useThreadIdFromRoute } from '../lib/models';
import { useEdition } from '../pro/edition';
import { SettingRow } from '../routes/settings/SettingRow';
import { usePrivateOpen } from '../settings/privateOpen';
import { Icon } from '../ui/Icon';
import {
  BACK_MIN,
  type BackHow,
  type BackSection,
  backSections,
  DRAG_START_PX,
  fitsInPane,
  LONG_PRESS_MS,
  peelRadius,
  staysTurned,
  threadOfSurface,
  useBack,
} from './back';
import { paintPeel, registerLayer, settle } from './backMotion';
import type { Rect } from './geometry';
import { px } from './Workspace';
import '../styles/px-back.css';

export interface BackPane {
  id: string;
  active: string;
  tabs: string[];
  rect: Rect;
}

/* ---- the rows --------------------------------------------------------------------------- */

function Rows({ ids, away, privateOpen }: { ids: readonly string[]; away: boolean; privateOpen: boolean }) {
  return (
    <div className="ws-back__rows">
      {ids.map((id) => {
        const entry = entryById(id);
        // A row the registry no longer has is skipped; the registry test names it.
        return entry ? (
          <SettingRow key={id} entry={entry} away={away} privateOpen={privateOpen} stack />
        ) : null;
      })}
    </div>
  );
}

function Section({
  s,
  away,
  privateOpen,
  edition,
}: {
  s: BackSection;
  away: boolean;
  privateOpen: boolean;
  edition: string | null;
}) {
  const id = `ws-back-${s.id}`;
  return (
    <section className="ws-back__section" aria-labelledby={id}>
      <h3 id={id} className="ws-back__title">
        {s.title}
      </h3>
      {s.id === 'privacy' ? (
        <p className="ws-back__line" data-text="meta">
          {edition ? `Edition: ${edition === 'pro' ? 'Pro' : 'Free'}.` : 'Edition: not read yet.'}
          {privateOpen ? ' This notebook is private: it stays on this computer.' : ''}
        </p>
      ) : null}
      {s.history ? (
        <HistoryView
          kind={s.history.kind}
          objectId={s.history.id}
          compact
          onOpenAll={() => openHistory({ kind: s.history?.kind ?? 'deleted', id: s.history?.id ?? 'all' })}
        />
      ) : null}
      {s.rows.length ? <Rows ids={s.rows} away={away} privateOpen={privateOpen} /> : null}
    </section>
  );
}

/** What is on a back: the same inside the pane and in the popover. */
export function BackContent({
  surface,
  label,
  onClose,
  headingId,
}: {
  surface: string;
  label: string;
  onClose: () => void;
  headingId: string;
}) {
  const routeThread = useThreadIdFromRoute() ?? null;
  const away = useConnection((s) => s.status === 'offline');
  const privateOpen = usePrivateOpen((s) => s.open);
  const edition = useEdition();
  const sections = useMemo(
    () => backSections(surface, threadOfSurface(surface, routeThread)),
    [surface, routeThread],
  );
  return (
    <>
      <header className="ws-back__head">
        <h2 id={headingId} className="ws-back__name">
          {label}
          <span className="ws-back__sub"> · this pane’s settings</span>
        </h2>
        <Button type="button" size="sm" onClick={onClose}>
          <Icon name="undo" size={13} />
          Turn back
        </Button>
      </header>
      <div className="ws-back__body" data-scrollable>
        {sections.map((s) => (
          <Section key={s.id} s={s} away={away} privateOpen={privateOpen} edition={edition} />
        ))}
      </div>
    </>
  );
}

/* ---- the focus trap ---------------------------------------------------------------------- */

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** A control a person can reach: not hidden, not inert, not display:none or visibility:hidden. */
function drawn(el: HTMLElement): boolean {
  if (el.closest('[hidden], [inert]')) return false;
  const css = getComputedStyle(el);
  return css.display !== 'none' && css.visibility !== 'hidden';
}

/** Tab and Shift+Tab stay inside `root`; Escape calls `close`. */
export function trapKeys(root: HTMLElement, e: ReactKeyboardEvent, close: () => void): void {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    close();
    return;
  }
  if (e.key !== 'Tab') return;
  const list = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(drawn);
  if (!list.length) {
    e.preventDefault();
    root.focus();
    return;
  }
  const first = list[0] as HTMLElement;
  const last = list[list.length - 1] as HTMLElement;
  const at = document.activeElement;
  if (e.shiftKey && (at === first || at === root)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && at === last) {
    e.preventDefault();
    first.focus();
  }
}

/* ---- the layer: a back inside its pane ------------------------------------------------------ */

function giveFocusBack(surface: string, from: HTMLElement | null): void {
  const inside = !from || from.contains(document.activeElement) || document.activeElement === document.body;
  if (!inside) return;
  document
    .querySelector<HTMLElement>(`[data-corner="${CSS.escape(surface)}"]`)
    ?.focus({ preventScroll: true });
}

function BackLayer({ pane, label, onClose }: { pane: BackPane; label: string; onClose: () => void }) {
  const phase = useBack((s) => s.phase);
  const how = useBack((s) => s.how);
  const rootRef = useRef<HTMLDivElement>(null);
  const clipRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLSpanElement>(null);
  const diag = Math.hypot(pane.rect.w, pane.rect.h);
  const surface = pane.active;
  const headingId = `ws-back-name-${surface.replace(/[^a-z0-9-]/gi, '-')}`;

  // Register the two elements the turn paints; a back opened by key, menu or touch begins closed and turns.
  useLayoutEffect(() => {
    const clip = clipRef.current;
    if (!clip) return;
    const off = registerLayer(surface, { clip, ring: ringRef.current, max: diag });
    if (useBack.getState().phase === 'open') {
      paintPeel(surface, 0);
      void settle(surface, 'open', 0);
    } else paintPeel(surface, 0);
    return off;
  }, [surface, diag]);

  // Move focus in once it is turned over (a held corner keeps focus on the corner until then).
  const focused = useRef(false);
  useEffect(() => {
    if (phase !== 'open' || focused.current) return;
    focused.current = true;
    rootRef.current?.focus({ preventScroll: true });
  }, [phase]);
  useEffect(
    () => () => {
      if (focused.current) giveFocusBack(surface, rootRef.current);
      // StrictMode runs this cleanup between two mounts: the second mount must take focus in again.
      focused.current = false;
    },
    [surface],
  );

  return (
    <div
      ref={rootRef}
      className="ws-back"
      data-how={how ?? undefined}
      data-phase={phase}
      role="dialog"
      aria-labelledby={headingId}
      aria-hidden={phase === 'open' ? undefined : true}
      tabIndex={-1}
      style={px(pane.rect)}
      onKeyDown={(e) => rootRef.current && trapKeys(rootRef.current, e, onClose)}
    >
      <div ref={clipRef} className="ws-back__sheet">
        {phase === 'open' ? (
          <BackContent surface={surface} label={label} onClose={onClose} headingId={headingId} />
        ) : null}
      </div>
      <span
        ref={ringRef}
        className="ws-back__ring"
        aria-hidden="true"
        style={{ width: diag * 2, height: diag * 2, right: -diag, top: -diag }}
      />
    </div>
  );
}

/* ---- the popover: a back from a pane too small for it ----------------------------------------- */

function BackPopover({
  surface,
  label,
  onClose,
  anchor,
}: {
  surface: string;
  label: string;
  onClose: () => void;
  anchor: React.ReactNode;
}) {
  const headingId = `ws-back-name-${surface.replace(/[^a-z0-9-]/gi, '-')}`;
  return (
    // Not modal: the page behind stays what it is (and is measured as it is); the trap is ours (trapKeys).
    <Popover.Root open onOpenChange={(v) => !v && onClose()}>
      <Popover.Anchor asChild>{anchor}</Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          className="ws-back-pop"
          side="bottom"
          align="end"
          sideOffset={4}
          collisionPadding={8}
          aria-labelledby={headingId}
          onKeyDown={(e) => trapKeys(e.currentTarget, e, onClose)}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            giveFocusBack(surface, null);
          }}
        >
          <BackContent surface={surface} label={label} onClose={onClose} headingId={headingId} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/* ---- the corner ------------------------------------------------------------------------- */

function Corner({
  pane,
  head,
  label,
  near,
  open,
  small,
  close,
}: {
  pane: BackPane;
  head: number;
  label: string;
  near: boolean;
  open: boolean;
  small: boolean;
  close: () => void;
}) {
  const surface = pane.active;
  const press = useRef<{
    x: number;
    y: number;
    id: number;
    type: string;
    dragging: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const suppress = useRef(false);

  const openIt = useCallback(
    (how: BackHow) => {
      useBack.getState().open(surface, how);
    },
    [surface],
  );

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const el = e.currentTarget;
    suppress.current = false;
    el.setPointerCapture?.(e.pointerId);
    const p = {
      x: e.clientX,
      y: e.clientY,
      id: e.pointerId,
      type: e.pointerType,
      dragging: false,
      timer: null as ReturnType<typeof setTimeout> | null,
    };
    press.current = p;
    // Touch and pen: press and hold turns the pane over.
    if (e.pointerType !== 'mouse')
      p.timer = setTimeout(() => {
        if (press.current !== p || p.dragging) return;
        suppress.current = true;
        press.current = null;
        openIt('touch');
      }, LONG_PRESS_MS);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    if (!p.dragging) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_START_PX) return;
      p.dragging = true;
      if (p.timer) clearTimeout(p.timer);
      // A small pane has no room for a peel; it opens as a popover on release instead.
      if (!small) useBack.getState().peek(surface, 'pointer');
    }
    if (small) return;
    const box = e.currentTarget.getBoundingClientRect();
    // The corner is the pane's top-right: the right edge of the button, the top of the pane.
    const radius = peelRadius({ x: box.right, y: box.top }, { x: e.clientX, y: e.clientY }, pane.rect);
    paintPeel(surface, radius);
    (press.current as typeof p & { r?: number }).r = radius;
  };
  const end = (e: ReactPointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const p = press.current as (typeof press.current & { r?: number }) | null;
    if (!p || p.id !== e.pointerId) return;
    if (p.timer) clearTimeout(p.timer);
    press.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    if (!p.dragging) return; // a click: the button's own onClick opens it
    suppress.current = true;
    if (small) {
      if (!cancelled) openIt('pointer');
      return;
    }
    const r = p.r ?? 0;
    if (!cancelled && staysTurned(r, pane.rect)) {
      openIt('pointer');
      void settle(surface, 'open', r);
    } else void settle(surface, 'closed', r).then(() => useBack.getState().close());
  };

  const onClick = () => {
    if (suppress.current) {
      suppress.current = false;
      return;
    }
    if (open) close();
    else openIt('pointer');
  };

  const rect = pane.rect;
  const button = (
    <button
      type="button"
      className="ws-corner"
      data-corner={surface}
      data-near={near || undefined}
      data-open={open || undefined}
      aria-label={`Turn ${label} over to its settings`}
      aria-haspopup="dialog"
      aria-expanded={open}
      title={`Turn this pane over: drag the corner, or press ${keyText('pane.back')}`}
      style={{ transform: `translate(${rect.x + rect.w}px, ${rect.y}px) translateX(-100%)`, height: head }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => end(e, false)}
      onPointerCancel={(e) => end(e, true)}
      onClick={onClick}
    >
      <span className="ws-corner__fold" aria-hidden="true" />
    </button>
  );
  return open && small ? (
    <BackPopover surface={surface} label={label} onClose={close} anchor={button} />
  ) : (
    button
  );
}

/* ---- all of them ------------------------------------------------------------------------- */

export interface PaneBacksProps {
  panes: BackPane[];
  head: number;
  label: (surface: string) => string;
  /** The workspace element, to find which pane the pointer is over. */
  ws: () => HTMLElement | null;
}

export function PaneBacks({ panes, head, label, ws }: PaneBacksProps) {
  const surface = useBack((s) => s.surface);
  const phase = useBack((s) => s.phase);
  const min = useBack((s) => s.min);
  const [near, setNear] = useState<string | null>(null);

  // Which pane the pointer is over: its corner shows (QU1). One state change per pane crossed.
  const rects = useRef(panes);
  rects.current = panes;
  useEffect(() => {
    const el = ws();
    if (!el) return;
    let frame = 0;
    const move = (e: PointerEvent) => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const b = el.getBoundingClientRect();
        const x = e.clientX - b.left;
        const y = e.clientY - b.top;
        const hit = rects.current.find(
          (p) => x >= p.rect.x && x <= p.rect.x + p.rect.w && y >= p.rect.y && y <= p.rect.y + p.rect.h,
        );
        setNear(hit?.active ?? null);
      });
    };
    const leave = () => setNear(null);
    el.addEventListener('pointermove', move, { passive: true });
    el.addEventListener('pointerleave', leave);
    return () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [ws]);

  const close = useCallback(() => {
    const s = useBack.getState().surface;
    if (!s) return;
    void settle(s, 'closed', Number.POSITIVE_INFINITY).then(() => useBack.getState().close());
  }, []);

  // Panes without heads (the workspace is one pane again) have no corner: nothing is left open behind them.
  useEffect(() => () => useBack.getState().close(), []);

  // A pane that went away takes its back with it.
  useEffect(() => {
    if (surface && !panes.some((p) => p.tabs.includes(surface))) useBack.getState().close();
  }, [panes, surface]);

  const turned = surface ? panes.find((p) => p.tabs.includes(surface)) : undefined;
  const turnedSmall = turned ? !fitsInPane(turned.rect, min) : false;

  return (
    <>
      {panes.map((p) => (
        <Corner
          key={p.id}
          pane={p}
          head={head}
          label={label(p.active)}
          near={near === p.active}
          open={phase !== 'closed' && !!turned && turned.id === p.id}
          small={!fitsInPane(p.rect, min)}
          close={close}
        />
      ))}
      {turned && surface && !turnedSmall ? (
        <BackLayer
          key={surface}
          pane={{ ...turned, active: surface }}
          label={label(surface)}
          onClose={close}
        />
      ) : null}
    </>
  );
}

export { BACK_MIN };
