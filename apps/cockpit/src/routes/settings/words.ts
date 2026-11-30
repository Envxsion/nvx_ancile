/**
 * ------------------------------------------------------------------
 *  Title    |  Words for a change
 *  Ref      |  ST1 §5.2 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Say who changed a setting, from where and when, in the
 *           |  plain words the changes list, a row's hover line and
 *           |  the why chain share.
 *  How      |  Pure functions. Times are relative inside the last day
 *           |  and a date after it, in British order.
 * ------------------------------------------------------------------
 */

import type { ChangeAuthor } from '@nvx/contracts/settings-changes';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "just now", "12 min ago", "10:42" (today), "yesterday" or "12 Oct". */
export function ago(iso: string, now: number = Date.now()): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const mins = Math.floor((now - t) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const d = new Date(t);
  const today = new Date(now);
  const clock = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === today.toDateString()) return clock;
  const yesterday = new Date(now - 86_400_000);
  if (d.toDateString() === yesterday.toDateString()) return `yesterday, ${clock}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

const VIA: Record<string, string> = {
  settings: 'in Settings',
  palette: 'from Keystone',
  keys: 'with a key',
  titlebar: 'from the title bar',
  chip: 'from the thread chip',
  drag: 'by dragging an edge',
  layout: 'from the layout controls',
  import: 'from an imported file',
  undo: 'by undo',
  restore: 'by going back',
  setup: 'during setup',
  sync: 'by a sync',
  api: 'through the API',
  tray: 'from the tray',
  quick: 'from the quick controls',
  'message menu': 'from a message’s menu',
  composer: 'from the composer',
};

export const viaWords = (via: string): string => VIA[via] ?? `from ${via}`;

/** "You", "Inbox tidy (agent)", "Battery saver (automatic)", "Laptop A (another device)". */
export function authorWords(a: ChangeAuthor): string {
  switch (a.kind) {
    case 'you':
      return 'You';
    case 'agent':
      return `${a.name ?? 'An agent'}${a.run ? ` (run ${a.run})` : ' (agent)'}`;
    case 'extension':
      return `${a.name ?? 'An extension'} (extension)`;
    case 'automatic':
      return `${a.name ?? 'Automatic'}${a.name ? ' (automatic)' : ''}`;
    case 'device':
      return `${a.name ?? 'Another device'}${a.name ? ' (another device)' : ''}`;
  }
}
