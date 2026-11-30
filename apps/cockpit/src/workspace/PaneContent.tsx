/**
 * ------------------------------------------------------------------
 *  Title    |  What the panes hold, besides the screen
 *  Ref      |  WS4 (surfaces as panes) · WS1 (the side panel's tabs as panes)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The side panel's tabs, the terminal, another thread
 *           |  (or the plain line a deleted one leaves), Activity,
 *           |  Usage and a new pane's choices, each drawn to fill its
 *           |  pane; and the watch that keeps a private notebook's own
 *           |  layout on this computer.
 *  How      |  A chunk of its own, loaded after the shell: the screen
 *           |  you opened never waits for it. Each content is itself a
 *           |  chunk, as it was in the drawer.
 * ------------------------------------------------------------------
 */

import { useRouterState } from '@tanstack/react-router';
import { type ReactNode, useEffect, useRef } from 'react';
import { ApiCallError } from '../lib/api';
import { useThread, useThreads } from '../lib/data';
import { useNotebookScope } from '../scopes/api';
import { type DrawerTab, useUi } from '../state/ui';
import { useTerminalUi } from '../terminal/store';
import { Icon } from '../ui/Icon';
import { lazyHost } from '../ui/lazyHost';
import { DeletedThread } from './Gone';
import { isSidePanel } from './sideSpace';
import { change, setPrivateNotebooks, useWorkspace } from './store';
import { labelOf } from './surfaces';
import { has, replace } from './tree';

const isPanel = (s: string) => s.startsWith('panel:');
const panelOf = (s: string) => s.slice(6) as DrawerTab;

const SourcesPanel = lazyHost(() => import('../drawer/SourcesPanel'), 'SourcesPanel');
const NotesPanel = lazyHost(() => import('../drawer/NotesPanel'), 'NotesPanel');
const TreePanel = lazyHost(() => import('../drawer/TreePanel'), 'TreePanel');
const LiveTree = lazyHost(() => import('../drawer/TreePanel'), 'LiveTree');
const EvidencePanel = lazyHost(() => import('../drawer/EvidencePanel'), 'EvidencePanel');
const TaskPanel = lazyHost(() => import('../drawer/TaskPanel'), 'TaskPanel');
const RepoPanel = lazyHost(() => import('../repos/RepoPanel'), 'RepoPanel');
const BranchTreePanel = lazyHost(() => import('../repos/BranchTree'), 'BranchTreePanel');
const TerminalHost = lazyHost(() => import('../terminal/TerminalHost'), 'TerminalHost');
const ThreadView = lazyHost(() => import('../thread/ThreadView'), 'ThreadView');
const ActivityList = lazyHost(() => import('../activity/ActivityPanel'), 'ActivityList');
const UsageGroup = lazyHost(() => import('../usage/UsageView'), 'UsageGroup');
const SidePane = lazyHost(() => import('./SidePanes'), 'SidePane');
// AB1: the agents board is a chunk of its own, read only while its tab is the one in view.
const AgentsBoard = lazyHost(() => import('../fleet/Board'), 'AgentsBoard');

/* ---- surfaces ---------------------------------------------------------------------- */

function Scroll({ children }: { children: ReactNode }) {
  return (
    <div className="ws-scroll" data-scrollable>
      {children}
    </div>
  );
}

function ThreadPane({ id }: { id: string }) {
  const q = useThread(id);
  if (q.error instanceof ApiCallError && q.error.status === 404) return <DeletedThread id={id} />;
  return <ThreadView threadId={id} />;
}

function PickPane({ surface }: { surface: string }) {
  const layout = useWorkspace((s) => s.layout);
  const threads = useThreads();
  const onScreen = useRouterState({ select: (s) => s.location.pathname.split('/')[2] });
  const choices = [
    'panel:sources',
    'panel:notes',
    'panel:tree',
    'panel:evidence',
    'terminal',
    'activity',
    'usage',
    'agents',
  ].filter((s) => !has(layout, s));
  const recent = (threads.data ?? [])
    .filter((t) => t.id !== onScreen && !has(layout, `thread:${t.id}`))
    .slice(0, 5);
  const put = (to: string) => {
    if (to === 'terminal') useTerminalUi.getState().setOpen(true);
    if (isPanel(to) && !isSidePanel(to)) useUi.getState().openDrawer(panelOf(to));
    change((l) => replace(l, surface, to), { say: `${labelOf(to)} opened here` });
  };
  return (
    <Scroll>
      <div className="ws-pick">
        <p className="ws-pick__title">Open here</p>
        <ul className="ws-pick__list">
          {choices.map((s) => (
            <li key={s}>
              <button type="button" className="ws-pick__item" onClick={() => put(s)}>
                <Icon
                  name={
                    s === 'terminal'
                      ? 'terminal'
                      : s === 'activity'
                        ? 'pulse'
                        : s === 'usage'
                          ? 'value'
                          : s === 'agents'
                            ? 'grid'
                            : 'sources'
                  }
                  size={14}
                />
                {labelOf(s)}
              </button>
            </li>
          ))}
        </ul>
        {recent.length ? (
          <>
            <p className="ws-pick__title">A thread</p>
            <ul className="ws-pick__list">
              {recent.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    className="ws-pick__item"
                    title={t.title}
                    onClick={() => put(`thread:${t.id}`)}
                  >
                    <Icon name="thread" size={14} />
                    <span className="ws-pick__name">{t.title || 'Untitled thread'}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    </Scroll>
  );
}

function PanelPane({ kind }: { kind: DrawerTab }) {
  const demo = useUi((s) => s.demo);
  const threadId = useRouterState({
    select: (s) => (s.location.pathname.startsWith('/t/') ? s.location.pathname.split('/')[2] : undefined),
  });
  switch (kind) {
    case 'sources':
      return (
        <Scroll>
          <SourcesPanel />
        </Scroll>
      );
    case 'notes':
      return (
        <Scroll>
          <NotesPanel />
        </Scroll>
      );
    case 'tree':
      return <Scroll>{demo ? <TreePanel /> : <LiveTree />}</Scroll>;
    case 'evidence':
      return (
        <Scroll>
          <EvidencePanel />
        </Scroll>
      );
    case 'task':
      return <Scroll>{threadId ? <TaskPanel threadId={threadId} /> : null}</Scroll>;
    case 'branches':
      // The tree scrolls itself (it draws only the rows on screen), so it fills the pane instead of sitting in a scroller.
      return (
        <div className="ws-fill">
          <BranchTreePanel />
        </div>
      );
    default:
      return (
        <Scroll>
          <RepoPanel />
        </Scroll>
      );
  }
}

function SideSurface({ kind }: { kind: 'cited' | 'why' | 'steps' }) {
  const threadId = useRouterState({
    select: (s) =>
      s.location.pathname.startsWith('/t/') ? (s.location.pathname.split('/')[2] ?? null) : null,
  });
  return <SidePane kind={kind} threadId={threadId} />;
}

/** Any surface but the screen, filling its pane. */
export function SurfaceContent({ surface }: { surface: string }): ReactNode {
  if (surface === 'terminal') return <TerminalHost />;
  if (surface === 'activity')
    return (
      <Scroll>
        <ActivityList live />
      </Scroll>
    );
  if (surface === 'usage')
    return (
      <Scroll>
        <UsageGroup />
      </Scroll>
    );
  if (surface === 'agents') return <AgentsBoard />;
  if (surface.startsWith('thread:')) return <ThreadPane id={surface.slice(7)} />;
  if (isSidePanel(surface)) return <SideSurface kind={surface.slice(6) as 'cited' | 'why' | 'steps'} />;
  if (isPanel(surface)) return <PanelPane kind={panelOf(surface)} />;
  return <PickPane surface={surface} />;
}

/** Keeps a private notebook's own layout on this computer: Core never receives it. */
export function PrivateWatch({ notebookId }: { notebookId: string | null }) {
  const scope = useNotebookScope(notebookId);
  const isPrivate = !!(scope.data as { private?: boolean } | undefined)?.private;
  const seen = useRef(new Set<string>());
  useEffect(() => {
    if (!notebookId || !isPrivate || seen.current.has(notebookId)) return;
    seen.current.add(notebookId);
    setPrivateNotebooks([...seen.current]);
  }, [notebookId, isPrivate]);
  return null;
}
