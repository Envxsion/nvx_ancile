/**
 * ------------------------------------------------------------------
 *  Title    |  The switcher's door
 *  Ref      |  KB1 (Free part; spec SB4)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw nothing until Ctrl+Tab (or Alt+Q) is pressed, then
 *           |  bring in the switcher.
 *  How      |  The switcher's code and style are a chunk of their own:
 *           |  they load the first time it opens, so the first
 *           |  download carries only this door and switcherState.ts.
 * ------------------------------------------------------------------
 */

import { lazyHost } from '../ui/lazyHost';
import { useSwitcher } from './switcherState';

const Switcher = lazyHost(() => import('./Switcher'), 'Switcher');

export function SwitcherHost() {
  const open = useSwitcher((s) => s.open);
  return open ? <Switcher /> : null;
}
