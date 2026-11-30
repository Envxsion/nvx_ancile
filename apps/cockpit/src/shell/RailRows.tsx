/**
 * ------------------------------------------------------------------
 *  Title    |  The sidebar's rows
 *  Ref      |  design note: calm chrome · ROADMAP RA1, TC3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One thread and one notebook in the sidebar, split out
 *           |  of Rail.tsx (long-file ratchet). A thread row says its
 *           |  title, what it wants of you, and at most one quiet line
 *           |  under it; its trailing slot holds one thing.
 *  How      |  The trailing slot shows a stat at rest (when it entered
 *           |  its state, or what a run changed) and swaps it for the
 *           |  More button on hover or focus in the same cell, so the
 *           |  row never changes size (calm.css). The diff stat is
 *           |  asked for only by an engine row that is drawn, and
 *           |  shares the run's worktree query, so a card elsewhere
 *           |  and this row read once.
 *  Note     |  The Rail passes what each row says (RowFacts, from
 *           |  railStatus.ts); a row never reads the preferences
 *           |  itself, so a switch in the Display menu redraws only
 *           |  rows whose words changed.
 * ------------------------------------------------------------------
 */

import { IconButton, ListRow, spring } from '@nvx/aperture';
import type { WorktreeCard } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { m as motion } from 'motion/react';
import { type CSSProperties, memo, useEffect, useRef, useState } from 'react';
import { hueVar } from '../lib/format';
import { renameThread } from '../lib/threads';
import type { Hue, NotebookView, ThreadSummary } from '../lib/types';
import { MailCount } from '../mail/MailCount';
import { type NotebookLike, notebookTarget } from '../menus/bindings/notebook';
import { threadTarget } from '../menus/bindings/thread';
import { useObjectMenu } from '../menus/useObjectMenu';
import { Icon, isIconName } from '../ui/Icon';
import { lazyHost } from '../ui/lazyHost';
import { fetchRunWorktrees, worktreeKey } from '../worktrees/data';
import { diffStat } from './railStatus';
import { ATTENTION_LABEL, type Attention, type topOf } from './selection';

// Deleting a notebook from its row (Undo first, and the one question a run going can ask); loaded on use.
const DeleteNotebook = lazyHost(() => import('../notebooks/DeleteNotebook'), 'DeleteNotebook');

export type RowKind = 'notebook' | 'thread';

export function ActivePlate() {
  return <motion.span className="rail__plate" layoutId="rail-active" transition={spring.snappy} />;
}

function InlineRename({ initial, onDone }: { initial: string; onDone: (title: string | null) => void }) {
  const [v, setV] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.select(), []);
  return (
    <input
      ref={ref}
      className="rail__rename"
      value={v}
      aria-label="Thread name"
      onChange={(e) => setV(e.target.value)}
      onBlur={() => onDone(v.trim() && v.trim() !== initial ? v : null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onDone(v.trim() && v.trim() !== initial ? v : null);
        if (e.key === 'Escape') onDone(null);
        e.stopPropagation();
      }}
    />
  );
}

/**
 * What a thread wants of you, in one small mark. Working pulses (the live dot, the one place
 * signal violet means "live"); needs you is an amber shield; an unread answer is a solid dot
 * that stays until you open the thread. Reduced motion turns the pulse into a still ring.
 */
export function AttentionMark({ state, count }: { state: Attention; count?: number }) {
  if (state === 'none') return null;
  const label = count && count > 1 ? `${ATTENTION_LABEL[state]}: ${count}` : ATTENTION_LABEL[state];
  if (state === 'working') return <span className="live-dot rail__working" role="img" aria-label={label} />;
  if (state === 'needs_you')
    return (
      <span className="rail__needs" role="img" aria-label={label}>
        <Icon name="shield" size={12} />
        {count && count > 1 ? (
          <span data-num data-text="badge">
            {count}
          </span>
        ) : null}
      </span>
    );
  return (
    <span className="rail__unread" role="img" aria-label={label}>
      {count && count > 1 ? (
        <span data-num data-text="badge">
          {count}
        </span>
      ) : null}
    </span>
  );
}

/** Shown on a row only while Shift is held over it: a click opens a new window (styles/window.css). */
function WindowMark() {
  return <Icon name="ext" size={12} className="rail__window" />;
}

/** What a run changed, from its worktree card: "+12 −3", or '' while unknown or when nothing changed. */
function useRunChanges(runId: string | null): { stat: string; words: string } {
  const q = useQuery({
    queryKey: worktreeKey(runId ?? ''),
    queryFn: () => fetchRunWorktrees(runId as string),
    enabled: !!runId,
    // A row asks once and lives with the answer for a minute: a diff stat is a glance, not a reading.
    staleTime: 60_000,
    retry: false,
  });
  const card: WorktreeCard | undefined = q.data?.find((w) => w.changes) ?? q.data?.[0];
  const c = card?.changes ?? null;
  const stat = diffStat(c);
  return {
    stat,
    words: stat && c ? `${c.additions} lines added and ${c.deletions} removed in ${c.files} files` : '',
  };
}

export interface ThreadRowProps {
  t: ThreadSummary;
  active: boolean;
  cursor: boolean;
  /** The one row Tab reaches (roving tabindex); the others are reached with the arrow keys. */
  roving: boolean;
  onFocusRow: (kind: RowKind, id: string) => void;
  draft: boolean;
  notebooks: NotebookView[];
  renaming: boolean;
  setRenaming: (id: string | null) => void;
  icon?: boolean;
  selected: boolean;
  attention: Attention;
  /** The chosen threads, read when the menu opens (a stable function, so rows do not redraw for it). */
  getSelection?: () => readonly string[];
  /** The one quiet line under the title; empty keeps the row to one line. */
  note?: string;
  /** What the trailing slot holds at rest: "5m", "+12 −3". Hover or focus swaps it for More. */
  stat?: string;
  /** The run whose diff stat this row may show in place of `stat`. */
  runId?: string | null;
  /** The row sits in a status section, which already says what state it is in: no "Working…" words. */
  grouped?: boolean;
}

export const ThreadRow = memo(function ThreadRow({
  t,
  active,
  cursor,
  roving,
  onFocusRow,
  draft,
  notebooks,
  renaming,
  setRenaming,
  icon,
  selected,
  attention,
  getSelection,
  note = '',
  stat = '',
  runId = null,
  grouped = false,
}: ThreadRowProps) {
  const navigate = useNavigate();
  // One menu for a thread, from the action registry (menus/): right-click, the menu key, a long press
  // and this row's "…" all open it. It is built when it opens, not while the list scrolls.
  const menu = useObjectMenu(() =>
    threadTarget(t, {
      notebooks,
      active,
      setRenaming,
      go: (to) => void navigate({ to }),
      selection: getSelection?.() ?? [],
    }),
  );
  const changes = useRunChanges(runId);
  const shown = changes.stat || stat;

  if (renaming)
    return (
      <div className="rail__item" data-active={active || undefined}>
        {active ? <ActivePlate /> : null}
        <InlineRename
          initial={t.title}
          onDone={(title) => {
            setRenaming(null);
            if (title) void renameThread(t.id, title);
          }}
        />
      </div>
    );

  const busy = attention === 'working' || attention === 'needs_you';
  return (
    <>
      <ListRow
        as="div"
        dense
        className="rail__row"
        data-cursor={cursor || undefined}
        data-note={note ? '' : undefined}
        {...menu.bind}
        title={t.title}
        renderMain={({ className, 'data-row-main': rowMain }) => (
          <Link
            to="/t/$threadId"
            params={{ threadId: t.id }}
            className={`${className} rail__item`}
            data-row-main={rowMain}
            data-active={active || undefined}
            data-thread={t.id}
            data-selected={selected || undefined}
            data-note={note ? '' : undefined}
            draggable
            tabIndex={roving ? 0 : -1}
            onFocus={() => onFocusRow('thread', t.id)}
            onDoubleClick={(e) => {
              e.preventDefault();
              setRenaming(t.id);
            }}
            onKeyDown={(e) => {
              if (e.key === 'F2') {
                e.preventDefault();
                setRenaming(t.id);
              }
            }}
            title={t.fromClaudeCode ? `${t.title}, from Claude Code` : t.title}
            dir="auto"
          >
            {active ? <ActivePlate /> : null}
            <span className="rail__line">
              {icon ? (
                <Icon
                  name={t.pinned ? 'pin' : t.fromClaudeCode ? 'command' : 'thread'}
                  size={14}
                  className={t.pinned ? 'gilt-ink' : undefined}
                />
              ) : null}
              <span className="rail__label">{t.title}</span>
              {selected ? <span className="sr-only">, selected</span> : null}
              <AttentionMark state={attention} />
              <MailCount threadId={t.id} />
              {draft && !active ? (
                <span className="rail__draft" title="Unsent draft" data-text="badge">
                  Draft
                </span>
              ) : null}
              <WindowMark />
              {t.branches > 1 && !busy ? (
                <span className="rail__meta" title={`${t.branches} branches`}>
                  <Icon name="branch" size={12} />
                  <span data-num>{t.branches}</span>
                </span>
              ) : null}
              {busy && !grouped ? (
                <span className="rail__meta rail__state" data-state={attention}>
                  {attention === 'working' ? 'Working…' : 'Needs an answer'}
                </span>
              ) : null}
            </span>
            {note ? (
              <span className="rail__note" data-icon={icon || undefined} data-text="meta">
                {note}
              </span>
            ) : null}
          </Link>
        )}
        actions={
          <span className="rail__trail">
            {shown ? (
              <span
                className="rail__meta rail__stat rail__time"
                data-num
                title={changes.words || undefined}
                aria-hidden={changes.words ? undefined : true}
              >
                {shown}
                {changes.words ? <span className="sr-only">: {changes.words}</span> : null}
              </span>
            ) : null}
            <IconButton
              type="button"
              size="xs"
              className="rail__more"
              tabIndex={roving ? 0 : -1}
              label={`More for ${t.title}`}
              {...menu.more}
            >
              <Icon name="more" size={14} />
            </IconButton>
          </span>
        }
      />
      {menu.node}
    </>
  );
});

/** A notebook in the sidebar: its row, and the one menu every notebook has (menus/). */
export function NotebookRow({
  n,
  active,
  cursor,
  roving,
  onFocusRow,
  joined,
  top,
}: {
  n: NotebookLike;
  active: boolean;
  cursor: boolean;
  roving: boolean;
  onFocusRow: (kind: RowKind, id: string) => void;
  joined: boolean;
  top: ReturnType<typeof topOf>;
}) {
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState<'one' | 'all' | null>(null);
  const menu = useObjectMenu(() =>
    notebookTarget(n, {
      open: () => void navigate({ to: '/n/$notebookId', params: { notebookId: n.id } }),
      newThread: () => void navigate({ to: '/', search: { notebook: n.id } }),
      remove: () => setDeleting('one'),
      removeAll: () => setDeleting('all'),
    }),
  );
  return (
    <>
      <ListRow
        as="div"
        dense
        className="rail__row"
        data-cursor={cursor || undefined}
        {...menu.bind}
        title={n.title}
        renderMain={({ className, 'data-row-main': rowMain }) => (
          <Link
            to="/n/$notebookId"
            params={{ notebookId: n.id }}
            className={`${className} rail__item rail__item--notebook${joined ? ' rail__item--joined' : ''}`}
            data-row-main={rowMain}
            data-active={active || undefined}
            data-notebook={n.id}
            tabIndex={roving ? 0 : -1}
            onFocus={() => onFocusRow('notebook', n.id)}
            title={joined ? 'Same repository as the notebook above' : undefined}
            style={{ '--hue': hueVar((n.color as Hue) ?? 'chalk') } as CSSProperties}
            dir="auto"
          >
            {active ? <ActivePlate /> : null}
            {isIconName(n.icon) ? (
              <Icon name={n.icon} size={13} className="rail__glyph" />
            ) : (
              <span className="rail__swatch" aria-hidden="true" />
            )}
            <span className="rail__label">{n.title}</span>
            {n.pinned ? <Icon name="pin" size={11} className="gilt-ink" /> : null}
            {top ? <AttentionMark state={top.state} count={top.count} /> : null}
            <WindowMark />
            <span className="rail__meta" data-num title={`${n.sources} sources`}>
              {n.sources}
            </span>
          </Link>
        )}
      />
      {menu.node}
      {deleting ? (
        <DeleteNotebook
          n={n}
          everything={deleting === 'all'}
          onClose={() => setDeleting(null)}
          leave={() => active && void navigate({ to: '/' })}
          restore={() => void navigate({ to: '/n/$notebookId', params: { notebookId: n.id } })}
        />
      ) : null}
    </>
  );
}
