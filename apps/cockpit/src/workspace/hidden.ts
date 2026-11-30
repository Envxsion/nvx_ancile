/**
 * ------------------------------------------------------------------
 *  Title    |  Hidden panes, and the way back for each
 *  Ref      |  PL1 item 2  · WS4a (cards) · WS5a (windows)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every way a pane can go away has one list and one way
 *           |  back: closed, folded (by you or for room), out of view
 *           |  behind a maximised pane, a window minimised, the side
 *           |  panel or the terminal hidden. The Panes button, the
 *           |  status bar and Keystone ("Show the pane I hid") all read
 *           |  this and call `showHidden`.
 *  How      |  `hiddenList` is pure: the bar's cards plus the panes the
 *           |  person closed this session (store `closed`), minus any
 *           |  that are back. `showHidden` puts a card's pane back the
 *           |  way the bar always did, and a closed one where the
 *           |  shell keeps it (the terminal, the side panel's tab, or
 *           |  a tile of its own).
 *  Note     |  Closed panes are remembered for the session, newest
 *           |  first, eight at most. Undo (the note that says a pane
 *           |  closed) and Show cover a mistake; nothing is saved to
 *           |  disk that was not saved before.
 * ------------------------------------------------------------------
 */

import { type DrawerTab, useUi } from '../state/ui';
import { useTerminalUi } from '../terminal/store';
import { unfoldWithMotion } from './foldMotion';
import type { Card } from './room';
import { change, forgetClosed, say, useWorkspace } from './store';
import type { WorkspaceLayout } from './tree';
import { activate, has, open, restore, toggleMaximise, unfold } from './tree';
import { show } from './windows';

export interface Hidden {
  /** A stable key for a list. */
  key: string;
  /** The pane shown first when it comes back. */
  surface: string;
  why: Card['why'] | 'closed';
  /** Every tab the card holds (a closed pane has one). */
  tabs: string[];
  card?: Card;
}

const isPanel = (s: string) => s.startsWith('panel:');

/** Whether a surface is somewhere in the layout: a tile, a folded card or a window. */
const placed = (l: WorkspaceLayout, s: string): boolean =>
  has(l, s) || l.folded.some((f) => f.tabs.includes(s)) || l.windows.some((w) => w.surface === s);

/**
 * What is hidden now: the bar's cards first (they are what the bar always showed), then the panes closed this
 * session that have not come back. `terminalOpen` and `drawerOpen` say whether the shell shows what it owns.
 */
export function hiddenList(
  cards: readonly Card[],
  closed: readonly string[],
  layout: WorkspaceLayout,
  shell: { terminalOpen: boolean; drawerOpen: boolean },
): Hidden[] {
  const out: Hidden[] = cards.map((c) => ({
    key: `${c.why}:${c.tabs.join()}`,
    surface: c.active,
    why: c.why,
    tabs: c.tabs,
    card: c,
  }));
  for (const s of closed) {
    const back =
      s === 'terminal'
        ? shell.terminalOpen
        : isPanel(s)
          ? placed(layout, s) && shell.drawerOpen
          : placed(layout, s);
    if (back || out.some((h) => h.tabs.includes(s))) continue;
    out.push({ key: `closed:${s}`, surface: s, why: 'closed', tabs: [s] });
  }
  return out;
}

/** The list for the components: it follows the layout, the bar's cards, the closed list and the shell. */
export function useHidden(): Hidden[] {
  const cards = useWorkspace((s) => s.cards.list);
  const closed = useWorkspace((s) => s.closed);
  const layout = useWorkspace((s) => s.layout);
  const terminalOpen = useTerminalUi((s) => s.open);
  const drawerOpen = useUi((s) => s.drawerOpen);
  // Recomputed only when something it reads changes; the list is small.
  return hiddenList(cards, closed, layout, { terminalOpen, drawerOpen });
}

/** The same list read outside a component (Keystone). */
export function currentHidden(): Hidden[] {
  const s = useWorkspace.getState();
  return hiddenList(s.cards.list, s.closed, s.layout, {
    terminalOpen: useTerminalUi.getState().open,
    drawerOpen: useUi.getState().drawerOpen,
  });
}

/** Put a card's pane back: where it was, in front, or alone when it was folded for room. */
export function bringBack(c: Card, name: string, from: Element | null = null): void {
  // WS5a: a minimised window comes back where it was, in front.
  if (c.why === 'minimised') change((l) => show(l, c.active), { say: `${name} is back` });
  else if (c.why === 'folded' && c.index !== undefined)
    unfoldWithMotion(from, c.active, () =>
      change((l) => unfold(l, c.index as number), { say: `${name} is back in its place` }),
    );
  else if (c.why === 'maximised')
    change((l) => activate(restore(l), c.active), { say: 'Every pane is back' });
  // Folded for room: show it alone; Restore brings the rest back.
  else change((l) => toggleMaximise(l, c.active), { say: `${name} maximised` });
}

/** Show one hidden pane. `name` is its words for the live region. */
export function showHidden(h: Hidden, name: string, from: Element | null = null): void {
  if (h.card) {
    bringBack(h.card, name, from);
    return;
  }
  const s = h.surface;
  if (s === 'terminal') useTerminalUi.getState().setOpen(true);
  else if (isPanel(s)) useUi.getState().openDrawer(s.slice(6) as DrawerTab);
  // The shell may be what brought it back (the terminal, the side panel): the live region still says so.
  if (!change((l) => (placed(l, s) ? l : open(l, s)), { say: `${name} is back` })) say(`${name} is back`);
  forgetClosed(s);
}
