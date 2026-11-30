/**
 * ------------------------------------------------------------------
 *  Title    |  The workspace in the shell
 *  Ref      |  WS1, WS4 (spec WS4a §2)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Put the tiler in the middle of the shell and give it
 *           |  the real surfaces: the screen the address opened, the
 *           |  side panel's tabs, the terminal, other threads,
 *           |  Activity and Usage. Keep the shell's own state and the
 *           |  layout in step.
 *  How      |  The side panel and the terminal keep their own open or
 *           |  hidden state (useUi, useTerminalUi), so `]`-style keys,
 *           |  Alt 1 to 3, Ctrl+` and every "open Sources" elsewhere
 *           |  work as before: the tiler shows or hides those panes,
 *           |  and places them where the layout says (the side panel
 *           |  joins its tabs or docks right; the terminal docks at
 *           |  the bottom). Side panels show beside a thread or a
 *           |  notebook only, as the drawer did. A notebook may keep
 *           |  its own layout. Small screens and tablets keep one pane:
 *           |  the side panel and the terminal are sheets, as before,
 *           |  and other panes open from the Panes button.
 *  Note     |  The screen itself comes in through a context, so the
 *           |  workspace never re-renders it on a layout change.
 * ------------------------------------------------------------------
 */

import { useRouterState } from '@tanstack/react-router';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import { useBinding } from '../keys/dispatch';
import { registerVerb } from '../keystone/verbs';
import { useNotebooks, useThread, useThreads } from '../lib/data';
import { openInNewWindow } from '../lib/newWindow';
import { useTaskState } from '../lib/taskstate';
import { useLinkedRepo, useRepoScope, useRepos } from '../repos/data';
import { SHELL_BREAKS, useDeviceClass, useDisplayClass, useInputMode, useWindowBelow } from '../runtime';
import { notify } from '../state/notify';
import { usePrefs } from '../state/prefs';
import { type DrawerTab, useUi } from '../state/ui';
import { useTerminalUi } from '../terminal/store';
import { useBranchLayer } from '../tree/store';
import { lazyHost } from '../ui/lazyHost';
import type { MenuEntry } from '../ui/Menu';
import { LAYOUT_ACTION_IDS, runLayoutAction } from './commands';
import { openDialog, useLayoutDialog } from './dialogs';
import { DEFAULT_LAYOUT, PRESETS } from './presets';
import { isSidePanel, SIDE_KINDS } from './sideSpace';
import {
  applyLayout,
  change,
  enterNotebook,
  forgetClosed,
  keepForNotebook,
  loadWorkspace,
  noteClosed,
  setSideContext,
  syncFromCore,
  tell,
  useWorkspace,
} from './store';
import { labelOf } from './surfaces';
import { close, groupOf, has, open, surfacesOf, VIEW } from './tree';
import { Workspace } from './Workspace';

// Every pane but the screen, and the private-notebook watch, come in a chunk after the shell (PaneContent.tsx).
const SurfaceContent = lazyHost(() => import('./PaneContent'), 'SurfaceContent');
const PrivateWatch = lazyHost(() => import('./PaneContent'), 'PrivateWatch');
const LayoutDialogs = lazyHost(() => import('./LayoutDialogs'), 'LayoutDialogs');
const PanesSheet = lazyHost(() => import('./PanesSheet'), 'PanesSheet');

/** The screen the address opened, handed to the view pane without re-rendering the workspace. */
const Screen = createContext<ReactNode>(null);
function ScreenSlot() {
  return <>{useContext(Screen)}</>;
}

const PANEL_TABS: readonly DrawerTab[] = ['sources', 'notes', 'tree', 'evidence', 'task', 'repo', 'branches'];
const isPanel = (s: string) => s.startsWith('panel:');
const panelOf = (s: string) => s.slice(6) as DrawerTab;

/** A route that shows the side panel: a thread or a notebook, but not the flow editor's full canvas. */
export const isContextual = (pathname: string): boolean =>
  (pathname.startsWith('/t/') || pathname.startsWith('/n/')) && !/^\/n\/[^/]+\/flow/.test(pathname);

/** The side panel's tabs that appear only when they have something to say (as the drawer did). */
function usePanelAvailability(threadId: string | undefined) {
  const demo = useUi((s) => s.demo);
  const repos = useRepos();
  const linked = useLinkedRepo(useRepoScope());
  const task = useTaskState(demo ? undefined : threadId);
  return {
    repo: !demo && ((repos.data?.length ?? 0) > 0 || !!linked.data),
    task: !demo && !!threadId && !!task.data?.shown,
  };
}

/** The address for a surface in a window of its own. */
export function popOutPath(surface: string, pathname: string): string {
  if (surface === VIEW) return pathname;
  if (surface.startsWith('thread:')) return `/t/${surface.slice(7)}`;
  const base = isPanel(surface) && isContextual(pathname) ? pathname : '/';
  return `${base}?pane=${encodeURIComponent(surface)}`;
}

function renderSurface(surface: string): ReactNode {
  return surface === VIEW ? <ScreenSlot /> : <SurfaceContent surface={surface} />;
}

/* ---- the workspace in the shell ---------------------------------------------------------- */

let loaded = false;

/** The pane a popped-out window shows, from `?pane=`. */
function soloFromAddress(): string | null {
  if (typeof window === 'undefined') return null;
  const v = new URLSearchParams(window.location.search).get('pane');
  return v && /^(terminal|activity|usage|panel:[a-z]+|thread:[A-Za-z0-9_-]+)$/.test(v) ? v : null;
}

export function AppWorkspace({ screen, title }: { screen: ReactNode; title: string }) {
  if (!loaded) {
    loaded = true;
    const prefs = usePrefs.getState().prefs.layout;
    loadWorkspace(
      {
        drawerWidth: prefs.drawerWidth,
        drawerTab: prefs.drawerTab,
        terminalHeight: useTerminalUi.getState().height,
      },
      soloFromAddress(),
    );
  }
  useEffect(() => void syncFromCore(), []);
  // A terminal popped out into a window of its own: that window's terminal is the one showing.
  const solo = useWorkspace((s) => s.solo);
  useEffect(() => {
    if (solo === 'terminal') useTerminalUi.getState().setOpen(true);
  }, [solo]);

  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const tablet = useDeviceClass() === 'tablet';
  const narrow = useWindowBelow(SHELL_BREAKS.drawerSheet) || tablet;
  const touch = useInputMode() === 'touch';
  const reading = usePrefs((s) => s.prefs.reading.size);
  const density = usePrefs((s) => s.prefs.layout.density);
  const statusBar = usePrefs((s) => s.prefs.appearance.statusBar);
  const minimum = useMemo(() => ({ readSize: reading, density, touch }), [reading, density, touch]);

  const drawerOpen = useUi((s) => s.drawerOpen);
  const drawerTab = useUi((s) => s.drawerTab);
  const drawerTabAt = useUi((s) => s.drawerTabAt);
  const focusMode = useUi((s) => s.focusMode);
  const terminalOpen = useTerminalUi((s) => s.open);
  const contextual = isContextual(pathname);
  const threadId = pathname.startsWith('/t/') ? pathname.split('/')[2] : undefined;
  const avail = usePanelAvailability(threadId);

  const hide = useCallback(
    (s: string) => {
      if (focusMode) return s !== VIEW;
      if (s === 'terminal') return !terminalOpen;
      if (!isPanel(s)) return false;
      // The panes beside the thread follow the thread, whatever the drawer says (UX1a).
      if (isSidePanel(s)) return !contextual;
      if (!drawerOpen || !contextual) return true;
      const k = panelOf(s);
      return (
        (k === 'task' && !avail.task && drawerTab !== 'task') ||
        (k === 'repo' && !avail.repo && drawerTab !== 'repo') ||
        (k === 'branches' && !avail.repo && drawerTab !== 'branches')
      );
    },
    [focusMode, terminalOpen, drawerOpen, contextual, avail.task, avail.repo, drawerTab],
  );

  // The shell asks for the side panel (a tab, a citation, Alt 1): place it if it is not, and bring that tab forward.
  const seenTab = useRef(drawerTabAt);
  useEffect(() => {
    if (narrow || !drawerOpen || !contextual) return;
    const surface = `panel:${drawerTab}`;
    const l = useWorkspace.getState().layout;
    const asked = seenTab.current !== drawerTabAt;
    seenTab.current = drawerTabAt;
    if (!groupOf(l.root, surface) || asked)
      change((x) => open(x, surface), { history: !groupOf(l.root, surface) });
  }, [narrow, drawerOpen, contextual, drawerTab, drawerTabAt]);
  // A side panel tab closed in the workspace: the shell's own idea of the open tab follows, and closing the
  // last one hides the side panel, so coming back to a thread does not bring a closed tab back.
  // A tab floated into a window is still placed: the shell's open tab does not change when it floats (WS5a).
  const placed = useWorkspace((s) =>
    [...surfacesOf(s.layout.root), ...s.layout.windows.map((w) => w.surface)]
      .filter((x) => isPanel(x) && !isSidePanel(x))
      .join(' '),
  );
  const wasPlaced = useRef(placed);
  useEffect(() => {
    const before = wasPlaced.current.split(' ').filter(Boolean);
    wasPlaced.current = placed;
    const kinds = placed ? placed.split(' ').map(panelOf) : [];
    // Only a tab taken away counts; one coming in is the shell's own doing.
    const removed = before.some((s) => !placed.split(' ').includes(s));
    if (!removed || narrow || !contextual || !useUi.getState().drawerOpen) return;
    const tab = useUi.getState().drawerTab;
    if (!kinds.length) useUi.setState({ drawerOpen: false });
    else if (!kinds.includes(tab)) useUi.setState({ drawerTab: kinds[0] as DrawerTab });
  }, [placed, narrow, contextual]);
  // PL1: the side panel switched off (its toggle, its key, "Hide panel") is listed as hidden with a way back.
  const wasDrawer = useRef(drawerOpen);
  useEffect(() => {
    const before = wasDrawer.current;
    wasDrawer.current = drawerOpen;
    if (narrow || !contextual) return;
    const surface = `panel:${useUi.getState().drawerTab}`;
    if (before && !drawerOpen) {
      noteClosed(surface);
      tell('Side panel hidden. Show it from the Panes button or Ctrl+K.');
    } else if (drawerOpen) forgetClosed(surface);
  }, [drawerOpen, narrow, contextual]);
  // The terminal shown with nowhere to go: dock it at the bottom.
  useEffect(() => {
    if (narrow || !terminalOpen) return;
    if (!has(useWorkspace.getState().layout, 'terminal')) change((l) => open(l, 'terminal'));
  }, [narrow, terminalOpen]);

  // On a wide screen the drawer is not drawn, so its keys live here.
  const sideKeys = !narrow;
  useBinding('drawer.toggle', () => useUi.getState().toggleDrawer(), sideKeys);
  useBinding('drawer.sources', () => useUi.getState().openDrawer('sources'), sideKeys);
  useBinding('drawer.notes', () => useUi.getState().openDrawer('notes'), sideKeys);
  useBinding('drawer.tree', () => useUi.getState().openDrawer('tree'), sideKeys);
  useBinding(
    'go.tree',
    () =>
      threadId && !useUi.getState().demo
        ? useBranchLayer.getState().setFull(true)
        : notify({
            level: 'info',
            title: 'Open a thread to see its branch tree',
            body: 'The tree shows one thread at a time.',
          }),
    sideKeys,
  );

  // A notebook that keeps its own layout brings it in; leaving it brings the usual one back.
  const threads = useThreads();
  const openThread = useThread(threadId);
  const notebookId = pathname.startsWith('/n/')
    ? (pathname.split('/')[2] ?? null)
    : threadId
      ? ((threads.data?.find((t) => t.id === threadId) ?? openThread.data)?.notebookId ?? null)
      : null;
  useEffect(() => enterNotebook(notebookId), [notebookId]);
  // What was docked beside the thread for this notebook at this window size comes in; what the last one left goes.
  const displayClass = useDisplayClass();
  useEffect(() => setSideContext(notebookId, displayClass), [notebookId, displayClass]);

  // Keystone (K2a) runs the layout actions that have no key through these, with the notebook on screen.
  const notebookNow = useRef(notebookId);
  notebookNow.current = notebookId;
  const contextualNow = useRef(contextual);
  contextualNow.current = contextual;
  useEffect(() => {
    const off = LAYOUT_ACTION_IDS.map((id) =>
      registerVerb(id, () =>
        runLayoutAction(id, { notebookId: notebookNow.current, contextual: contextualNow.current }),
      ),
    );
    return () => {
      for (const f of off) f();
    };
  }, []);

  const notebooks = useNotebooks();
  const label = useCallback(
    (s: string) =>
      labelOf(s, {
        view: title,
        thread: (id) => threads.data?.find((t) => t.id === id)?.title,
      }),
    [title, threads.data],
  );
  const keeps = useWorkspace((s) => (notebookId ? !!s.notebooks[notebookId] : false));
  const saved = useWorkspace((s) => s.saved);
  const dialog = useLayoutDialog((s) => s.open);
  const sheet = useLayoutDialog((s) => s.sheet);
  const notebookName = notebooks.data?.find((n) => n.id === notebookId)?.title ?? 'this notebook';

  const layouts = useCallback((): MenuEntry[] => {
    const items: MenuEntry[] = PRESETS.map((p) => ({
      label: p.name,
      detail: p.what,
      onSelect: () => {
        applyLayout(p.layout, p.name);
        if (p.show.panels && !useUi.getState().drawerOpen) useUi.getState().toggleDrawer();
        if (p.show.terminal) useTerminalUi.getState().setOpen(true);
      },
    }));
    for (const s of saved)
      items.push({ label: s.name, icon: 'bookmark', onSelect: () => applyLayout(s.layout, s.name) });
    if (contextual && !narrow) {
      items.push({ kind: 'separator' });
      for (const k of [...SIDE_KINDS].reverse())
        items.push({
          label:
            k.id === 'thread'
              ? 'Open a second thread beside this one'
              : `Show ${k.label.toLowerCase()} beside the thread`,
          icon:
            k.id === 'thread'
              ? 'thread'
              : k.id === 'steps'
                ? 'logs'
                : k.id === 'why'
                  ? 'evidence'
                  : 'sources',
          onSelect: () =>
            runLayoutAction(k.id === 'thread' ? 'open-second-thread' : `open-${k.id}-pane`, { contextual }),
        });
      items.push({
        label: 'Close everything beside the thread',
        icon: 'close',
        onSelect: () => runLayoutAction('close-side-space', { contextual }),
      });
    }
    items.push({ kind: 'separator' });
    items.push({ label: 'Save this layout…', icon: 'bookmark', onSelect: () => openDialog('save') });
    if (notebookId)
      items.push({
        label: keeps ? `Use your usual layout in ${notebookName}` : `Keep this layout for ${notebookName}`,
        icon: 'notebook',
        onSelect: () => keepForNotebook(notebookId, !keeps),
      });
    items.push(
      { label: 'Export this layout…', icon: 'download', onSelect: () => openDialog('export') },
      { label: 'Import a layout…', icon: 'upload', onSelect: () => openDialog('import') },
      { kind: 'separator' },
      { label: 'Reset layout', icon: 'undo', onSelect: () => applyLayout(DEFAULT_LAYOUT, 'default') },
    );
    return items;
  }, [saved, notebookId, keeps, notebookName, contextual, narrow]);

  const onClose = useCallback((s: string) => {
    if (s === 'terminal') {
      useTerminalUi.getState().setOpen(false);
      return true;
    }
    return false;
  }, []);
  const onActivate = useCallback((s: string) => {
    if (isPanel(s) && PANEL_TABS.includes(panelOf(s))) useUi.setState({ drawerTab: panelOf(s) });
  }, []);
  const onPopOut = useCallback(
    (s: string) => {
      if (openInNewWindow(popOutPath(s, window.location.pathname)) && s !== VIEW) {
        if (s === 'terminal') useTerminalUi.getState().setOpen(false);
        else change((l) => close(l, s), { say: `${label(s)} opened in a new window` });
      }
    },
    [label],
  );

  return (
    <Screen.Provider value={screen}>
      <Workspace
        render={renderSurface}
        label={label}
        hide={hide}
        narrow={narrow}
        minimum={minimum}
        onClose={onClose}
        onActivate={onActivate}
        onHidePanels={() => useUi.getState().toggleDrawer()}
        onPopOut={onPopOut}
        layouts={layouts}
        note={!statusBar}
      />
      <PrivateWatch notebookId={notebookId} />
      {dialog ? <LayoutDialogs /> : null}
      {sheet && narrow ? <PanesSheet render={renderSurface} label={label} /> : null}
    </Screen.Provider>
  );
}
