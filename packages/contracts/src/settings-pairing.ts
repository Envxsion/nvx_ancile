/**
 * ------------------------------------------------------------------
 *  Title    |  The Paired browsers setting
 *  Ref      |  docs/api.md (Pairing routes) · settings-registry.ts
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Settings, This computer, Paired browsers: every browser
 *           |  and window that can act as the owner, when it was paired
 *           |  and last used, with Remove. One row of the registry,
 *           |  kept beside the pairing shapes (session.ts) so the
 *           |  registry file, which is over its line limit, does not
 *           |  grow for it.
 *  Note     |  Spread into the registry's This computer rows.
 * ------------------------------------------------------------------
 */

import type { Spec } from './settings-registry';

export const PAIRING_SPECS: Spec[] = [
  {
    id: 'computer.pairedBrowsers',
    section: 'Paired browsers',
    level: 'more',
    label: 'Paired browsers',
    line: 'The browsers and windows that can act as you, when each was paired and last used.',
    help: 'Remove one and it is signed out at once. A browser is paired only when you confirm it, in a window that is already connected.',
    risk: 'safety',
    control: { kind: 'panel', id: 'pairedBrowsers' },
    phrases: [
      'paired browsers',
      'connected browsers',
      'sign out a browser',
      'remove a browser',
      'who can approve',
      'pnpm pair',
      'connect this browser',
      'pairing',
    ],
  },
];
