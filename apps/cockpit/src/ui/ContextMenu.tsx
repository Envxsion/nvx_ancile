/**
 * ------------------------------------------------------------------
 *  Title    |  Right-click menu
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A menu for something that is only right-clicked (a
 *           |  quick setting). The same items, icons and styling as
 *           |  every other menu (ui/Menu.tsx).
 *  How      |  Aperture's ContextMenu parts (the menus family, UO1b)
 *           |  over the one item list. Its own module so a screen that
 *           |  only has "more" buttons does not carry the context-menu
 *           |  kit in the first download.
 * ------------------------------------------------------------------
 */

import { ContextMenu as CM } from '@nvx/aperture';
import type { ReactNode } from 'react';
import { Entries, type MenuEntry } from './Menu';

/** Right-click (or the context key) on anything. */
export function ContextMenu({ children, items }: { children: ReactNode; items: MenuEntry[] }) {
  return (
    <CM.Root modal={false}>
      <CM.Trigger asChild>{children}</CM.Trigger>
      <CM.Portal>
        <CM.Content>
          <Entries kit={CM} items={items} />
        </CM.Content>
      </CM.Portal>
    </CM.Root>
  );
}
