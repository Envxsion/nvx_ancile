/**
 * ------------------------------------------------------------------
 *  Title    |  The sky dial
 *  Ref      |  ST1 §13 "A small sky dial beside the clock" (ST1e)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A quiet 20 px glyph that shows where the sun or the
 *           |  moon is in the day, in the colour of the sky, with the
 *           |  phase in its tooltip. It sits beside the clock in the
 *           |  status bar; where the status bar's clock is off, in the
 *           |  title bar's actions, so it never adds a word to the
 *           |  page.
 *  How      |  Static markup. The light cycle (engine.ts) finds it
 *           |  through useLightTarget('dial') and moves the sun, the
 *           |  moon and the sky colour once a minute, and sets its
 *           |  label. It is hidden until the light cycle runs
 *           |  (shell.css), so nothing appears and then goes.
 *  Note     |  New always-visible: one 20 px glyph, no text. The reason
 *           |  is the phase of the day at a glance
 *           |  (ST1 §13). It is not interactive.
 * ------------------------------------------------------------------
 */

import { useLightTarget } from './targets';

export function SkyDial() {
  const ref = useLightTarget('dial');
  return (
    <span ref={ref} className="lc-dial" role="img" aria-label="Light">
      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
        <path className="lc-sky" d="M2 14A8 8 0 0 1 18 14Z" />
        <path className="lc-arc" d="M2 14A8 8 0 0 1 18 14" />
        <path className="lc-hz" d="M1 14H19" />
        <g className="lc-sun">
          <circle r="2.4" />
        </g>
        <g className="lc-moon" style={{ display: 'none' }}>
          <path d="M-1.6-2.6a2.9 2.9 0 1 0 3.2 3.9a2.2 2.2 0 0 1-3.2-3.9Z" />
        </g>
      </svg>
    </span>
  );
}
