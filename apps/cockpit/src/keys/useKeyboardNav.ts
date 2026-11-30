/**
 * ------------------------------------------------------------------
 *  Title    |  Keyboard moves about the window
 *  Ref      |  KB1 (Free part; spec SB4) · DESIGN.md §13.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Ctrl+1 to 9 open your pinned items, Ctrl+Tab opens the
 *           |  recent-items switcher, F6 moves between the sidebar,
 *           |  the conversation, the side panel and the status bar.
 *  How      |  One hook, called once from the shell. The keys come
 *           |  from the action registry (contracts/key-actions.ts),
 *           |  so a browser that keeps Ctrl+Tab, Ctrl+1 or F6 gets
 *           |  Alt+Q, Alt+Shift+1 and Alt+Shift+F instead, with no
 *           |  change here. It also keeps the recent list the
 *           |  switcher shows: every thread or notebook page you
 *           |  arrive at moves to the front.
 *  Note     |  Single keys, A and D on an approval, live in the
 *           |  approval card (approvals/ApprovalDialog.tsx), where the
 *           |  answer is made.
 * ------------------------------------------------------------------
 */

import { KEY_BINDINGS } from '@nvx/contracts';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { useNotebooks, useThreads } from '../lib/data';
import { useBindings } from './dispatch';
import { useSwitcher } from './switcherState';

/** The moves that need the window's lists or its layout: the pinned items and the two region keys. */
const MOVES = KEY_BINDINGS.filter((b) => b.inInputs && b.binding !== 'switcher.open').map((b) => b.binding);

export function useKeyboardNav(): void {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const threads = useThreads().data;
  const notebooks = useNotebooks().data;

  // Every thread or notebook you arrive at goes to the front of the recent list (in the code that loads with the keys).
  useEffect(() => {
    void import('./nav').then((m) => m.record(pathname));
  }, [pathname]);

  // What the keys read when one is pressed: the sidebar's lists as they are now.
  const ctx = useRef({ threads, notebooks, navigate });
  ctx.current = { threads, notebooks, navigate };

  useBindings({
    // What these do loads on the first press (keys/nav.ts), so the first download carries only the bindings.
    ...Object.fromEntries(
      MOVES.map((id) => [id, () => void import('./nav').then((m) => m.run(id, ctx.current))]),
    ),
    // The switcher starts at once, whatever has loaded: it must hear the held key come up. The held key is
    // Alt when the browser's alternative opened it; otherwise Ctrl (Cmd on a Mac).
    'switcher.open': (e) =>
      useSwitcher.getState().start(e.altKey && !e.ctrlKey && !e.metaKey ? 'alt' : 'mod'),
  });
}
