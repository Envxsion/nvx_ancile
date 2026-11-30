/**
 * ------------------------------------------------------------------
 *  Title    |  Changes
 *  Ref      |  ST1 §5.2 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every change to a setting, newest first: yours, an
 *           |  agent's, an extension's, an automatic rule's, another
 *           |  device's. Each says who made it and from where, and has
 *           |  Undo. "Go back to how it was at 10:42" restores a whole
 *           |  snapshot.
 *  How      |  A panel that sits beside the page (on a narrow screen
 *           |  it takes the page's place), so nothing is covered and
 *           |  the settings stay in reach. The list is useChanges
 *           |  (Core's history plus this window's log). Undo works
 *           |  for a change Core has stored only while Core is back;
 *           |  one this window made and Core has not yet is undone
 *           |  here. Esc or Close hands the place back.
 * ------------------------------------------------------------------
 */

import { Button, IconButton, Input, Segmented } from '@nvx/aperture';
import { useEffect, useRef, useState } from 'react';
import { type ChangeNote, useChangeNotes } from '../../settings/changeNotes';
import { restoreAt, undoChange } from '../../settings/undo';
import { notify } from '../../state/notify';
import { Icon, type IconName } from '../../ui/Icon';
import { formatValue } from './model';
import { type ChangeItem, todays, useChanges } from './useChanges';
import { ago, authorWords, viaWords } from './words';

type Filter = 'all' | 'you' | 'agents' | 'automatic' | 'devices';

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'you', label: 'You' },
  { value: 'agents', label: 'Agents' },
  { value: 'automatic', label: 'Automatic' },
  { value: 'devices', label: 'Other devices' },
];

const ICON: Record<ChangeItem['author']['kind'], IconName> = {
  you: 'edit',
  agent: 'sparkle',
  extension: 'command',
  automatic: 'zap',
  device: 'monitor',
};

const inFilter = (c: ChangeItem, f: Filter) =>
  f === 'all' ||
  (f === 'you' && c.author.kind === 'you') ||
  (f === 'agents' && (c.author.kind === 'agent' || c.author.kind === 'extension')) ||
  (f === 'automatic' && c.author.kind === 'automatic') ||
  (f === 'devices' && c.author.kind === 'device');

export function describe(c: ChangeItem): string {
  const name = c.entry?.label ?? c.path;
  if (c.redacted || c.entry?.content) return `${name} changed`;
  return `${name}: ${formatValue(c.entry, c.from)} to ${formatValue(c.entry, c.to)}`;
}

function Entry({ c, away }: { c: ChangeItem; away: boolean }) {
  const [busy, setBusy] = useState(false);
  const canUndo = !c.undone && !c.undoes && !c.temporary && !!c.entry && (!c.stored || !away);
  return (
    <li className="st-change" data-undone={c.undone || undefined} data-kind={c.author.kind}>
      <span className="st-change__who" aria-hidden="true">
        <Icon name={ICON[c.author.kind]} size={15} />
      </span>
      <div className="st-change__words">
        <b>{c.undoes ? `Undid: ${describe(c)}` : describe(c)}</b>
        <small>
          {authorWords(c.author)}, {viaWords(c.via)}. {ago(c.at)}
          {c.temporary && c.author.until ? `, ${c.author.until}` : ''}
        </small>
      </div>
      <div className="st-change__act">
        {c.temporary ? (
          <span className="st-badge" data-text="badge">
            Temporary
          </span>
        ) : c.undone ? (
          <span className="st-badge" data-text="badge">
            Undone
          </span>
        ) : canUndo ? (
          <Button
            type="button"
            variant="link"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const ok = await undoChange({
                id: c.id,
                path: c.path,
                from: c.from,
                local: c.redacted && c.scope === 'device',
              });
              setBusy(false);
              if (!ok)
                notify({
                  level: 'error',
                  title: 'That change could not be undone',
                  body: 'Ancile’s core did not answer. Try again in a moment.',
                });
            }}
          >
            Undo
          </Button>
        ) : c.stored && away && !c.undoes ? (
          <span className="st-badge" data-text="badge" title="Can be undone when Ancile’s core is back">
            Core away
          </span>
        ) : null}
      </div>
    </li>
  );
}

/** A line about something that changed without a setting changing (a pin whose action was removed). */
function Note({ n }: { n: ChangeNote }) {
  return (
    <li className="st-change" data-kind="note">
      <span className="st-change__who" aria-hidden="true">
        <Icon name="info" size={15} />
      </span>
      <div className="st-change__words">
        <b>{n.text}</b>
        <small>{ago(n.at)}</small>
      </div>
    </li>
  );
}

const clockOf = (iso: string | undefined) => {
  const d = iso ? new Date(iso) : new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function ChangesPanel({ onClose }: { onClose: () => void }) {
  const { items, loading, away } = useChanges();
  const [filter, setFilter] = useState<Filter>('all');
  const firstToday = todays(items).at(-1);
  const [time, setTime] = useState('');
  const shown = items.filter((c) => inFilter(c, filter));
  // Notes are not by anyone, so they show under All only.
  const notes = useChangeNotes((s) => s.notes);
  const rows: ({ at: string; c: ChangeItem } | { at: string; n: ChangeNote })[] = [
    ...shown.map((c) => ({ at: c.at, c })),
    ...(filter === 'all' ? notes.map((n) => ({ at: n.at, n })) : []),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const at = time || clockOf(firstToday?.at);
  const title = useRef<HTMLHeadingElement>(null);

  // Opening it moves the reader to its title; Esc hands the place back.
  useEffect(() => {
    title.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const goBack = async () => {
    const [h, m] = at.split(':').map(Number);
    const when = new Date();
    when.setHours(h ?? 0, m ?? 0, 0, 0);
    const doc = await restoreAt(when.toISOString());
    notify(
      doc
        ? { level: 'success', title: `Went back to how it was at ${at}` }
        : {
            level: 'error',
            title: `There is nothing from ${at} to go back to`,
            body: 'Pick a time after your first change, or when Ancile’s core is back.',
          },
    );
    if (doc) onClose();
  };

  return (
    <aside className="st-sheet" aria-label="Changes">
      <header className="st-sheet__head">
        <h2 ref={title} className="st-sheet__title" tabIndex={-1}>
          Changes
        </h2>
        <IconButton type="button" label="Close changes" onClick={onClose}>
          <Icon name="close" size={15} />
        </IconButton>
      </header>
      <div className="st-sheet__filters">
        <Segmented<Filter>
          label="Show changes by"
          size="sm"
          value={filter}
          onChange={setFilter}
          options={FILTERS}
        />
      </div>
      <div className="st-sheet__list" data-scrollable>
        {rows.length === 0 ? (
          <p className="st-sheet__empty mute">
            {loading
              ? 'Reading the changes.'
              : items.length === 0 && filter === 'all'
                ? 'No changes yet. Changes you make, and ones made for you, are listed here with Undo.'
                : 'No changes by that author.'}
          </p>
        ) : (
          <ul>
            {rows.map((r) =>
              'n' in r ? <Note key={r.n.key} n={r.n} /> : <Entry key={r.c.id} c={r.c} away={away} />,
            )}
          </ul>
        )}
      </div>
      <footer className="st-sheet__foot">
        <label htmlFor="st-goback">Go back to how it was at</label>
        <div className="st-sheet__goback">
          <Input id="st-goback" size="sm" type="time" value={at} onChange={(e) => setTime(e.target.value)} />
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={away || !at}
            onClick={() => void goBack()}
          >
            Go back
          </Button>
        </div>
      </footer>
    </aside>
  );
}
