/**
 * ------------------------------------------------------------------
 *  Title    |  The notice's menu
 *  Ref      |  CX1 §2 (Notification) · UX2 · NT2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hand the menu what a row of the notification centre
 *           |  can do: open where it points, mark it read, and go to
 *           |  the notification settings.
 *  How      |  A pure function of the notice and the centre's own
 *           |  handlers, the same ones j, k and Enter use.
 * ------------------------------------------------------------------
 */

import type { Bindings, MenuTarget } from '../model';

export interface NotificationMenuCtx {
  id: string;
  read: boolean;
  /** Where the notice points, when it points anywhere. */
  open?: () => void;
  markRead: () => void;
  settings: () => void;
}

export function notificationBindings(c: NotificationMenuCtx): Bindings {
  return {
    ...(c.open ? { open: c.open } : {}),
    'mark-read': c.markRead,
    'notification-settings': c.settings,
  };
}

export function notificationTarget(c: NotificationMenuCtx): MenuTarget {
  return {
    kind: 'notification',
    id: c.id,
    facts: c.read ? [] : ['unread'],
    bindings: notificationBindings(c),
  };
}
