/**
 * ------------------------------------------------------------------
 *  Title    |  Measured facts for suggestions
 *  Ref      |  ST1 §5.7 (spec ST1) · ST1c
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A suggestion may only come from a figure measured on
 *           |  this computer. This keeps the one the frame governor
 *           |  can supply: how many frames were slow today while the
 *           |  light effects were on Auto.
 *  How      |  noteSlowFrame is one add on the governor's frame
 *           |  callback; the count is written to this browser when
 *           |  the page closes, never per frame. A new day starts at
 *           |  zero.
 *  Note     |  In the first download, so it is tiny and imports
 *           |  nothing. The figures never leave this browser.
 * ------------------------------------------------------------------
 */

const KEY = 'nvx.ancile.measure';
const day = () => new Date().toDateString();

let slow = 0;
try {
  const [d, n] = (localStorage.getItem(KEY) ?? '').split('|');
  if (d === day()) slow = Number(n) || 0;
} catch {
  /* nothing measured yet */
}

/** One frame took far longer than this display's own frame time. */
export const noteSlowFrame = (): void => {
  slow++;
};

/** Frames counted as slow today. */
export const slowFramesToday = (): number => slow;

if (typeof window !== 'undefined')
  window.addEventListener('pagehide', () => {
    try {
      localStorage.setItem(KEY, `${day()}|${slow}`);
    } catch {
      /* blocked: the count stands for this tab */
    }
  });
