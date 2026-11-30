/**
 * ------------------------------------------------------------------
 *  Title    |  Palette commands: the way back for every panel
 *  Ref      |  docs/ux.md (Nothing can be lost)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show or hide the sidebar, the side panel and the status
 *           |  bar, Reset layout, and bring back artifact windows:
 *           |  the commands that make Ctrl+K a way back for anything
 *           |  that was hidden.
 *  How      |  Each says which way it goes now ("Show sidebar" when it
 *           |  is hidden, "Hide sidebar" when it is showing), read
 *           |  from the stores when the palette builds its list. They
 *           |  call the same functions as the keys, the grips, the
 *           |  title bar's More menu and Settings (state/ui.ts,
 *           |  state/layoutActions.ts). Their own file because
 *           |  Palette.tsx is at its line limit (the ratchet in
 *           |  contracts/test/ratchets).
 * ------------------------------------------------------------------
 */

import { useArtifacts } from '../artifacts/store';
import { bringBackArtifactWindows, resetLayout, toggleStatusBar } from '../state/layoutActions';
import { usePrefs } from '../state/prefs';
import { useUi } from '../state/ui';
import type { IconName } from '../ui/Icon';

/** The shape of a palette command (Palette.tsx's `Cmd`), for the part of it these use. */
export interface LayoutCmd {
  id: string;
  label: string;
  icon: IconName;
  binding?: string;
  words?: string;
  run: () => unknown;
  when?: boolean;
}

export function layoutCommands(): LayoutCmd[] {
  const ui = useUi.getState();
  return [
    {
      id: 'rail',
      label: ui.railOpen && !ui.focusMode ? 'Hide sidebar' : 'Show sidebar',
      icon: 'panelLeft',
      binding: 'rail.toggle',
      words: 'sidebar rail left navigation threads notebooks settings bring back hidden lost',
      run: () => useUi.getState().toggleRail(),
    },
    {
      id: 'drawer',
      label: ui.drawerOpen && !ui.focusMode ? 'Hide side panel' : 'Show side panel',
      icon: 'panelRight',
      binding: 'drawer.toggle',
      words: 'drawer right sources notes tree evidence bring back hidden lost',
      run: () => useUi.getState().toggleDrawer(),
    },
    {
      id: 'status-bar',
      label: usePrefs.getState().prefs.appearance.statusBar ? 'Hide status bar' : 'Show status bar',
      icon: 'layout',
      binding: 'status.toggle',
      words: 'bottom bar footer usage spend running health bring back hidden lost',
      run: toggleStatusBar,
    },
    {
      id: 'reset-layout',
      label: 'Reset layout',
      icon: 'layout',
      binding: 'layout.reset',
      words:
        'put everything back lost hidden missing sidebar side panel status bar terminal windows default arrangement repair',
      run: resetLayout,
    },
    {
      id: 'artifact-windows',
      label: 'Bring back artifact windows',
      icon: 'floatWindow',
      words: 'artifact window chip minimised lost off screen tab dock float',
      when: useArtifacts.getState().windows.length > 0,
      run: bringBackArtifactWindows,
    },
  ];
}
