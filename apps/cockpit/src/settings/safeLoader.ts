/**
 * ------------------------------------------------------------------
 *  Title    |  Where the safe mode code is loaded from
 *  Ref      |  ST1 5.4, 5.5 (spec ST1) · ST1c
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The first download holds none of safe mode's code.
 *           |  Every caller in it reaches that code through these
 *           |  two loaders, so each chunk is named once.
 *  How      |  safeLight: the notice and the good-start stamp.
 *           |  safeUi: the banner, the bisect and the start-up
 *           |  screen's choice.
 * ------------------------------------------------------------------
 */

export const safeLight = () => import('../safe/light');
export const safeUi = () => import('../safe/ui');
