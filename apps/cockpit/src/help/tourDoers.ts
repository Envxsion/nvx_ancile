/**
 * ------------------------------------------------------------------
 *  Title    |  "Do it for me"
 *  Ref      |  H4 (spec W1-H4) section 2 · CX1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Let a tour card do the step it describes, the way a
 *           |  click on the same thing would, and say how to take it
 *           |  back.
 *  How      |  A step names an action of the CX1 registry; this table
 *           |  says how the Cockpit does that action with no object
 *           |  picked. Each does what the button itself does (opens
 *           |  the same picker, goes to the same screen), so it passes
 *           |  the same gates. It returns an undo, or nothing when
 *           |  there is nothing to take back.
 *  Note     |  Only read and write actions are here: a tour never
 *           |  answers an approval, grants or changes a permission, or
 *           |  changes a privacy value (a test checks the risk class
 *           |  of every action a tour names).
 * ------------------------------------------------------------------
 */

import { useUi } from '../state/ui';

export interface DoCtx {
  go: (to: string) => void;
  /** Where the person is now, to come back to on Undo. */
  here: string;
  /** The step's `to`. */
  to?: string | undefined;
}

type Doer = (c: DoCtx) => (() => void) | undefined;

export const DOERS: Readonly<Record<string, Doer>> = {
  // The picker is the palette's models list, the same as the M key.
  'model-and-effort': () => {
    useUi.getState().openPalette('models');
    return () => useUi.getState().closePalette();
  },
  'open-settings': (c) => {
    c.go(c.to ?? '/settings');
    return () => c.go(c.here);
  },
  'new-thread': (c) => {
    c.go('/');
    return () => c.go(c.here);
  },
};

export const canDo = (action: string | undefined): boolean => !!action && action in DOERS;
