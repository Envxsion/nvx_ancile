/**
 * ------------------------------------------------------------------
 *  Title    |  The terminal dock's state
 *  Ref      |  docs/terminal.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Whether the dock is open, how tall it is, which tab is
 *           |  showing, and the one place the palette, a key and a
 *           |  button open it from.
 *  How      |  Zustand. Open and height are per-viewer conveniences and
 *           |  are kept in localStorage (read and written inside a
 *           |  try, so a blocked store only means the defaults). The
 *           |  active tab is never kept: terminals are Core's, and a
 *           |  reload reattaches to whatever Core still holds.
 *  Note     |  Nothing a terminal printed is kept here.
 * ------------------------------------------------------------------
 */

import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export const DEFAULT_HEIGHT = 300;
export const MIN_HEIGHT = 160;

const clamp = (h: number, windowH: number) =>
  Math.round(Math.max(MIN_HEIGHT, Math.min(h, Math.max(MIN_HEIGHT, windowH * 0.7))));

interface TerminalUi {
  open: boolean;
  height: number;
  /** The terminal showing: Your shell or an agent's tab. */
  activeId: string | null;
  /** A wish to open a new shell as soon as the dock is up (the palette and the keys set it). */
  wantNewTab: number;
  setOpen: (open: boolean) => void;
  toggle: () => void;
  setHeight: (h: number) => void;
  setActive: (id: string | null) => void;
  newTab: () => void;
}

const safeStorage = createJSONStorage<Pick<TerminalUi, 'open' | 'height'>>(() => ({
  getItem: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem: (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* blocked: the dock simply starts closed next time */
    }
  },
  removeItem: (k) => {
    try {
      localStorage.removeItem(k);
    } catch {
      /* nothing to do */
    }
  },
}));

export const useTerminalUi = create<TerminalUi>()(
  persist(
    (set, get) => ({
      open: false,
      height: DEFAULT_HEIGHT,
      activeId: null,
      wantNewTab: 0,
      setOpen: (open) => set({ open }),
      toggle: () => set({ open: !get().open }),
      setHeight: (h) => set({ height: clamp(h, typeof window === 'undefined' ? 900 : window.innerHeight) }),
      setActive: (activeId) => set({ activeId }),
      newTab: () => set({ open: true, wantNewTab: get().wantNewTab + 1 }),
    }),
    {
      name: 'nvx.ancile.terminal',
      version: 1,
      storage: safeStorage,
      partialize: (s) => ({ open: s.open, height: s.height }),
      // What is read back is repaired, never trusted: a height that is not a number, or zero, or taller than the window.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as { open?: unknown; height?: unknown };
        const h = typeof p.height === 'number' && Number.isFinite(p.height) ? p.height : DEFAULT_HEIGHT;
        return {
          ...current,
          open: typeof p.open === 'boolean' ? p.open : false,
          height: clamp(h, typeof window === 'undefined' ? 900 : window.innerHeight),
        };
      },
    },
  ),
);

export const openTerminal = () => useTerminalUi.getState().setOpen(true);
export const toggleTerminal = () => useTerminalUi.getState().toggle();
export const newTerminalTab = () => useTerminalUi.getState().newTab();
export const resetTerminalHeight = () => useTerminalUi.getState().setHeight(DEFAULT_HEIGHT);
