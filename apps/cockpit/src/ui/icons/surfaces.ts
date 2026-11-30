/**
 * ------------------------------------------------------------------
 *  Title    |  Icons: the controls of the surfaces that name theirs
 *  Ref      |  D13 ("No icon means two different actions") · test/iconTwins.test.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Where a surface's controls are a handful that sit
 *           |  together (the composer's row, the rail's places),
 *           |  the glyph each wears is named here, once, and the
 *           |  component reads it from here. The build check reads
 *           |  the same table, so a second control cannot take a
 *           |  glyph another already wears on that surface without
 *           |  a test failing.
 *  How      |  SURFACE_ICONS is surface -> action -> glyph. The
 *           |  object menus are not listed: their glyphs are in the
 *           |  action registry (packages/contracts/src/actions.ts)
 *           |  and the check reads them there.
 * ------------------------------------------------------------------
 */

import type { IconName } from './index';

/** The composer's row: what is attached, how hard to think, who answers, and send or stop. */
export const COMPOSER_ICONS = {
  attach: 'attach',
  image: 'image',
  compare: 'compare',
  effort: 'effort',
  thinking: 'growth',
  stop: 'stop',
  send: 'send',
} as const satisfies Record<string, IconName>;

/** The places in the rail that are not a notebook or a thread. */
export const RAIL_ICONS = {
  flows: 'flow',
  automations: 'routine',
  archive: 'archive',
  settings: 'settings',
  newThread: 'plus',
  /** Display: how threads are grouped and what a row says (the sidebar's one options button). */
  display: 'toggles',
  hide: 'panelLeft',
  filter: 'search',
} as const satisfies Record<string, IconName>;

/**
 * The title bar's buttons. Quick settings wears the two switches (the glyph drawn for it), not the
 * sliders that Settings wears at the sidebar's foot, so the two are never mistaken for each other.
 */
export const TITLEBAR_ICONS = {
  sidebar: 'panelLeft',
  search: 'search',
  guide: 'book',
  settings: 'toggles',
  notices: 'bell',
} as const satisfies Record<string, IconName>;

/** The terminal tile: the dock's controls, tabs and the question's way back in. */
export const TERMINAL_ICONS = {
  terminal: 'terminal',
  newShell: 'plus',
  stop: 'stop',
  hide: 'chevronDown',
  closeTab: 'close',
  readOnly: 'lock',
  startAgain: 'play',
} as const satisfies Record<string, IconName>;

export const SURFACE_ICONS: Readonly<Record<string, Readonly<Record<string, IconName>>>> = {
  'the composer': COMPOSER_ICONS,
  'the rail': RAIL_ICONS,
  'the title bar': TITLEBAR_ICONS,
  'the terminal': TERMINAL_ICONS,
};
