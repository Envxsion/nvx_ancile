/**
 * ------------------------------------------------------------------
 *  Title    |  Settings: Follow a checkout
 *  Ref      |  BA1 (docs/desktop.md, Follow a checkout)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One row, in Settings → This computer → Desktop, for the
 *           |  desktop app only: run a local nvx_ancile checkout's
 *           |  build instead of the installed code, so new work on the
 *           |  integration branch shows up after a restart with no new
 *           |  installer. Off by default, and an advanced row.
 *  How      |  A Spec like any other row; the registry's own row()
 *           |  turns it into an entry, at the end of the list. The
 *           |  type is imported only for its shape, so there is no
 *           |  import cycle at run time. The row's control is a panel
 *           |  (followCheckout): the switch, the folder, what was
 *           |  rebuilt, and "Restart on the latest checkout". The value
 *           |  is not a preference: Core keeps it as a file the shell
 *           |  reads before Core exists (contracts/follow.ts).
 *  Note     |  Split from settings-registry.ts for the long-file ratchet.
 *           |  Only code comes from the checkout: the data, the database
 *           |  and the secrets stay the app's own, and updates from
 *           |  nvx.sh are paused while it is on.
 * ------------------------------------------------------------------
 */

import type { Spec } from './settings-registry';

export const FOLLOW_SPECS: readonly Spec[] = [
  {
    id: 'computer.followCheckout',
    section: 'Desktop',
    level: 'advanced',
    label: 'Follow a checkout',
    line: 'Run a local nvx_ancile checkout in this app, so new work shows up after a restart.',
    help: 'For people who build NVX Ancile. Services run from your checkout, rebuilt where it is older than its code. Your data stays put. Updates from nvx.sh are paused while this is on.',
    risk: 'safety',
    desktopOnly: true,
    control: { kind: 'panel', id: 'followCheckout' },
    phrases: [
      'follow a checkout',
      'run my checkout',
      'run the latest build',
      'use my git folder',
      'developer build',
      'run from source',
      'pick up merges',
      'restart on the latest checkout',
      'integration branch',
      'stop updating from nvx.sh',
    ],
    related: ['computer.updateChannel', 'computer.goBack'],
  },
];
