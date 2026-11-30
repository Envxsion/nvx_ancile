/**
 * ------------------------------------------------------------------
 *  Title    |  The recent-items switcher: whether it is open
 *  Ref      |  KB1 (Free part; spec SB4)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The few facts the switcher needs before its code is
 *           |  loaded: that Ctrl+Tab (or Alt+Q in a browser) was
 *           |  pressed, which key is being held, and whether it has
 *           |  already been let go.
 *  How      |  A small Zustand store. Opening it listens for the
 *           |  held key coming up, so a quick tap that is over before
 *           |  the switcher's chunk arrives still switches: the
 *           |  switcher reads `released` the moment it mounts. Losing
 *           |  the window's focus closes it without switching.
 *  Note     |  Kept apart from the switcher so the key handler in the
 *           |  first download stays a few lines; the switcher itself
 *           |  loads on first use (keys/SwitcherHost.tsx).
 * ------------------------------------------------------------------
 */

import { create } from 'zustand';

/** The key held to keep the switcher open: Ctrl (Cmd on a Mac) for Ctrl+Tab, Alt for the browser's Alt+Q. */
export type Hold = 'mod' | 'alt';

interface SwitcherState {
  open: boolean;
  hold: Hold;
  /** The held key came up before (or after) the switcher drew: choose what is selected. */
  released: boolean;
  start: (hold: Hold) => void;
  close: () => void;
}

const holdKeys = (hold: Hold) => (hold === 'alt' ? ['Alt'] : ['Control', 'Meta']);

let stop: (() => void) | null = null;

export const useSwitcher = create<SwitcherState>((set, get) => ({
  open: false,
  hold: 'mod',
  released: false,
  start: (hold) => {
    if (get().open) return;
    stop?.();
    const up = (e: KeyboardEvent) => {
      if (holdKeys(hold).includes(e.key)) set({ released: true });
    };
    const blur = () => get().close();
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', blur);
    stop = () => {
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', blur);
      stop = null;
    };
    set({ open: true, hold, released: false });
  },
  close: () => {
    stop?.();
    set({ open: false, released: false });
  },
}));
