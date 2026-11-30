/**
 * ------------------------------------------------------------------
 *  Title    |  Drawer
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The contextual right panel: Sources, Notes, Tree, Why,
 *           |  Evidence, Task once the thread has a task state beyond
 *           |  its title, and Repo when a repository is linked or added.
 *           |  What you need beside the conversation, never a
 *           |  separate page.
 *  How      |  Radix Tabs with an underline that slides between tabs.
 *           |  `]` toggles it, Alt 1 to 4 jump to a tab, its left edge
 *           |  drags to resize. Under 1100 px it becomes a modal sheet
 *           |  (Radix Dialog): focus stays inside, Esc and the scrim
 *           |  close it.
 *  Motion   |  By intent (D11, DX4): the live tab carries the tabs
 *           |  family's notch (Aperture tabs.css); the sheet Arrives from
 *           |  the right and Withdraws the way it came (Esc reverses
 *           |  it), on the raised layer's timing. Reduced motion: a
 *           |  short fade, no travel.
 * ------------------------------------------------------------------
 */

import { Dialog, IconButton, tabClass, tabsClass } from '@nvx/aperture';
import * as Tabs from '@radix-ui/react-tabs';
import { AnimatePresence, m as motion } from 'motion/react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { useBinding } from '../keys/dispatch';
import { useThreadIdFromRoute } from '../lib/models';
import { useIntentTransition } from '../lib/motion';
import { useTaskState } from '../lib/taskstate';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useLightTarget } from '../light/targets';
import { useLinkedRepo, useRepoScope, useRepos } from '../repos/data';
import { notify } from '../state/notify';
import { usePrefs } from '../state/prefs';
import { type DrawerTab, useUi } from '../state/ui';
import { useBranchLayer } from '../tree/store';
import { Icon, type IconName } from '../ui/Icon';
import { lazyHost } from '../ui/lazyHost';
import { Tip } from '../ui/primitives';

// Each tab's panel loads when the drawer first shows it (ROADMAP P1).
const EvidencePanel = lazyHost(() => import('../drawer/EvidencePanel'), 'EvidencePanel');
const NotesPanel = lazyHost(() => import('../drawer/NotesPanel'), 'NotesPanel');
const SourcesPanel = lazyHost(() => import('../drawer/SourcesPanel'), 'SourcesPanel');
const TreePanel = lazyHost(() => import('../drawer/TreePanel'), 'TreePanel');
const LiveTree = lazyHost(() => import('../drawer/TreePanel'), 'LiveTree');
const RepoPanel = lazyHost(() => import('../repos/RepoPanel'), 'RepoPanel');
const BranchTreePanel = lazyHost(() => import('../repos/BranchTree'), 'BranchTreePanel');
const TaskPanel = lazyHost(() => import('../drawer/TaskPanel'), 'TaskPanel');

export const TABS: { id: DrawerTab; label: string; icon: IconName; binding?: string; tour?: string }[] = [
  { id: 'sources', label: 'Sources', icon: 'sources', binding: 'drawer.sources' },
  { id: 'notes', label: 'Notes', icon: 'note', binding: 'drawer.notes', tour: 'drawer-notes' },
  { id: 'tree', label: 'Tree', icon: 'tree', binding: 'drawer.tree' },
  { id: 'evidence', label: 'Evidence', icon: 'evidence' },
  { id: 'task', label: 'Task', icon: 'logs' },
  { id: 'repo', label: 'Repo', icon: 'branch', tour: 'drawer-repo' },
  { id: 'branches', label: 'Branch tree', icon: 'merge', tour: 'drawer-branches' },
];

function Body({ onHide }: { onHide: () => void }) {
  const demo = useUi((s) => s.demo);
  const tab = useUi((s) => s.drawerTab);
  const openDrawer = useUi((s) => s.openDrawer);
  // The Repo tab appears once you have a repository, or this place is linked to one.
  const repos = useRepos();
  const linked = useLinkedRepo(useRepoScope());
  const showRepo = !demo && ((repos.data?.length ?? 0) > 0 || !!linked.data || tab === 'repo');
  // QU1: the Branch tree (RP1bc) adds no tab word of its own; it appears while it is the open tab, and is opened
  // from the Repo panel's menu and the palette (like the Task tab, it stays while it is open).
  const showTree = tab === 'branches';
  // The Task tab appears once the thread's state says more than its title, so a plain chat shows no new word
  // (QU1). It stays while it is the open tab (Ctrl+K "Open task state" on a thread that has none says so).
  const threadId = useThreadIdFromRoute();
  const task = useTaskState(demo ? undefined : threadId);
  const showTask = !demo && !!threadId && (!!task.data?.shown || tab === 'task');
  const tabs = TABS.filter((t) =>
    t.id === 'repo' ? showRepo : t.id === 'branches' ? showTree : t.id === 'task' ? showTask : true,
  );
  return (
    <Tabs.Root value={tab} onValueChange={(v) => openDrawer(v as DrawerTab)} className="drawer__tabs">
      <div className="drawer__head">
        <Tabs.List className={tabsClass('top', 'ap-tabs__list drawer__tablist')} aria-label="Panel">
          {tabs.map((t) => (
            <Tabs.Trigger key={t.id} value={t.id} className={tabClass()} title={t.label} data-tour={t.tour}>
              <Icon name={t.icon} size={14} />
              <span className="ap-tab__label">{t.label}</span>
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tip label="Hide side panel" binding="drawer.toggle" side="left">
          <IconButton type="button" size="md" onClick={onHide} label="Hide side panel" tip={false}>
            <Icon name="panelRight" size={14} />
          </IconButton>
        </Tip>
      </div>
      <div className="drawer__body" data-scrollable>
        <Tabs.Content value="sources" className="drawer__pane">
          <SourcesPanel />
        </Tabs.Content>
        <Tabs.Content value="notes" className="drawer__pane">
          <NotesPanel />
        </Tabs.Content>
        <Tabs.Content value="tree" className="drawer__pane">
          {demo ? <TreePanel /> : <LiveTree />}
        </Tabs.Content>
        <Tabs.Content value="task" className="drawer__pane">
          {threadId ? <TaskPanel threadId={threadId} /> : null}
        </Tabs.Content>
        <Tabs.Content value="repo" className="drawer__pane">
          <RepoPanel />
        </Tabs.Content>
        <Tabs.Content value="branches" className="drawer__pane">
          <BranchTreePanel />
        </Tabs.Content>
        <Tabs.Content value="evidence" className="drawer__pane">
          {/* Live and demo alike: the panel reads the fact-check itself. */}
          <EvidencePanel />
        </Tabs.Content>
      </div>
    </Tabs.Root>
  );
}

export function Drawer() {
  const tileRef = useLightTarget('tile');
  const sheet = useMediaQuery('(max-width: 1100px)');
  const demo = useUi((s) => s.demo);
  const columnOpen = useUi((s) => s.drawerOpen);
  const sheetOpen = useUi((s) => s.sheetOpen);
  const open = sheet ? sheetOpen : columnOpen;
  const toggleColumn = useUi((s) => s.toggleDrawer);
  const toggleSheet = useUi((s) => s.toggleSheet);
  const toggle = sheet ? toggleSheet : toggleColumn;
  const openDrawer = useUi((s) => s.openDrawer);
  const width = usePrefs((s) => s.prefs.layout.drawerWidth);
  const setPref = usePrefs((s) => s.set);
  // The sheet lives on the raised layer (4): it arrives from the side it sits on and leaves the same way.
  const arrive = useIntentTransition('arrive', { layer: 4 });
  const withdraw = useIntentTransition('withdraw', { layer: 4 });

  useBinding('drawer.toggle', toggle);
  // g b: the open thread's tree, full screen; elsewhere, say why nothing opens.
  const threadId = useThreadIdFromRoute();
  useBinding('go.tree', () =>
    threadId && !demo
      ? useBranchLayer.getState().setFull(true)
      : notify({
          level: 'info',
          title: 'Open a thread to see its branch tree',
          body: 'The tree shows one thread at a time.',
        }),
  );
  useBinding('drawer.sources', () => openDrawer('sources'));
  useBinding('drawer.notes', () => openDrawer('notes'));
  useBinding('drawer.tree', () => openDrawer('tree'));

  const onResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    const startX = e.clientX;
    const el = e.currentTarget;
    const shell = document.querySelector<HTMLElement>('.shell');
    el.setPointerCapture(e.pointerId);
    document.documentElement.dataset.resizing = '';
    const clamp = (x: number) => Math.round(Math.min(560, Math.max(280, width - (x - startX))));
    const move = (ev: PointerEvent) => shell?.style.setProperty('--drawer-w', `${clamp(ev.clientX)}px`);
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      delete document.documentElement.dataset.resizing;
      setPref('layout', { drawerWidth: clamp(ev.clientX) });
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up, { once: true });
  };

  if (sheet)
    return (
      <Dialog.Root open={open} onOpenChange={(o) => o !== open && toggle()}>
        {/* Kept mounted while it withdraws: Radix's forceMount, with Motion deciding when it is gone. */}
        <AnimatePresence>
          {open ? (
            <Dialog.Portal forceMount key="sheet">
              <Dialog.Overlay bare className="sheet-scrim" forceMount asChild>
                <motion.div initial={false} exit={{ opacity: 0, transition: withdraw }} />
              </Dialog.Overlay>
              <Dialog.Content
                bare
                className="drawer drawer--sheet m-glass-thick"
                data-open
                aria-describedby={undefined}
                forceMount
                asChild
              >
                <motion.div
                  initial={{ x: 24, opacity: 0 }}
                  animate={{ x: 0, opacity: 1 }}
                  exit={{ x: 24, opacity: 0, transition: withdraw }}
                  transition={arrive}
                >
                  <Dialog.Title bare className="sr-only">
                    Context panel
                  </Dialog.Title>
                  <Body onHide={toggle} />
                </motion.div>
              </Dialog.Content>
            </Dialog.Portal>
          ) : null}
        </AnimatePresence>
      </Dialog.Root>
    );

  return (
    <aside ref={tileRef} className="drawer" data-open={open} aria-label="Context panel">
      <div
        className="drawer__resize"
        aria-hidden="true"
        onPointerDown={onResize}
        onDoubleClick={() => setPref('layout', { drawerWidth: 380 })}
      />
      <Body onHide={toggle} />
    </aside>
  );
}
