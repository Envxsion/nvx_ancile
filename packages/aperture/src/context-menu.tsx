/**
 * ------------------------------------------------------------------
 *  Title    |  ContextMenu (the parts)
 *  Ref      |  UO1b · menu.tsx
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The menus family opened by a right click, the menu key
 *           |  or a long press: the same parts and the same surface as
 *           |  DropdownMenu.
 *  How      |  Radix ContextMenu through menuParts(). Its own module so
 *           |  the context-menu kit stays out of a screen that only has
 *           |  "more" buttons.
 * ------------------------------------------------------------------
 */

import * as CM from '@radix-ui/react-context-menu';
import { type MenuKit, menuParts } from './menu';

/** A right-click menu: `ContextMenu.Root`, `.Trigger`, `.Content`, `.Item` and the rest. */
export const ContextMenu = /* @__PURE__ */ menuParts(CM as unknown as MenuKit);
