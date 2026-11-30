/**
 * ------------------------------------------------------------------
 *  Title    |  Memory
 *  Ref      |  DESIGN.md §6 · ROADMAP Phase 4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Everything NVX Ancile remembers, in one place: the
 *           |  files, what waits for your yes, and the history of every
 *           |  change. How freely it learns, and whether it notices
 *           |  things said in passing, are rows of Knowledge and memory
 *           |  (one control each), not repeated here.
 *  How      |  Settings › Knowledge and memory › Memory. Five tabs (1
 *           |  to 5 switch them when the page has focus). The inbox tab
 *           |  carries its count, and so does Skills (M13a: skills to
 *           |  review and changes to apply). The tab and the open file are in the
 *           |  address (?tab=history, ?file=USER.md), so a reload, Back
 *           |  and a link from a receipt land on the same view. The
 *           |  Files tab and no file chosen are the defaults and leave
 *           |  it.
 * ------------------------------------------------------------------
 */

import { Tabs } from '@nvx/aperture';
import { type KeyboardEvent, useEffect, useRef } from 'react';
import { useFilters } from '../lib/useFilters';
import { oneOf } from '../lib/viewState';
import { usePendingSkills } from '../skills/api';
import { Skills } from '../skills/Skills';
import { Icon, type IconName } from '../ui/Icon';
import { type MemoryTab, useMemoryUi, usePendingProposals } from './api';
import { Timeline } from './History';
import { Inbox } from './Inbox';
import { MemoryBrowser } from './MemoryBrowser';
import { MemoryTransfer } from './Transfer';

const TABS: { id: MemoryTab; label: string; icon: IconName }[] = [
  { id: 'files', label: 'Files', icon: 'memory' },
  { id: 'inbox', label: 'Inbox', icon: 'inbox' },
  { id: 'history', label: 'History', icon: 'clock' },
  { id: 'move', label: 'Import and export', icon: 'download' },
  // M13a: the skills NVX Ancile proposes, for you to review. Last, so 1 to 4 keep their places.
  { id: 'skills', label: 'Skills', icon: 'sparkle' },
];

const TAB_IDS = TABS.map((t) => t.id);

/** Keeps the Memory tab and the open file in step with the address, both ways. */
function useMemoryAddress() {
  const { filters, set } = useFilters();
  const tab = useMemoryUi((s) => s.tab);
  const path = useMemoryUi((s) => s.path);
  const latest = useRef(filters);
  latest.current = filters;
  const setRef = useRef(set);
  setRef.current = set;

  // The address names a tab or a file (a reload, Back, a link): show it.
  useEffect(() => {
    const ui = useMemoryUi.getState();
    if (filters.file && ui.path !== filters.file) useMemoryUi.setState({ path: filters.file });
    if (filters.tab) {
      const t = oneOf(filters.tab, TAB_IDS, 'files');
      if (ui.tab !== t) ui.setTab(t);
    } else if (filters.file && ui.tab !== 'files') ui.setTab('files');
  }, [filters.tab, filters.file]);

  // A tab or file was chosen (or was already, from an earlier visit): the address follows.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tab` and `path` are the triggers; the live store is read
  useEffect(() => {
    const ui = useMemoryUi.getState();
    const nextTab = ui.tab === 'files' ? undefined : ui.tab;
    const nextFile = ui.tab === 'files' && ui.path ? ui.path : undefined;
    if (latest.current.tab === nextTab && latest.current.file === nextFile) return;
    setRef.current({ tab: nextTab, file: nextFile });
  }, [tab, path]);
}

export function MemoryScreen() {
  useMemoryAddress();
  const tab = useMemoryUi((s) => s.tab);
  const setTab = useMemoryUi((s) => s.setTab);
  const pending = usePendingProposals();
  const skills = usePendingSkills();
  const tabs = useRef<HTMLDivElement>(null);
  const lastPending = useRef(pending);

  // A new suggestion arriving while you are here makes the count chime, once.
  useEffect(() => {
    if (pending > lastPending.current)
      tabs.current
        ?.querySelector('[data-tab="inbox"] .ap-tab__count')
        ?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.35)' }, { transform: 'scale(1)' }], {
          duration: 420,
          easing: 'cubic-bezier(.2,.9,.3,1.3)',
        });
    lastPending.current = pending;
  }, [pending]);

  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) ||
      t.isContentEditable
    )
      return;
    const i = ['1', '2', '3', '4', '5'].indexOf(e.key);
    if (i < 0) return;
    e.preventDefault();
    setTab((TABS[i] as (typeof TABS)[number]).id);
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 1 to 4 switch tabs while the page has focus
    <div className="mem" onKeyDown={onKey}>
      <div className="mem-tabs" ref={tabs}>
        <Tabs
          label="Memory"
          value={tab}
          onChange={setTab}
          tabs={TABS.map((t, i) => ({
            id: t.id,
            label: t.label,
            icon: <Icon name={t.icon} size={14} />,
            title: `${t.label} (${i + 1})`,
            data: { tab: t.id, tour: t.id === 'inbox' ? 'memory-inbox' : undefined },
            count:
              t.id === 'inbox' && pending > 0
                ? pending
                : t.id === 'skills' && skills > 0
                  ? skills
                  : undefined,
          }))}
        />
      </div>

      <div className="mem__body" role="tabpanel" aria-label={TABS.find((t) => t.id === tab)?.label}>
        {tab === 'files' ? (
          <MemoryBrowser />
        ) : tab === 'inbox' ? (
          <Inbox />
        ) : tab === 'move' ? (
          <MemoryTransfer />
        ) : tab === 'skills' ? (
          <Skills />
        ) : (
          <Timeline path={null} />
        )}
      </div>
    </div>
  );
}
