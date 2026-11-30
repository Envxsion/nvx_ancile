/**
 * ------------------------------------------------------------------
 *  Title    |  Safe mode, started
 *  Ref      |  ST1 §5.5 (spec ST1) · ST1c
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Put the Cockpit in safe mode: the default look, no
 *           |  custom CSS, no extensions. Notebooks, keys and models
 *           |  are not touched.
 *  How      |  The first paint is already plain (state/prefs.ts and
 *           |  app/userCss.ts check safeMode()); this adds the part
 *           |  that needs code: the layer a "Find the cause" step
 *           |  draws, and the extensions off. It draws only; nothing
 *           |  stored changes.
 * ------------------------------------------------------------------
 */

import { drawSafe } from './bisect';

let stop: (() => void) | null = null;

export function startSafe(): void {
  stop ??= drawSafe();
}

export function endSafe(): void {
  stop?.();
  stop = null;
}
