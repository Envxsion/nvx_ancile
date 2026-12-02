/**
 * ------------------------------------------------------------------
 *  Title    |  App shell
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The frame every screen lives in: titlebar, rail, the
 *           |  work, the contextual drawer, the status bar, and the
 *           |  layers above them (palette, guide, tours, dialogs,
 *           |  toasts).
 *  How      |  Grid layout; the rail collapses to zero columns, or
 *           |  becomes an overlay sheet on narrow screens. The middle
 *           |  is the workspace (WS4, workspace/): the screen, the
 *           |  side panel's tabs and the terminal as panes, tiled.
 *           |  Under 1100 px and on a tablet the side panel and the
 *           |  terminal are sheets again, drawn here as before.
 *           |  Widths come from preferences. Focus mode hides both.
 *  Note     |  /setup renders bare: first run should feel like a
 *           |  welcome, not like the app with its furniture missing.
 * ------------------------------------------------------------------
 */

import { Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { type CSSProperties, useEffect, useLayoutEffect, useState } from 'react';
import { useArtifacts } from '../artifacts/store';
import { command } from '../desktop/api';
import { StartCelebration } from '../help/StartCard';
import { installKeys, useBinding } from '../keys/dispatch';
import { SwitcherHost } from '../keys/SwitcherHost';
import { useKeyboardNav } from '../keys/useKeyboardNav';
import { useConnection } from '../lib/connection';
import { useApprovals, useNotebooks, useSetup, useThread, useThreads } from '../lib/data';
import { useGlobalEvents } from '../lib/events';
import { installShiftHint } from '../lib/newWindow';
import { recoveryNotice, useFollowCoreSafeMode, useRecovery } from '../lib/recovery';
import { useRuns } from '../lib/run';
import { isDesktop } from '../lib/runtime';
import { settingsAt } from '../lib/settingsAt';
import { useLightTarget } from '../light/targets';
import { spaceTarget } from '../menus/bindings/more';
import { preloadMenuSoon } from '../menus/loader';
import { useObjectMenu } from '../menus/useObjectMenu';
import { useModelChangeToasts } from '../models/watch';
import { Toaster } from '../notify/Toaster';
import { usePaletteShortcuts } from '../palette/shortcuts';
import { BeamHost } from '../pro/beam';
import { EditionSync } from '../pro/edition';
import { SignInGate, useSignInGate } from '../pro/gate';
import { SideAskHost } from '../pro/SideAsk';
import { useAttentionWire } from '../runtime/attentionWire';
import { useDeviceClass } from '../runtime/context';
import { SHELL_BREAKS, useWindowBelow } from '../runtime/sizeClass';
import { safeUi } from '../settings/safeLoader';
import { ConnectionBanner } from '../shell/ConnectionBanner';
import { Drawer } from '../shell/Drawer';
import { EdgeHandles, StatusPeek } from '../shell/EdgeHandles';
import { Rail } from '../shell/Rail';
import { StatusBar } from '../shell/StatusBar';
import { Titlebar } from '../shell/Titlebar';
import { resetLayout, showStatusBar, toggleStatusBar } from '../state/layoutActions';
import { takeRepairs } from '../state/layoutHealth';
import { notify } from '../state/notify';
import { usePrefs } from '../state/prefs';
import { useUi } from '../state/ui';
import { newTerminalTab, toggleTerminal, useTerminalUi } from '../terminal/store';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { lazyHost } from '../ui/lazyHost';
import { AppWorkspace, isContextual } from '../workspace/AppWorkspace';
import { useWorkspace } from '../workspace/store';
import { AnswerStatus } from './AnswerStatus';
import { ConnectScreen, useConnectGate } from './ConnectScreen';
import { Runtime } from './Runtime';
import { StartingGate } from './StartingGate';
import { safeMode } from './userCss';
import { useWindowTitle } from './useWindowTitle';

// Overlays and panels draw nothing until opened, so they load after the shell (ROADMAP P1).
const SafeBanner = lazyHost(safeUi, 'SafeBanner');
// DR1: what was recovered after an unclean stop, and the offer of safe mode.
const RecoveredStrip = lazyHost(() => import('../recovered/RecoveredStrip'), 'RecoveredStrip');
const ActivityHost = lazyHost(() => import('../activity/ActivityPanel'), 'ActivityHost');
const ApprovalDialog = lazyHost(() => import('../approvals/ApprovalDialog'), 'ApprovalDialog');
// Asks, in a window that is already connected, whether to pair a browser that asked (pairing/PairingAsk.tsx).
const PairingAskHost = lazyHost(() => import('../pairing/PairingAsk'), 'PairingAskHost');
// The artifact windows live in the main area; the host loads the first time one is open.
const ArtifactWindows = lazyHost(() => import('../artifacts/ArtifactWindows'), 'ArtifactWindows');
const ClaudeCodeSessionsHost = lazyHost(
  () => import('../claudecode/SessionsDialog'),
  'ClaudeCodeSessionsHost',
);
const FileEditorHost = lazyHost(() => import('../code/FileEditorHost'), 'FileEditorHost');
const ExportHost = lazyHost(() => import('../thread/ExportDialog'), 'ExportHost');
const HistoryHost = lazyHost(() => import('../history/HistoryHost'), 'HistoryHost');
const WhatChangedHost = lazyHost(() => import('../desktop/WhatChanged'), 'WhatChangedHost');
const EditorsHost = lazyHost(() => import('../editors/EditorsHost'), 'EditorsHost');
const HelpCentre = lazyHost(() => import('../help/HelpCentre'), 'HelpCentre');
const TourOverlay = lazyHost(() => import('../help/TourOverlay'), 'TourOverlay');
const WhatsNewOffer = lazyHost(() => import('../help/WhatsNewOffer'), 'WhatsNewOffer');
const ShortcutsOverlay = lazyHost(() => import('../keys/ShortcutsOverlay'), 'ShortcutsOverlay');
const Center = lazyHost(() => import('../notify/Center'), 'Center');
const Palette = lazyHost(() => import('../palette/Palette'), 'Palette');
// The terminal: its code arrives the first time it is opened (and xterm.js in a chunk of its own after that).
const TerminalHost = lazyHost(() => import('../terminal/TerminalHost'), 'TerminalHost');

/** A thread's crumbs: its notebook, then its title, from the list or else the open thread itself. */
export function threadCrumbs(
  id: string | undefined,
  listed: { id: string; title: string; notebookId: string | null }[] | undefined,
  open: { title: string; notebookId: string | null } | undefined,
  notebooks: { id: string; title: string }[] | undefined,
): { label: string; to?: string }[] {
  // A thread opened from a link or Activity may not be in the sidebar's list.
  const t = listed?.find((x) => x.id === id) ?? open;
  const nb = notebooks?.find((n) => n.id === t?.notebookId);
  return [...(nb ? [{ label: nb.title, to: `/n/${nb.id}` }] : []), { label: t?.title || 'Thread' }];
}

function useCrumbs(pathname: string): { label: string; to?: string }[] {
  const threads = useThreads();
  const notebooks = useNotebooks();
  const [, kind, id] = pathname.split('/');
  const open = useThread(kind === 't' ? id : undefined);
  if (kind === 't') return threadCrumbs(id, threads.data, open.data, notebooks.data);
  if (kind === 'n') return [{ label: notebooks.data?.find((n) => n.id === id)?.title ?? 'Notebook' }];
  if (kind === 'settings') return [{ label: 'Settings' }];
  return [];
}

/**
 * The mark says what NVX Ancile is doing: asking when a decision waits,
 * streaming while an answer is written, thinking before the first word,
 * grey when Core is not answering.
 */
function useMarkState(pendingApprovals: number) {
  // A primitive, not an array: zustand compares selector results by reference.
  const writing = useRuns((s) => {
    const live = Object.values(s.turns).filter((t) => !t.done);
    return live.some((t) => t.parts.length > 0) ? 'streaming' : live.length ? 'thinking' : 'idle';
  });
  const offline = useConnection((s) => s.status === 'offline');
  const state = offline ? 'offline' : pendingApprovals > 0 ? 'ask' : writing;
  useEffect(() => {
    if (useUi.getState().mark !== state) useUi.getState().setMark(state);
  }, [state]);
}

/**
 * The dialog shows one request and stays on it. Opened without a target,
 * it locks onto the one for this screen; if that request is answered
 * somewhere else while the dialog is open, it closes and says so, rather
 * than slide another thread's question under your cursor.
 */
function useApprovalFocus(pending: ReturnType<typeof useApprovals>, onScreen: string | undefined) {
  const open = useUi((s) => s.approvalOpen);
  const focus = useUi((s) => s.approvalFocus);
  const list = pending.data ?? [];
  const focused = focus ? list.find((a) => a.id === focus) : undefined;
  const fallback = list.find((a) => a.threadId === onScreen) ?? list[0];

  useEffect(() => {
    if (open && !focus && fallback) useUi.getState().setApproval(true, fallback.id);
  }, [open, focus, fallback]);

  const { refetch, isFetching } = pending;
  const missing = open && !!focus && !focused;
  useEffect(() => {
    if (missing) void refetch();
  }, [missing, refetch]);
  useEffect(() => {
    if (missing && !isFetching && pending.isFetched) {
      useUi.getState().setApproval(false);
      notify({ level: 'info', title: 'That request was answered elsewhere', body: 'Nothing else changed.' });
    }
  }, [missing, isFetching, pending.isFetched]);

  return focus ? focused : fallback;
}

/** The part of the page with nothing on it: the workspace itself, or a page's own empty margin. */
function isEmptySpace(t: EventTarget | null): boolean {
  return (
    t instanceof HTMLElement &&
    (t.id === 'main' || t.classList.contains('page') || t.classList.contains('page--center'))
  );
}

export function AppShell() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const railOpen = useUi((s) => s.railOpen);
  const drawerOpen = useUi((s) => s.drawerOpen);
  const focusMode = useUi((s) => s.focusMode);
  const statusBar = usePrefs((s) => s.prefs.appearance.statusBar);
  const railWidth = usePrefs((s) => s.prefs.layout.railWidth);
  const drawerWidth = usePrefs((s) => s.prefs.layout.drawerWidth);
  const narrow = useWindowBelow(SHELL_BREAKS.railOverlay);
  // Under 820 px the sidebar is an overlay that starts closed and closes on every navigation; the choice made on the wide
  // window waits and comes back with it, so a narrowed window never loses its sidebar for good. Before paint: no flash.
  useLayoutEffect(() => {
    useUi.getState().setNarrow(narrow);
  }, [narrow]);
  // WS4: on a wide screen the workspace tiles the side panel and the terminal; below 1100 px and on a tablet they are sheets.
  const sheetWidth = useWindowBelow(SHELL_BREAKS.drawerSheet);
  const tablet = useDeviceClass() === 'tablet';
  const tiled = !sheetWidth && !tablet;
  const heads = useWorkspace((s) => s.heads);
  const hasArtifacts = useArtifacts((s) => s.windows.length > 0);
  const mainRef = useLightTarget('tile');
  const crumbs = useCrumbs(pathname);
  // The flow editor is a full-width canvas with its own side panel: no drawer.
  const contextual = isContextual(pathname);
  // DR1: after an unclean stop, a quiet row says what was kept; Core in safe mode opens this window in safe mode.
  const recovery = useRecovery();
  const recovered = recoveryNotice(recovery.data, safeMode());
  useFollowCoreSafeMode(recovery.data, safeMode());

  // First run: open onboarding once per session until it is finished.
  const setup = useSetup();
  useEffect(() => {
    if (
      !setup.data ||
      setup.data.complete ||
      pathname.startsWith('/setup') ||
      pathname.startsWith('/artifact/')
    )
      return;
    try {
      if (sessionStorage.getItem('nvx.ancile.setup-offered')) return;
      sessionStorage.setItem('nvx.ancile.setup-offered', '1');
    } catch {
      /* storage blocked: offer it anyway */
    }
    void navigate({ to: '/setup' });
  }, [setup.data, pathname, navigate]);

  const approvals = useApprovals();
  const onScreen = pathname.startsWith('/t/') ? pathname.split('/')[2] : undefined;
  const current = useApprovalFocus(approvals, onScreen);
  // Settings → Models → Spend and limits shows the context of the thread you came from.
  useEffect(() => {
    if (onScreen) useUi.getState().setLastThread(onScreen);
  }, [onScreen]);
  useGlobalEvents();
  useModelChangeToasts();
  useMarkState(approvals.data?.length ?? 0);
  // UR2: the screen in front, and the claims the shell itself makes (agents at work, an approval waiting).
  const liveTurns = useRuns((s) => Object.values(s.turns).filter((t) => !t.done).length);
  useAttentionWire(pathname, liveTurns, approvals.data?.length ?? 0);

  useEffect(() => installKeys(), []);

  usePaletteShortcuts();
  // KB1: Ctrl+1 to 9 for pinned items, Ctrl+Tab for recent places, F6 between the parts of the window.
  useKeyboardNav();
  // The menu's code arrives once the browser is idle, so the first right-click opens in the same frame.
  useEffect(() => preloadMenuSoon(), []);
  useBinding('shortcuts.show', () => useUi.getState().setShortcuts(true));
  // The desktop app has no browser around it: Ctrl+Q asks the shell to quit (after it checks for live runs).
  useBinding('app.quit', () => void command('quit').catch(() => undefined), isDesktop());
  useBinding('center.open', () => useUi.getState().setCenter(true));
  // Nothing can be lost: the status bar and the whole arrangement have a key back, like the sidebar and side panel.
  useBinding('status.toggle', toggleStatusBar);
  useBinding('layout.reset', resetLayout);
  // A saved layout that had to be repaired on the way in (focus mode that outlived its window; every panel hidden)
  // says so once, in one notice.
  useEffect(() => {
    const repairs = takeRepairs();
    if (repairs.length)
      notify({
        level: 'info',
        title: 'Your layout was put right',
        body: `${repairs.join(' ')} Reset layout is in Ctrl+K and Settings.`,
      });
  }, []);
  // WS2: Ctrl+` shows or hides the terminal; Ctrl+Shift+` opens another shell tab.
  useBinding('terminal.open', toggleTerminal);
  useBinding('terminal.newTab', newTerminalTab);
  const terminalOpen = useTerminalUi((s) => s.open);
  const [terminalMounted, setTerminalMounted] = useState(false);
  useEffect(() => {
    if (terminalOpen) setTerminalMounted(true);
  }, [terminalOpen]);
  // On a phone the open rail is a sheet: Esc puts it away, like any other.
  useBinding('layer.close', () => useUi.getState().toggleRail(), narrow && railOpen);
  useBinding('thread.new', () => navigate({ to: '/' }));
  // The empty workspace's one menu (menus/): only where nothing is, so a page's own text keeps the browser's.
  const space = useObjectMenu(() =>
    spaceTarget({
      newThread: () => void navigate({ to: '/' }),
      openSettings: () => void navigate({ to: '/settings/$group', params: { group: 'look' } }),
    }),
  );
  // `g a` keeps its keys from when Admin was a screen: it opens Health now.
  useBinding('go.admin', () => navigate(settingsAt('health')));
  useBinding('go.logs', () => navigate(settingsAt('health', 'logs', { tab: 'logs' })));
  useBinding('go.flows', () => navigate({ to: '/flows' }));
  useBinding('go.automations', () => navigate(settingsAt('extensions', 'automations')));
  const signInNeeded = useSignInGate((s) => s.needed);
  const connectNeeded = useConnectGate((s) => s.needed);
  // The title names the thread or notebook on screen, never a private one, and nothing before unlock (W1).
  useWindowTitle(pathname, signInNeeded || connectNeeded);
  // Holding Shift marks the page, so a row can show that a click opens a new window.
  useEffect(() => installShiftHint(), []);

  // Core answers only its owner: until this browser is connected, nothing else can load (app/ConnectScreen.tsx).
  if (connectNeeded) return <ConnectScreen />;

  if (signInNeeded) {
    return (
      <>
        <Runtime />
        <EditionSync />
        <SignInGate />
        <Toaster />
      </>
    );
  }

  // The first-run welcome and an artifact popped out into its own window draw bare, with none of the furniture.
  if (pathname.startsWith('/setup') || pathname.startsWith('/artifact/')) {
    return (
      <>
        <Runtime />
        <EditionSync />
        <Outlet />
        <Toaster />
      </>
    );
  }

  return (
    <div
      className="shell"
      data-rail={railOpen && !focusMode}
      data-statusbar={statusBar}
      data-drawer={contextual && drawerOpen && !focusMode && !tiled}
      data-contextual={contextual || undefined}
      data-focus-mode={focusMode || undefined}
      data-terminal={(terminalOpen && !focusMode && !narrow && !tiled) || undefined}
      // Safe mode gives the banner a row of its own (shell.css), so it covers nothing.
      data-safe={safeMode() || undefined}
      data-recovered={recovered.show || undefined}
      style={{ '--rail-w': `${railWidth}px`, '--drawer-w': `${drawerWidth}px` } as CSSProperties}
    >
      <Runtime />
      <EditionSync />
      <AnswerStatus />
      {/* CC1: the one notice for finishing the first steps, wherever they are finished. */}
      <StartCelebration />
      {/* PX1: while a service is coming online the start shows it lit, service by service. */}
      <StartingGate />
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <Titlebar crumbs={crumbs} />
      {safeMode() ? <SafeBanner /> : null}
      {recovered.show ? <RecoveredStrip /> : null}
      <Rail />
      {narrow && railOpen ? (
        <button
          type="button"
          className="sheet-scrim sheet-scrim--rail"
          aria-label="Close the sidebar"
          onClick={() => useUi.getState().toggleRail()}
        />
      ) : null}
      <main
        id="main"
        ref={mainRef}
        className="shell__main"
        data-tiled={heads || undefined}
        tabIndex={-1}
        data-menu-target=""
        onContextMenu={(e) => {
          if (isEmptySpace(e.target)) space.bind.onContextMenu(e);
        }}
        onPointerDown={(e) => {
          if (isEmptySpace(e.target)) space.bind.onPointerDown(e);
        }}
        onPointerMove={space.bind.onPointerMove}
        onPointerUp={space.bind.onPointerUp}
        onPointerCancel={space.bind.onPointerCancel}
        onClickCapture={space.bind.onClickCapture}
      >
        <ConnectionBanner layer />
        <AppWorkspace
          title={crumbs[crumbs.length - 1]?.label ?? ''}
          screen={
            <ErrorBoundary key={pathname} scope="route">
              <Outlet />
            </ErrorBoundary>
          }
        />
        {hasArtifacts ? <ArtifactWindows /> : null}
        <EdgeHandles sidePanel={contextual && tiled} />
        {space.node}
      </main>
      {contextual && !tiled ? (
        <ErrorBoundary key={`drawer${pathname}`} scope="panel" label="The side panel">
          <Drawer />
        </ErrorBoundary>
      ) : null}
      {terminalMounted && !focusMode && !tiled ? <TerminalHost /> : null}
      {!terminalOpen && !focusMode ? (
        <button
          type="button"
          className="term-grabber"
          aria-label="Slide the terminal up"
          title="Slide the terminal up"
          onClick={() => useTerminalUi.getState().setOpen(true)}
        >
          <span aria-hidden="true" />
          <i className="term-grabber__label" aria-hidden="true">
            Terminal
          </i>
        </button>
      ) : null}
      {statusBar ? <StatusBar /> : <StatusPeek onShow={showStatusBar} />}

      <Palette />
      <ShortcutsOverlay />
      <SwitcherHost />
      {current ? <ApprovalDialog key={current.id} approval={current} /> : null}
      <PairingAskHost />
      <Center />
      <WhatChangedHost />
      <HelpCentre />
      <TourOverlay />
      <WhatsNewOffer />
      <BeamHost />
      <SideAskHost />
      <ClaudeCodeSessionsHost />
      <ActivityHost />
      <EditorsHost />
      <FileEditorHost />
      <ExportHost />
      <HistoryHost />
      <Toaster />
    </div>
  );
}
