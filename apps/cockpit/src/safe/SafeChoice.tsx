/**
 * ------------------------------------------------------------------
 *  Title    |  Safe mode, chosen on the start-up screen
 *  Ref      |  ST1 §5.5 (spec ST1) · ST1c
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  When Core stopped before opening your data, the
 *           |  start-up screen is the only thing there is. Here the
 *           |  person can say the app should open in safe mode once
 *           |  it starts again.
 *  How      |  A checkbox that sets or clears the tab's safe mode
 *           |  flag (app/userCss.ts reads it), so the choice is still
 *           |  there when the screen reloads the app.
 * ------------------------------------------------------------------
 */

import { safeMode } from '../app/userCss';

export function SafeChoice() {
  return (
    <label className="mute startup__note">
      <input
        type="checkbox"
        defaultChecked={safeMode()}
        onChange={(e) => {
          try {
            if (e.target.checked) sessionStorage.setItem('nvx.ancile.safe', '1');
            else sessionStorage.removeItem('nvx.ancile.safe');
          } catch {
            /* not kept */
          }
        }}
      />{' '}
      Open in safe mode once it starts
    </label>
  );
}
