/**
 * ------------------------------------------------------------------
 *  Title    |  Edge handles
 *  Ref      |  docs/ux.md (Nothing can be lost) · QU1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A hidden sidebar, side panel or status bar leaves a
 *           |  small grip on the edge it was on, so the way back is
 *           |  where the thing was. Focus mode leaves one too, that
 *           |  ends it. Each is a real button with a name, a tooltip
 *           |  that gives its key, and a target a finger can hit.
 *  How      |  The sidebar and side panel grips sit on the left and
 *           |  right edges of the main area (the rail's column and the
 *           |  drawer's are zero wide while hidden); the status bar's
 *           |  grip is the strip along the bottom the hidden bar
 *           |  leaves. All three call the same functions as the keys,
 *           |  Ctrl+K and the title bar (state/ui.ts, layoutActions).
 *  Note     |  Quiet by default: a grip is a hairline-weight mark, no
 *           |  words, until it is hovered or focused. Nothing is drawn
 *           |  for a panel that is showing, and the side panel's grip
 *           |  appears only where a side panel could be (beside a
 *           |  thread or a notebook, on a screen wide enough to dock it).
 * ------------------------------------------------------------------
 */

import { useUi } from '../state/ui';
import { Tip } from '../ui/primitives';

/** The sidebar's grip (or, in focus mode, the way out of it) and the side panel's, inside the main area. */
export function EdgeHandles({ sidePanel }: { sidePanel: boolean }) {
  const railOpen = useUi((s) => s.railOpen);
  const drawerOpen = useUi((s) => s.drawerOpen);
  const focusMode = useUi((s) => s.focusMode);
  const showRail = useUi((s) => s.showRail);
  const showDrawer = useUi((s) => s.showDrawer);
  const toggleFocus = useUi((s) => s.toggleFocus);
  const railAway = focusMode || !railOpen;
  return (
    <>
      {railAway ? (
        <Tip
          label={focusMode ? 'Leave focus mode' : 'Show sidebar'}
          binding={focusMode ? 'view.focus' : 'rail.toggle'}
          side="right"
        >
          <button
            type="button"
            className="edge edge--rail"
            aria-label={focusMode ? 'Leave focus mode' : 'Show sidebar'}
            onClick={focusMode ? toggleFocus : showRail}
          >
            <span className="edge__grip" aria-hidden="true" />
          </button>
        </Tip>
      ) : null}
      {sidePanel && !focusMode && !drawerOpen ? (
        <Tip label="Show side panel" binding="drawer.toggle" side="left">
          <button
            type="button"
            className="edge edge--drawer"
            aria-label="Show side panel"
            onClick={showDrawer}
          >
            <span className="edge__grip" aria-hidden="true" />
          </button>
        </Tip>
      ) : null}
    </>
  );
}

/** The strip a hidden status bar leaves along the bottom: press it and the bar is back. */
export function StatusPeek({ onShow }: { onShow: () => void }) {
  return (
    <Tip label="Show status bar" binding="status.toggle" side="top">
      <button type="button" className="edge edge--status" aria-label="Show status bar" onClick={onShow}>
        <span className="edge__grip" aria-hidden="true" />
      </button>
    </Tip>
  );
}
