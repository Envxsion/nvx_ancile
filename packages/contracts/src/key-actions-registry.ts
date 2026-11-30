/**
 * ------------------------------------------------------------------
 *  Title    |  The key actions, and the check on them
 *  Ref      |  KB1 (Free part; spec SB4) · CX1 action registry
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The registry side of KB1's keys: the new actions (open a
 *           |  pinned item, switch between recent threads, move to the
 *           |  next or previous part of the window) in the registry's
 *           |  own shape, and the check that every keymap entry in
 *           |  key-actions.ts names a real action with the same key.
 *  How      |  KEY_ACTIONS are kind `space` actions: they have no object,
 *           |  so no menu draws them; the keymap, the palette and Keystone
 *           |  read them. checkKeyActions() joins the registry and these,
 *           |  and fails on a key that disagrees with its action, an
 *           |  action nothing binds, and a browser alternative that is
 *           |  itself a key browsers keep.
 *  Note     |  Kept apart from key-actions.ts because it needs the whole
 *           |  registry (actions.ts), which the keymap in the first
 *           |  download must not import.
 * ------------------------------------------------------------------
 */

import { ACTIONS, type Action, actionById } from './actions';
import { KEY_BINDINGS } from './key-actions';
import { LAYOUT_ACTIONS, WORKSPACE_KEY_ACTIONS } from './workspace-actions';

const nav = (id: string, label: string, icon: string, shortcut: string, binding: string): Action => ({
  id,
  label,
  icon,
  // Not an object's action: it has no menu. The workspace is the nearest kind.
  kinds: ['space'],
  group: 'act',
  shortcut,
  binding,
  risk: 'read',
  undo: 'none',
  tier: 'free',
});

const NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/** New actions: moving about the window by key. They are reached by key and by the palette, never by a menu. */
export const KEY_ACTIONS: readonly Action[] = [
  ...NUMBERS.map((n) =>
    nav(`open-pinned-${n}`, `Open pinned item ${n}`, 'pin', `mod+${n}`, `pinned.open${n}`),
  ),
  // WS2: the terminal tile. "Open terminal" shows it (or hides it when it is the open one); "New terminal tab" opens another of Your shell.
  nav('open-terminal', 'Show or hide the terminal', 'terminal', 'mod+`', 'terminal.open'),
  nav('new-terminal-tab', 'New terminal tab', 'plus', 'mod+shift+`', 'terminal.newTab'),
  nav('switch-recent', 'Switch between recent threads', 'tree', 'mod+tab', 'switcher.open'),
  nav('focus-next-region', 'Move to the next part of the window', 'eye', 'f6', 'focus.next'),
  nav('focus-previous-region', 'Move to the previous part of the window', 'eye', 'shift+f6', 'focus.prev'),
  // WS4: the tiler's moves (workspace-actions.ts).
  ...WORKSPACE_KEY_ACTIONS,
];

/** Every action: the registry's, the key actions' and (WS4) the layout actions'. */
export const ALL_ACTIONS = [...ACTIONS, ...KEY_ACTIONS, ...LAYOUT_ACTIONS];

/** Keys every browser keeps for itself, so a page never receives them (also in apps/cockpit/src/keys/browser.ts). */
const BROWSER_KEPT = new Set<string>([
  'mod+tab',
  'mod+shift+tab',
  'f6',
  'shift+f6',
  ...NUMBERS.map((n) => `mod+${n}`),
]);

/** What is wrong with the key actions, in words. Empty when they are sound. */
export function checkKeyActions(): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  for (const x of ALL_ACTIONS) {
    if (ids.has(x.id)) out.push(`${x.id}: declared twice`);
    ids.add(x.id);
  }
  const bound = new Set<string>();
  for (const b of KEY_BINDINGS) {
    if (bound.has(b.binding)) out.push(`${b.binding}: bound twice`);
    bound.add(b.binding);
    const own = KEY_ACTIONS.find((k) => k.id === b.action);
    const x = actionById(b.action) ?? own;
    if (!x) {
      out.push(`${b.binding}: names ${b.action}, which is not a registry action`);
      continue;
    }
    if (typeof x.shortcut !== 'string' || x.shortcut !== b.keys)
      out.push(`${b.binding}: the key ${b.keys} is not the shortcut of ${b.action}`);
    if (x.binding !== b.binding)
      out.push(`${b.action}: its binding is ${String(x.binding)}, not ${b.binding}`);
    // An action of the key actions' own says the same words in the keymap; a registry action (an approval's
    // "Deny") has its own wording for a list of keys.
    if (own && own.label !== b.label) out.push(`${b.binding}: its words differ from ${b.action}'s`);
    if (b.browser && BROWSER_KEPT.has(b.browser))
      out.push(`${b.binding}: ${b.browser} is a key browsers keep`);
    if (b.browser && b.browser === b.keys) out.push(`${b.binding}: the browser key is the same key`);
  }
  for (const x of KEY_ACTIONS)
    if (!KEY_BINDINGS.some((b) => b.action === x.id)) out.push(`${x.id}: no keymap entry uses it`);
  return out;
}
