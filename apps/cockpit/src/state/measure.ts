/**
 * ------------------------------------------------------------------
 *  Title    |  The reading measure
 *  Ref      |  UX1a · DESIGN §13.13
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  How long a line of an answer is, whatever the width
 *           |  of the screen: 60 to 80 characters, so a wide screen
 *           |  gets more room beside the thread, never longer lines.
 *  How      |  Reading width (Settings, Answers) picks a number of
 *           |  characters; `--measure` carries it in `ch`, and the
 *           |  thread's column and its composer share it. `Full` is
 *           |  the person's own choice to use the whole column; it is
 *           |  the only one outside the range. `charsPerLine` is the
 *           |  same sum the CSS does, for tests and the gallery.
 *  Note     |  A character of prose (letters and spaces) is about
 *           |  0.45 of the reading size wide for the interface face;
 *           |  `ch` in CSS is the width of a zero, 0.57, so N characters
 *           |  are drawn as N * 0.8 ch (CH_PER_CHAR, aperture prefs.ts,
 *           |  which writes `--measure`). Left as N ch, a line at the
 *           |  default 72 held about 90 characters. thread.css holds
 *           |  prose to `--measure` inside the wide column.
 * ------------------------------------------------------------------
 */

export const MEASURE_MIN = 60;
export const MEASURE_MAX = 80;

/** Reading width to characters per line; 0 is Full (the whole column). */
export const READ_W = { narrow: 60, normal: 72, wide: 80, full: 0 } as const;
export type ReadWidth = keyof typeof READ_W;

/** The thread's side gutters at a pane width (thread.css: clamp(16px, 4cqi, 48px)). */
export const gutterOf = (paneWidth: number): number => Math.min(48, Math.max(16, paneWidth * 0.04));

/** The room a tool rail takes beside the prose (thread.css: --sp-7 + --sp-4). */
export const RAIL = 48 + 16;

/** The width of an average character of prose, as a share of the reading size (a zero, which `ch` is, is 0.57). */
export const CHAR_EM = 0.45;

/**
 * How many characters a line of an answer holds in a pane `paneWidth` wide at `readSize`: the setting's
 * measure, or less when the pane has not got the room. Never more than the setting says, so never above 80
 * unless the person chose Full.
 */
export function charsPerLine(paneWidth: number, readSize: number, width: ReadWidth = 'normal'): number {
  const column = Math.max(0, paneWidth - 2 * gutterOf(paneWidth) - RAIL);
  const fits = column / (readSize * CHAR_EM);
  const chosen = READ_W[width];
  return Math.floor(chosen === 0 ? fits : Math.min(chosen, fits));
}
