/**
 * ------------------------------------------------------------------
 *  Title    |  Layout actions
 *  Ref      |  docs/ux.md (Nothing can be lost)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The ways back for every part of the shell: show the
 *           |  sidebar, the side panel, the status bar or the
 *           |  terminal, and one "Reset layout" that puts the whole
 *           |  arrangement where a fresh install has it. The edge
 *           |  handles, the keys, Ctrl+K, Settings and the title bar
 *           |  all call these, so every route does the same thing.
 *  How      |  Plain functions over the stores (ui, prefs, terminal,
 *           |  workspace, artifact windows). Reset shows every part
 *           |  of the shell, the status bar included, so nothing is
 *           |  left hidden after it; widths, the terminal's height,
 *           |  the workspace's panes and every artifact window's
 *           |  place go back to their start. Your settings (theme,
 *           |  zoom, type) are not layout and are left alone.
 *  Note     |  Each says what it did in a quiet notice with the key
 *           |  that does it, so the way back is learned by using it.
 * ------------------------------------------------------------------
 */

import { DEFAULT_PREFERENCES } from '@nvx/contracts/prefs';
import { useArtifacts } from '../artifacts/store';
import { keyText } from '../keys/registry';
import { DEFAULT_HEIGHT, useTerminalUi } from '../terminal/store';
import { DEFAULT_LAYOUT } from '../workspace/presets';
import { applyLayout } from '../workspace/store';
import { notify } from './notify';
import { usePrefs } from './prefs';
import { useUi } from './ui';

const VIA = 'layout';

export function showStatusBar(): void {
  usePrefs.getState().set('appearance', { statusBar: true }, { via: VIA });
}

export function toggleStatusBar(): void {
  const on = usePrefs.getState().prefs.appearance.statusBar;
  usePrefs.getState().set('appearance', { statusBar: !on }, { via: VIA });
}

export function showTerminal(): void {
  useTerminalUi.getState().setOpen(true);
}

/** Every artifact window back in view, where it was before it was put away or lost. */
export function bringBackArtifactWindows(): void {
  useArtifacts.getState().gather();
}

export function resetLayout(): void {
  const d = DEFAULT_PREFERENCES.layout;
  // On a narrow window the sidebar is an overlay that starts closed: reset puts the wide choice back to open and
  // leaves the overlay as it is.
  const narrowNow = useUi.getState().railWide !== null;
  useUi.setState({
    railOpen: narrowNow ? useUi.getState().railOpen : true,
    railWide: narrowNow ? true : null,
    drawerOpen: true,
    sheetOpen: false,
    focusMode: false,
  });
  const prefs = usePrefs.getState();
  prefs.set('layout', { railWidth: d.railWidth, drawerWidth: d.drawerWidth }, { via: VIA });
  prefs.set('appearance', { statusBar: true }, { via: VIA });
  const term = useTerminalUi.getState();
  term.setOpen(false);
  term.setHeight(DEFAULT_HEIGHT);
  try {
    applyLayout(DEFAULT_LAYOUT, 'default');
  } catch {
    /* the workspace has not loaded yet: it starts from its default anyway */
  }
  const art = useArtifacts.getState();
  art.forgetPlacements();
  art.gather();
  notify({
    level: 'success',
    title: 'Layout reset',
    body: `The sidebar, the side panel and the status bar are back. ${keyText('layout.reset')} does this again.`,
  });
}
