/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: running a plan
 *  Ref      |  K2a · grammar.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Do what a plain-language request's preview said, step by
 *           |  step, with the same functions the rest of the app uses.
 *  How      |  A place is opened with the router; a pane is shown or
 *           |  hidden through the stores the panes already read; a
 *           |  command is the palette's own (so its Undo, its checks
 *           |  and the permission gate are the ones it always has);
 *           |  focus moves once the bar has closed and handed focus
 *           |  back. A find keeps the bar open with the results.
 * ------------------------------------------------------------------
 */

import { focusRegion } from '../keys/nav';
import { useUi } from '../state/ui';
import { useTerminalUi } from '../terminal/store';
import type { PaneId, Plan, RegionId, Step } from './grammar';
import type { Go } from './types';

export interface PlanDeps {
  navigate: (go: Go) => void;
  /** Run one of Keystone's verbs by id; false when there is none by that id. */
  command: (id: string) => boolean;
  setWorld: (world: 'day' | 'night' | 'system') => void;
  /** Show the results of a find in the bar. */
  find: (step: Extract<Step, { do: 'search' }>) => void;
}

const DRAWER_TABS: Partial<Record<PaneId, 'sources' | 'notes' | 'tree' | 'evidence' | 'task'>> = {
  sources: 'sources',
  notes: 'notes',
  tree: 'tree',
  evidence: 'evidence',
  task: 'task',
};

export function showPane(pane: PaneId, show: boolean): void {
  if (pane === 'terminal') {
    useTerminalUi.getState().setOpen(show);
    return;
  }
  if (pane === 'sidebar') {
    useUi.setState({ railOpen: show });
    return;
  }
  if (pane === 'side-panel') {
    useUi.setState({ drawerOpen: show });
    return;
  }
  const tab = DRAWER_TABS[pane];
  if (tab) {
    if (show) useUi.getState().openDrawer(tab);
    else useUi.setState({ drawerOpen: false });
  }
}

/** Move focus to a part of the window, after the bar has given focus back. */
export function focusLater(region: RegionId, delay = 60): void {
  setTimeout(() => {
    if (region === 'terminal') {
      useTerminalUi.getState().setOpen(true);
      setTimeout(
        () =>
          document
            .querySelector<HTMLTextAreaElement>('.term-screen textarea, .xterm-helper-textarea')
            ?.focus(),
        delay,
      );
      return;
    }
    focusRegion(region);
  }, delay);
}

/** Run the steps. Returns whether the bar should stay open (a find shows its results there). */
export function executePlan(plan: Plan, deps: PlanDeps): { stays: boolean; missing: string[] } {
  let stays = false;
  const missing: string[] = [];
  for (const step of plan.steps) {
    switch (step.do) {
      case 'navigate':
        deps.navigate(step.go);
        break;
      case 'search':
        deps.find(step);
        stays = true;
        break;
      case 'pane':
        showPane(step.pane, step.show);
        break;
      case 'focus':
        focusLater(step.region);
        break;
      case 'command':
        if (!deps.command(step.id)) missing.push(step.id);
        break;
      case 'world':
        deps.setWorld(step.world);
        break;
    }
  }
  return { stays, missing };
}
