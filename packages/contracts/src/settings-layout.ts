/**
 * ------------------------------------------------------------------
 *  Title    |  Settings rows: Reset layout
 *  Ref      |  docs/ux.md (Nothing can be lost) · settings-registry.ts
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The one row that puts every panel and window back
 *           |  where a new install has it, written here because
 *           |  settings-registry.ts is at its line limit (the ratchet
 *           |  in test/ratchets). It is appended to the registry and
 *           |  sits in Look, under Layout and bars.
 *  How      |  A Spec like any other row; the registry's own row()
 *           |  turns it into an entry. The type is imported only for
 *           |  its shape, so there is no import cycle at run time.
 * ------------------------------------------------------------------
 */

import type { Spec } from './settings-registry';

export const LAYOUT_SPECS: readonly Spec[] = [
  {
    id: 'look.resetLayout',
    section: 'Layout and bars',
    level: 'more',
    label: 'Reset layout',
    line: 'Put the sidebar, the side panel, the status bar and every window back where a new install has them.',
    help: 'Use it when something you hid or moved is out of reach. Your theme, text size and other settings are not touched.',
    control: { kind: 'custom', id: 'resetLayout' },
    phrases: [
      'reset layout',
      'lost the sidebar',
      'sidebar is gone',
      'settings button missing',
      'status bar missing',
      'put everything back',
      'hidden panels',
      'window off screen',
    ],
  },
];
