/**
 * ------------------------------------------------------------------
 *  Title    |  The sidebar's Display menu
 *  Ref      |  design note: calm chrome · Settings → Look → Layout and bars
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  How the sidebar groups threads, and which items a row's
 *           |  one quiet line and its trailing stat may carry, chosen
 *           |  where you are looking at them instead of in Settings.
 *  How      |  A popover from one button in the sidebar's head. It is a
 *           |  view of the settings rows look.railGroup and
 *           |  look.railMeta.*: it writes the same preferences, so the
 *           |  menu and Settings never disagree. Segmented and Switch
 *           |  are Aperture's, used as they are.
 *  Note     |  "Status" groups every thread by what it needs from you;
 *           |  "Automatic" does that for Claude Code and lab threads
 *           |  and leaves chat threads by notebook and date.
 * ------------------------------------------------------------------
 */

import { IconButton, Popover, Segmented, Switch } from '@nvx/aperture';
import type { ReactNode } from 'react';
import { usePrefs } from '../state/prefs';
import { Icon } from '../ui/Icon';
import { RAIL_ICONS } from '../ui/icons/surfaces';
import { Tip } from '../ui/primitives';

type Group = 'auto' | 'status' | 'notebook';
type MetaKey = 'project' | 'branch' | 'changes' | 'notebook' | 'time';

const GROUPS: { value: Group; label: string }[] = [
  { value: 'auto', label: 'Automatic' },
  { value: 'status', label: 'Status' },
  { value: 'notebook', label: 'Notebook' },
];

const HINT: Record<Group, string> = {
  auto: 'Claude Code and lab threads by status. Chat threads by notebook and date.',
  status: 'Every thread by what it needs from you.',
  notebook: 'Every thread by notebook and date.',
};

const ITEMS: { key: MetaKey; label: string; hint: string }[] = [
  { key: 'project', label: 'Project', hint: 'The folder an engine thread works in' },
  { key: 'branch', label: 'Branch', hint: 'The branch a finished run waits on' },
  { key: 'changes', label: 'Changes', hint: 'Lines added and removed' },
  { key: 'notebook', label: 'Notebook', hint: 'Where a thread sits outside its notebook' },
  { key: 'time', label: 'Time', hint: 'How long ago' },
];

function Line({ children }: { children: ReactNode }) {
  return <div className="rail-display__line">{children}</div>;
}

export function RailDisplay() {
  const group = usePrefs((s) => s.prefs.layout.railGroup);
  const meta = usePrefs((s) => s.prefs.layout.railMeta);
  const set = usePrefs((s) => s.set);
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Tip label="Display: how threads are grouped and what a row says" side="right">
          <IconButton type="button" size="md" className="rail__display" label="Display" tip={false}>
            <Icon name={RAIL_ICONS.display} size={15} />
          </IconButton>
        </Tip>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="rail-display" side="bottom" align="start" aria-label="Sidebar display">
          <p className="rail-display__head">Group threads</p>
          <Segmented<Group>
            label="Group threads"
            size="sm"
            value={group}
            options={GROUPS}
            onChange={(railGroup) => set('layout', { railGroup })}
          />
          <p className="rail-display__hint" data-text="meta">
            {HINT[group]}
          </p>
          <p className="rail-display__head">A row shows</p>
          {ITEMS.map((it) => (
            <Line key={it.key}>
              <span className="rail-display__text">
                <span>{it.label}</span>
                <span className="rail-display__sub" data-text="meta">
                  {it.hint}
                </span>
              </span>
              <Switch
                label={`Show ${it.label.toLowerCase()} on rows`}
                checked={meta[it.key]}
                onChange={(on) => set('layout', { railMeta: { ...meta, [it.key]: on } })}
              />
            </Line>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
