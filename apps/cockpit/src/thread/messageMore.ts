/**
 * ------------------------------------------------------------------
 *  Title    |  A message's "More" menu
 *  Ref      |  design note: calm thread · thread/MessageActions.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A message shows three actions on hover and focus; the
 *           |  rest were thirteen icons in a row, most of them never
 *           |  pressed and none of them explained. They are one menu
 *           |  now: the same labels and the same keys, nothing removed.
 *  How      |  PRIMARY says which three a role gets, from what each
 *           |  role does most: your own message is edited, copied and
 *           |  branched; an answer is copied, regenerated and branched.
 *           |  moreEntries() lists everything else for that role in
 *           |  the order a person looks for it: judging the answer,
 *           |  keeping it, redoing it, the ways to copy it, then what
 *           |  removes it. The keys beside each row are the keymap's,
 *           |  and every key still works with the menu closed.
 *  Note     |  Pure over what it is given, so the menu can be listed
 *           |  without drawing a message. A role not in PRIMARY gets
 *           |  everything in the menu.
 * ------------------------------------------------------------------
 */

import { bindingById } from '../keys/registry';
import type { MessageView } from '../lib/types';
import type { MenuEntry } from '../ui/Menu';
import type { Action } from './MessageActions';

/** The three actions a message shows, in order. The rest are in More. */
export const PRIMARY: Partial<Record<MessageView['role'], readonly string[]>> = {
  user: ['edit', 'copy', 'branch'],
  assistant: ['copy', 'regenerate', 'branch'],
};

/** The order the menu lists what is left: judging, keeping, redoing, then what removes. */
const ORDER = ['factcheck', 'cite', 'why', 'beam', 'note', 'bookmark', 'lab', 'edit', 'model', 'delete'];

export interface MoreContext {
  role: MessageView['role'];
  actions: readonly Action[];
  run: (id: string) => void;
  /** The message is bookmarked: the row offers to take the bookmark off. */
  bookmarked: boolean;
  /** Picking a model to answer this again alone: its list, as a submenu. */
  models: MenuEntry[];
  /** Ways to copy, and what else lives with them (compare, export, rewind). Already built for the role. */
  copy: MenuEntry[];
  /** Settings → Reading and writing → Developer details. */
  developer: MenuEntry[];
}

/** Which of the role's actions show on the bar. */
export const primaryOf = (role: MessageView['role'], actions: readonly Action[]): Action[] =>
  (PRIMARY[role] ?? []).flatMap((id) => actions.filter((a) => a.id === id));

export function moreEntries(c: MoreContext): MenuEntry[] {
  const onBar = new Set((PRIMARY[c.role] ?? []).map((id) => id));
  const rest = c.actions
    .filter((a) => !onBar.has(a.id))
    .sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
  const row = (a: Action): MenuEntry => {
    const keys = bindingById(a.binding)?.keys;
    const label = a.id === 'bookmark' && c.bookmarked ? 'Remove the bookmark' : a.label;
    if (a.id === 'model') return { kind: 'sub', label, icon: a.icon, items: c.models };
    return {
      label,
      icon: a.icon,
      ...(keys && { keys }),
      ...(a.id === 'delete' && { danger: true }),
      onSelect: () => c.run(a.id),
    };
  };
  const looking = rest.filter((a) => a.id !== 'delete').map(row);
  const remove = rest.filter((a) => a.id === 'delete').map(row);
  return [
    ...looking,
    ...(looking.length && c.copy.length ? [{ kind: 'separator' as const }] : []),
    ...c.copy,
    ...(c.developer.length ? [{ kind: 'separator' as const }, ...c.developer] : []),
    ...(remove.length ? [{ kind: 'separator' as const }, ...remove] : []),
  ];
}
