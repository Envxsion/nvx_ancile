/**
 * ------------------------------------------------------------------
 *  Title    |  The layout actions, runnable by id
 *  Ref      |  WS4 §9 (commands Keystone finds) · CX1 action registry
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What each layout action in the registry does, by its
 *           |  id, for Keystone (K2a) and any other caller: the
 *           |  presets, save, reset, export, import, a notebook
 *           |  keeping its layout, and opening Usage or Activity as a
 *           |  pane. The tiler's moves that have keys (split, focus,
 *           |  move, close) run through their key bindings instead
 *           |  (`pane.*`, registered by the workspace).
 *  How      |  `runLayoutAction(id, ctx)` returns false for an id it
 *           |  does not know, so a caller can fall through.
 * ------------------------------------------------------------------
 */

import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { openA2uiFromPicker } from '../surfaces/a2ui/openFile';
import { useTerminalUi } from '../terminal/store';
import { openDialog } from './dialogs';
import { currentHidden, showHidden } from './hidden';
import { DEFAULT_LAYOUT, PRESETS } from './presets';
import { closeSide, openSide, SIDE_KINDS } from './sideSpace';
import { applyLayout, change, keepForNotebook, sideContext, useWorkspace } from './store';
import { labelOf } from './surfaces';
import { freshPick, open } from './tree';

export const LAYOUT_ACTION_IDS = [
  'layout-writing',
  'layout-coding',
  'layout-research',
  'save-layout',
  'reset-layout',
  'export-layout',
  'import-layout',
  'notebook-keeps-layout',
  'open-usage-pane',
  'open-activity-pane',
  'open-cited-pane',
  'open-why-pane',
  'open-steps-pane',
  'open-second-thread',
  'close-side-space',
  'open-agents-pane',
  'open-a2ui-file',
  'show-hidden-pane',
] as const;
export type LayoutActionId = (typeof LAYOUT_ACTION_IDS)[number];

const SIDE_ACTIONS: Record<string, string> = {
  'open-cited-pane': 'panel:cited',
  'open-why-pane': 'panel:why',
  'open-steps-pane': 'panel:steps',
};

/** The side space shows beside a thread or a notebook; elsewhere there is nothing for it to follow. */
function sideAction(id: string, contextual: boolean | undefined): boolean {
  if (contextual === false) {
    notify({
      level: 'info',
      title: 'Open a thread first',
      body: 'The panes beside the thread follow the thread you are reading.',
    });
    return true;
  }
  const cls = sideContext()?.cls ?? 'desktop';
  if (id === 'close-side-space') {
    change(closeSide, { say: 'Closed everything beside the thread' });
    return true;
  }
  if (id === 'open-second-thread') {
    change((l) => openSide(l, freshPick(l), cls), { say: 'Choose a thread to open beside this one' });
    return true;
  }
  const surface = SIDE_ACTIONS[id] as string;
  const label = SIDE_KINDS.find((k) => k.surface === surface)?.label ?? labelOf(surface);
  change((l) => openSide(l, surface, cls), { say: `${label} opened beside the thread` });
  return true;
}

/**
 * Run a layout action. `notebookId` is the notebook on screen, for "Keep this layout for this notebook";
 * `contextual` says whether a thread or a notebook is on screen, for the panes beside the thread.
 */
export function runLayoutAction(
  id: string,
  ctx: { notebookId?: string | null; contextual?: boolean } = {},
): boolean {
  if (id in SIDE_ACTIONS || id === 'open-second-thread' || id === 'close-side-space')
    return sideAction(id, ctx.contextual);
  const preset = PRESETS.find((p) => `layout-${p.id}` === id);
  if (preset) {
    applyLayout(preset.layout, preset.name);
    if (preset.show.panels && !useUi.getState().drawerOpen) useUi.getState().toggleDrawer();
    if (preset.show.terminal) useTerminalUi.getState().setOpen(true);
    return true;
  }
  switch (id) {
    case 'save-layout':
      openDialog('save');
      return true;
    case 'export-layout':
      openDialog('export');
      return true;
    case 'import-layout':
      openDialog('import');
      return true;
    case 'reset-layout':
      applyLayout(DEFAULT_LAYOUT, 'default');
      return true;
    case 'notebook-keeps-layout': {
      const nb = ctx.notebookId;
      if (!nb) return false;
      keepForNotebook(nb, !useWorkspace.getState().notebooks[nb]);
      return true;
    }
    case 'open-usage-pane':
      return change((l) => open(l, 'usage'), { say: 'Usage opened' }) || true;
    case 'open-activity-pane':
      return change((l) => open(l, 'activity'), { say: 'Activity opened' }) || true;
    case 'show-hidden-pane': {
      // PL1: the way back for whatever went away last: a closed pane first, then what folded or minimised.
      const h = currentHidden()[0];
      if (!h) {
        notify({ level: 'info', title: 'Nothing is hidden', body: 'Every pane you opened is on screen.' });
        return true;
      }
      showHidden(h, labelOf(h.surface));
      return true;
    }
    case 'open-agents-pane':
      return change((l) => open(l, 'agents'), { say: 'Agents opened' }) || true;
    case 'open-a2ui-file':
      return openA2uiFromPicker();
    default:
      return false;
  }
}
