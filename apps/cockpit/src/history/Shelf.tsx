/**
 * ------------------------------------------------------------------
 *  Title    |  Recently deleted
 *  Ref      |  ROADMAP TC4 · guard rail GR23 · NB2 · docs/notebooks.md
 *           |  (Restoring)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Where deleted notebooks, notes, sources and threads
 *           |  wait. Restore one, or remove it for good. It replaces
 *           |  the Trash, which held threads only; it is reached from
 *           |  the rail's Archive area, from Settings → This computer and from
 *           |  the palette.
 *  How      |  Loaded on demand, so the empty shell never pays for
 *           |  it. Each row says what it is, where it was, when it
 *           |  was deleted and when it goes. Restore and "Delete now"
 *           |  show on hover and focus. Delete now swaps the row's
 *           |  actions for "Delete for good?" in place; Delete all now
 *           |  asks in a dialog with a count per kind. Both say they
 *           |  cannot be undone, and a notebook adds that its memory
 *           |  file stays. Kind chips show only when more than one
 *           |  kind is waiting.
 *  Note     |  A deleted notebook's threads, notes and sources are
 *           |  inside its row; they come back with it. A source whose
 *           |  notebook is deleted says it returns without one.
 * ------------------------------------------------------------------
 */

import { Button, IconButton } from '@nvx/aperture';
import type { TrashEntry, TrashKind } from '@nvx/contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { relative } from '../lib/format';
import { keepVersion, useHistory } from '../lib/history';
import { deleteAllNow, deleteNow, goesIn, restoreEntry, useRecentlyDeleted } from '../lib/trash';
import { ConfirmDialog } from '../ui/Confirm';
import { Icon, type IconName } from '../ui/Icon';
import { loadError } from '../ui/LoadFailed';
import { DropMenu } from '../ui/Menu';
import { Skeleton, Tip } from '../ui/primitives';

const ICON: Record<TrashKind, IconName> = {
  notebook: 'notebook',
  note: 'note',
  source: 'sources',
  thread: 'thread',
};
const KIND_WORD: Record<TrashKind, [string, string]> = {
  notebook: ['notebook', 'notebooks'],
  note: ['note', 'notes'],
  source: ['source', 'sources'],
  thread: ['thread', 'threads'],
};
const CHIPS: { id: TrashKind; label: string }[] = [
  { id: 'notebook', label: 'Notebooks' },
  { id: 'note', label: 'Notes' },
  { id: 'source', label: 'Sources' },
  { id: 'thread', label: 'Threads' },
];
const MEMORY_STAYS = 'Its memory file stays in Memory. Delete it there if you want it gone.';
const MEMORY_STAYS_MANY =
  'The memory files of deleted notebooks stay in Memory. Delete them there if you want them gone.';

const count = (n: number, kind: TrashKind) => `${n} ${KIND_WORD[kind][n === 1 ? 0 : 1]}`;

/** "6 threads, 3 notes, 4 sources" for a notebook row; nothing for the rest. */
export function contentsLine(c: TrashEntry['contents']): string | null {
  if (!c) return null;
  const parts = [
    c.threads ? count(c.threads, 'thread') : '',
    c.notes ? count(c.notes, 'note') : '',
    c.sources ? count(c.sources, 'source') : '',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Empty';
}

/** What Delete all now says it will remove, kind by kind. */
export function removalWords(items: Pick<TrashEntry, 'kind'>[]): string {
  const by = new Map<TrashKind, number>();
  for (const i of items) by.set(i.kind, (by.get(i.kind) ?? 0) + 1);
  const parts = CHIPS.filter((c) => by.has(c.id)).map((c) => count(by.get(c.id) as number, c.id));
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? 'nothing');
}

export function Shelf({ compact = false }: { compact?: boolean }) {
  const list = useRecentlyDeleted();
  // HI1: a deleted thing is the last entry of its own history. Keep forever is a mark on that entry.
  const history = useHistory('deleted', 'all');
  const kept = useMemo(
    () =>
      new Set((history.data?.items ?? []).filter((i) => i.marks.includes('kept')).map((i) => i.version_id)),
    [history.data],
  );
  const [filter, setFilter] = useState<TrashKind | 'all'>('all');
  const [asking, setAsking] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [active, setActive] = useState(0);
  const rows = useRef<HTMLUListElement>(null);
  const all_ = list.data?.items ?? [];
  const days = list.data?.retention_days ?? 30;
  const limit = list.data?.limit_gb ?? null;
  const kinds = useMemo(() => new Set(all_.map((i) => i.kind)), [all_]);
  // A chip for a kind that is no longer there would show an empty list: fall back to All.
  const shown = filter !== 'all' && !kinds.has(filter) ? 'all' : filter;
  const items = shown === 'all' ? all_ : all_.filter((i) => i.kind === shown);

  // Keep the keyboard row inside the list as it shrinks.
  useEffect(() => {
    if (active >= items.length) setActive(Math.max(0, items.length - 1));
  }, [items.length, active]);

  if (list.isPending) return <Skeleton lines={4} label="Loading Recently deleted" />;
  if (list.isError && !list.data) {
    const e = loadError(list.error, 'Recently deleted').error;
    return (
      <div className="rail__empty" role="alert">
        <p>{e.title}</p>
        <p>{e.hint}</p>
        <Button type="button" variant="link" onClick={() => void list.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  const move = (to: number) => {
    const next = Math.min(Math.max(0, to), items.length - 1);
    setActive(next);
    rows.current?.querySelectorAll<HTMLElement>('[data-trash-row]')[next]?.focus();
  };

  const onKey = (e: React.KeyboardEvent<HTMLLIElement>, item: TrashEntry, i: number) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'ArrowDown' || e.key === 'j') move(i + 1);
    else if (e.key === 'ArrowUp' || e.key === 'k') move(i - 1);
    else if (e.key === 'Enter') void restoreEntry(item);
    else if (e.key === 'Delete') setAsking(`${item.kind}:${item.id}`);
    else return;
    e.preventDefault();
  };

  return (
    <div className="trash" data-compact={compact || undefined}>
      <p className="trash__note">
        Kept for {days} days{limit !== null ? ` or until Recently deleted passes ${limit} GB` : ''}, then
        removed for good. Restore puts one back where it was.
      </p>
      {list.data?.unavailable.includes('sources') ? (
        <p className="trash__warn" role="status">
          Sources are not available right now.{' '}
          <Button type="button" variant="link" onClick={() => void list.refetch()}>
            Try again
          </Button>
        </p>
      ) : null}
      {kinds.size > 1 ? (
        <div className="rail__tabs trash__chips" role="group" aria-label="Show">
          <button
            type="button"
            className="rail__tab"
            aria-pressed={shown === 'all'}
            onClick={() => setFilter('all')}
          >
            All
          </button>
          {CHIPS.filter((c) => kinds.has(c.id)).map((c) => (
            <button
              key={c.id}
              type="button"
              className="rail__tab"
              aria-pressed={shown === c.id}
              onClick={() => setFilter(c.id)}
            >
              {c.label}
            </button>
          ))}
        </div>
      ) : null}
      {items.length === 0 ? (
        <p className="rail__empty">Nothing deleted lately. Things you delete wait here for {days} days.</p>
      ) : (
        <>
          <ul ref={rows} className="rail__list trash__list" aria-label="Recently deleted">
            {items.map((t, i) => {
              const key = `${t.kind}:${t.id}`;
              const contents = contentsLine(t.contents);
              return (
                <li
                  key={key}
                  className="rail__row trash__row"
                  data-trash-row
                  tabIndex={i === active ? 0 : -1}
                  onFocus={(e) => e.target === e.currentTarget && setActive(i)}
                  onKeyDown={(e) => onKey(e, t, i)}
                >
                  <div className="rail__item trash__item">
                    <Icon name={ICON[t.kind]} size={14} />
                    <span className="trash__text">
                      <span className="rail__label" dir="auto">
                        {t.title}
                        {t.private ? (
                          <span className="trash__lock" role="img" aria-label="Private">
                            <Icon name="lock" size={11} />
                          </span>
                        ) : null}
                      </span>
                      <span className="trash__when">
                        {[
                          contents,
                          t.notebook && t.kind !== 'notebook' ? `In ${t.notebook.title}` : null,
                          kept.has(key)
                            ? `Deleted ${relative(t.deleted_at)}. Kept forever`
                            : `Deleted ${relative(t.deleted_at)}. ${goesIn(t)}`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      {t.caution ? <span className="trash__caution">{t.caution}</span> : null}
                    </span>
                  </div>
                  {asking === key ? (
                    <div
                      className="trash__confirm"
                      role="group"
                      aria-label={`Delete “${t.title}” for good?`}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.stopPropagation();
                          setAsking(null);
                        }
                      }}
                    >
                      <span className="trash__ask">
                        Delete for good?{t.kind === 'notebook' ? ` ${MEMORY_STAYS}` : ''}
                      </span>
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        onClick={() => {
                          setAsking(null);
                          void deleteNow(t);
                        }}
                      >
                        Delete
                      </Button>
                      <Button type="button" size="sm" autoFocus onClick={() => setAsking(null)}>
                        Keep it
                      </Button>
                    </div>
                  ) : (
                    <div className="rail__more trash__actions">
                      <Tip label="Restore">
                        <IconButton
                          type="button"
                          size="xs"
                          label={`Restore ${t.title}`}
                          tip={false}
                          onClick={() => void restoreEntry(t)}
                        >
                          <Icon name="undo" size={13} />
                        </IconButton>
                      </Tip>
                      <DropMenu
                        items={[
                          {
                            label: kept.has(key) ? 'Stop keeping forever' : 'Keep forever',
                            icon: 'pin',
                            onSelect: () =>
                              void keepVersion(
                                { kind: 'deleted', object_id: 'all', version_id: key },
                                !kept.has(key),
                              ),
                          },
                          {
                            label: 'Delete now',
                            icon: 'trash',
                            danger: true,
                            onSelect: () => setAsking(key),
                          },
                        ]}
                        trigger={
                          <IconButton type="button" size="xs" label={`More for ${t.title}`}>
                            <Icon name="more" size={13} />
                          </IconButton>
                        }
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="trash__foot">
            <Button type="button" onClick={() => setAll(true)}>
              <Icon name="trash" size={13} />
              Delete all now
            </Button>
          </div>
        </>
      )}
      <ConfirmDialog
        copy={
          all
            ? {
                title: 'Delete all now?',
                body: `This removes ${removalWords(items)} for good. They cannot be restored.${
                  items.some((i) => i.kind === 'notebook') ? ` ${MEMORY_STAYS_MANY}` : ''
                }`,
                action: 'Delete all now',
                keep: 'Keep them',
              }
            : null
        }
        onConfirm={() => void deleteAllNow(shown === 'all' ? undefined : [shown])}
        onClose={() => setAll(false)}
      />
    </div>
  );
}
