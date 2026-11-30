/**
 * ------------------------------------------------------------------
 *  Title    |  The key gate
 *  Ref      |  WS4 (focus and keyboard routing between panes)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  With two threads side by side, a thread's own keys
 *           |  (e, r, j, k...) must reach the one you are in, not the
 *           |  one mounted last.
 *  How      |  The tiler wraps each pane in a KeyGate; useBinding and
 *           |  useBindings (dispatch.ts) attach only while their gate
 *           |  is open. Opening a gate re-attaches its handlers, which
 *           |  makes them the most recent, so they win.
 *  Note     |  Outside any pane the gate is open, so nothing else
 *           |  changes. Ctrl+K, the composer and the terminal keep
 *           |  their keys: the composer and the terminal handle their
 *           |  own keys in their own elements.
 * ------------------------------------------------------------------
 */

import { createContext } from 'react';

export const KeyGate = createContext(true);
