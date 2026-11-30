/**
 * ------------------------------------------------------------------
 *  Title    |  Opening an object's menu
 *  Ref      |  CX1 §1 (every input works)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One hook that gives any element a menu: right-click,
 *           |  the menu key, Shift+F10, a long press with a finger or
 *           |  a pen, and a "…" button, all opening the same menu.
 *  How      |  `bind` goes on the element (or its row), `more` on the
 *           |  "…" button, `node` anywhere in the same component.
 *           |  `get` is read when the menu opens, never at rest, so a
 *           |  row of a long list costs a few refs until it is used.
 *           |  The innermost target wins: a handler that has opened a
 *           |  menu marks the event, so a thread row inside a space
 *           |  does not also open the space's menu. Fields that edit
 *           |  text keep the browser's own menu (spelling, paste).
 *           |  A long press is pointer events: 450 ms, cancelled by
 *           |  moving 10 px, lifting or the pointer being taken over
 *           |  (a scroll), and the click that follows is swallowed.
 *  Note     |  The timer exists only while a finger or pen is down.
 *           |  Only one menu is open in the app at a time.
 * ------------------------------------------------------------------
 */

import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { loadedMenu, loadMenu, outsidePress } from './loader';
import type { MenuTarget } from './model';
import type { OpenVia } from './ObjectMenu';
import type { Anchor, Box } from './place';

/** How long a finger or pen stays down before the menu opens. */
export const LONG_PRESS_MS = 450;
const SLOP = 10;

interface Open {
  id: number;
  target: MenuTarget;
  anchor: Anchor;
  via: OpenVia;
  returnTo: HTMLElement | null;
}

let seq = 0;
let closeActive: (() => void) | null = null;
/** A contextmenu event that arrives with our own key press or long press is the same gesture: swallow that one. */
let ignoreContextUntil = 0;
/** Tests only: forget the last gesture. */
export const resetMenuGestures = () => {
  ignoreContextUntil = 0;
  closeActive = null;
};
const now = () => (typeof performance === 'undefined' ? Date.now() : performance.now());

/** Fields that edit text keep the browser's own menu. */
export function nativeMenuWanted(t: EventTarget | null): boolean {
  return (
    t instanceof Element &&
    !!t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')
  );
}

const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
};

export interface ObjectMenuHandle {
  /** Props for the element that is the object. */
  bind: {
    'data-menu-target': string;
    onContextMenu: (e: MouseEvent<HTMLElement>) => void;
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
    onPointerDown: (e: PointerEvent<HTMLElement>) => void;
    onPointerMove: (e: PointerEvent<HTMLElement>) => void;
    onPointerUp: () => void;
    onPointerCancel: () => void;
    onClickCapture: (e: MouseEvent<HTMLElement>) => void;
  };
  /** Props for the "…" button of the same object. */
  more: {
    'aria-haspopup': 'menu';
    'aria-expanded': boolean;
    onClick: (e: MouseEvent<HTMLElement>) => void;
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
  };
  /** Render this in the component. It is null while the menu is shut. */
  node: ReactNode;
  open: boolean;
  /** Open at a point or box (the gallery, tests, a programmatic route). */
  show: (anchor: Anchor, via?: OpenVia, from?: HTMLElement | null) => boolean;
}

export function useObjectMenu(get: () => MenuTarget | null): ObjectMenuHandle {
  const [open, setOpen] = useState<Open | null>(null);
  const getRef = useRef(get);
  getRef.current = get;
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const eatClickUntil = useRef(0);

  const show = useCallback((anchor: Anchor, via: OpenVia = 'pointer', from: HTMLElement | null = null) => {
    const target = getRef.current();
    if (!target) return false;
    // Opened inside a modal card (a dialog): drawn inside it, so its focus trap and its Escape stay whole.
    if (!target.container && from) {
      const card = from.closest<HTMLElement>('[role="dialog"]');
      if (card) target.container = card;
    }
    const active = document.activeElement;
    const returnTo = from ?? (active instanceof HTMLElement && active !== document.body ? active : null);
    const commit = () => {
      closeActive?.();
      setOpen({ id: ++seq, target, anchor, via, returnTo });
    };
    // The menu's code is fetched when the browser is idle after start-up; if a menu is asked for before it
    // has arrived, it opens the moment it does.
    if (loadedMenu()) commit();
    else void loadMenu().then(commit);
    return true;
  }, []);

  // While open, this is the menu everything else closes.
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(null);
    closeActive = close;
    return () => {
      if (closeActive === close) closeActive = null;
    };
  }, [open]);

  const cancel = useCallback(() => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);

  const bind = useMemo<ObjectMenuHandle['bind']>(
    () => ({
      'data-menu-target': '',
      onContextMenu: (e) => {
        // An inner target already took this one.
        if (e.defaultPrevented || nativeMenuWanted(e.target)) return;
        if (now() < ignoreContextUntil) {
          ignoreContextUntil = 0;
          e.preventDefault();
          return;
        }
        const pt = (e.nativeEvent as { pointerType?: string }).pointerType;
        const touch = pt === 'touch' || pt === 'pen';
        // The menu key and Shift+F10 arrive as a "button 0" context menu; the mouse sends button 2.
        const keyboard = !touch && e.button === 0 && !e.ctrlKey;
        const from = e.target instanceof HTMLElement ? e.target : null;
        const opened = keyboard
          ? show({ box: boxOf(e.target as Element) }, 'keyboard', from)
          : show({ at: { x: e.clientX, y: e.clientY } }, touch ? 'touch' : 'pointer', from);
        if (opened) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      onKeyDown: (e) => {
        if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
        if (e.defaultPrevented || nativeMenuWanted(e.target)) return;
        const from = e.target instanceof HTMLElement ? e.target : null;
        ignoreContextUntil = now() + 400;
        if (show({ box: boxOf(e.target as Element) }, 'keyboard', from)) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      onPointerDown: (e) => {
        if (e.pointerType === 'mouse' || e.button !== 0 || nativeMenuWanted(e.target) || e.defaultPrevented)
          return;
        cancel();
        const { clientX: x, clientY: y } = e;
        const from = e.target instanceof HTMLElement ? e.target : null;
        press.current = {
          x,
          y,
          timer: setTimeout(() => {
            press.current = null;
            const t = now();
            ignoreContextUntil = t + 700;
            eatClickUntil.current = t + 700;
            show({ at: { x, y } }, 'touch', from);
          }, LONG_PRESS_MS),
        };
      },
      onPointerMove: (e) => {
        const p = press.current;
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP) cancel();
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onClickCapture: (e) => {
        if (now() < eatClickUntil.current) {
          eatClickUntil.current = 0;
          e.preventDefault();
          e.stopPropagation();
        }
      },
    }),
    [show, cancel],
  );

  const more = useMemo<ObjectMenuHandle['more']>(
    () => ({
      'aria-haspopup': 'menu',
      'aria-expanded': !!open,
      // Enter, Space and the down arrow open it from the keyboard, as the menus it replaces did.
      onKeyDown: (e) => {
        if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        e.stopPropagation();
        if (!open) show({ box: boxOf(e.currentTarget) }, 'keyboard', e.currentTarget);
      },
      onClick: (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (open) return setOpen(null);
        // The press that began this click already closed the menu this button opened: that was the toggle.
        const t = outsidePress.target;
        if (now() - outsidePress.at < 500 && t instanceof Node && e.currentTarget.contains(t)) return;
        // A click with a pointer has detail 1 or more; Enter and Space on the button have 0.
        show({ box: boxOf(e.currentTarget) }, e.detail === 0 ? 'keyboard' : 'pointer', e.currentTarget);
      },
    }),
    [open, show],
  );

  const Menu = loadedMenu()?.ObjectMenu;
  const node =
    open && Menu ? (
      <Menu
        key={open.id}
        target={open.target}
        anchor={open.anchor}
        via={open.via}
        returnTo={open.returnTo}
        onClose={() => setOpen((o) => (o?.id === open.id ? null : o))}
      />
    ) : null;

  return { bind, more, node, open: !!open, show };
}
