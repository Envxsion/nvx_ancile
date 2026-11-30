/**
 * ------------------------------------------------------------------
 *  Title    |  Keys that come from the action registry
 *  Ref      |  KB1 (Free part; spec SB4) · CX1 action registry · IB1 §9
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The keyboard moves of KB1: Ctrl+1 to 9 for pinned items,
 *           |  Ctrl+Tab for the recent-items switcher, F6 to cycle the
 *           |  window's regions, and A and D on an approval. Each is an
 *           |  action in the registry first; the keymap entry is made
 *           |  from it, so the menu hint, the palette, the `?` overlay
 *           |  and Settings read one place.
 *  How      |  KEY_BINDINGS joins a keymap id to an action id and adds
 *           |  what only a keymap needs: its words, group, scope,
 *           |  whether it fires while typing or under an overlay, and
 *           |  the key to use in a browser that keeps the first one
 *           |  (`browser`). The actions themselves (KEY_ACTIONS: kind
 *           |  `space`, never drawn in a menu, as they have no object;
 *           |  the two approval actions are in actions.ts, where their
 *           |  menu rows are) are in key-actions-registry.ts.
 *  Note     |  This file is the keymap's data and imports only the
 *           |  tiler's keys (workspace-actions.ts, which imports
 *           |  nothing), so the first download does not carry the
 *           |  whole registry with it. checkKeyActions() (key-actions-registry.ts) is
 *           |  the test: every binding names a
 *           |  real action, the keys agree with the action's shortcut,
 *           |  and a browser alternative is never itself a key a
 *           |  browser keeps. Chromium and Firefox keep Ctrl+Tab,
 *           |  Ctrl+1 to 9 and F6 for themselves, so a page never sees
 *           |  them; the desktop app has no browser and uses the first.
 * ------------------------------------------------------------------
 */

import { WORKSPACE_KEY_BINDINGS } from './workspace-actions';

export interface KeyBinding {
  /** The keymap id. */
  binding: string;
  /** The registry action it runs. */
  action: string;
  /** The default key, in the keymap's notation. */
  keys: string;
  /** The keymap's wording (an approval's own label, "Deny", is too short to stand alone in a list of keys). */
  label: string;
  /** Where it sits in the `?` overlay and Settings. `View` holds the tiler's moves (WS4). */
  group: 'Everywhere' | 'Go to' | 'View';
  /** Fires while typing in a box (mod chords, function keys). */
  inInputs?: boolean;
  /** Fires while an overlay is open, because the overlay is where it works (an approval). */
  inLayers?: boolean;
  /** The key used instead in a browser that keeps `keys` for itself. */
  browser?: string;
}

/** A move about the window: fires while typing, and in a browser that keeps the key it has an alternative. */
const go = (binding: string, action: string, keys: string, label: string, browser: string): KeyBinding => ({
  binding,
  action,
  keys,
  label,
  browser,
  group: 'Go to',
  inInputs: true,
});

/** An answer to the request on screen: a single key that fires under its card (an overlay). */
const answer = (binding: string, action: string, keys: string, label: string): KeyBinding => ({
  binding,
  action,
  keys,
  label,
  group: 'Everywhere',
  inLayers: true,
});

/** The keymap entries: the new actions' keys and the two approval keys (A and D). */
export const KEY_BINDINGS: readonly KeyBinding[] = [
  // Alt+Shift+digit: the browser keeps Ctrl+digit for its tabs; Alt+digit already opens a side panel.
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) =>
    go(`pinned.open${n}`, `open-pinned-${n}`, `mod+${n}`, `Open pinned item ${n}`, `alt+shift+${n}`),
  ),
  // Hold Alt and press Q again to go further back; let go of Alt to open.
  go('switcher.open', 'switch-recent', 'mod+tab', 'Switch between recent threads', 'alt+q'),
  go('focus.next', 'focus-next-region', 'f6', 'Move to the next part of the window', 'alt+shift+f'),
  go(
    'focus.prev',
    'focus-previous-region',
    'shift+f6',
    'Move to the previous part of the window',
    'alt+shift+g',
  ),
  // WS2: the terminal. Ctrl+` is the key editors use; Opera keeps it, so a browser that keeps it uses Alt+Shift+T and Alt+Shift+Y.
  {
    binding: 'terminal.open',
    action: 'open-terminal',
    keys: 'mod+`',
    label: 'Show or hide the terminal',
    group: 'Everywhere',
    inInputs: true,
    browser: 'alt+shift+t',
  },
  {
    binding: 'terminal.newTab',
    action: 'new-terminal-tab',
    keys: 'mod+shift+`',
    label: 'New terminal tab',
    group: 'Everywhere',
    inInputs: true,
    browser: 'alt+shift+y',
  },
  // A and D answer the approval in front of you, just this once.
  answer('approval.allow', 'approve-once', 'a', 'Approve the request on screen, once'),
  answer('approval.deny', 'deny', 'd', 'Decline the request on screen, once'),
  // WS4: the tiler's moves, all on Ctrl+Alt (workspace-actions.ts).
  ...WORKSPACE_KEY_BINDINGS,
];

/** The keymap id to the browser key that replaces it, for the entries that have one. */
export const BROWSER_ALTERNATIVES: Readonly<Record<string, string>> = Object.fromEntries(
  KEY_BINDINGS.flatMap((b) => (b.browser ? [[b.binding, b.browser]] : [])),
);
