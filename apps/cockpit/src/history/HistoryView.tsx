/**
 * ------------------------------------------------------------------
 *  Title    |  History view (the one component)
 *  Ref      |  HI1 sections 2, 5 and 7 (spec HI1) · docs/history.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show the past of any object the same way: a spine of
 *           |  versions, newest first, each saying who made it, when,
 *           |  and what changed. Pick one to see it against now, then
 *           |  restore it, keep it forever, copy its link or delete it.
 *  How      |  `kind` and `objectId` say what; Core's adapter for the
 *           |  kind answers. The spine is a line in the kind's hue.
 *           |  Restore never destroys: it makes a new version and
 *           |  offers Undo, and when a newer change exists it opens
 *           |  as a merge (both sides, nothing written) instead. A
 *           |  version whose content is missing says so with Repair,
 *           |  never a broken preview. Delete this version is shown
 *           |  only where the kind allows it, and says why when it is
 *           |  refused (cited, kept, in use). With Core away the last
 *           |  list stays and the actions say they wait. `compact`
 *           |  shows the last five and "Open history" (a tile's back).
 *           |  Recently deleted is this same view, grouped by kind
 *           |  (history/Shelf.tsx).
 *  Note     |  TODO(phase-5): "Compare with…" (two versions), "Branch
 *           |  from here" (notes, repositories) and "Summarise what
 *           |  changed" (a model, with its cost, following the
 *           |  notebook's privacy) wait on NK1, NB2-branches and RP1.
 *           |  The branch lanes are drawn by the branch tree until the
 *           |  RP1 tree shares the drawing.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { HISTORY_KIND_INFO, type HistoryDiff, type HistoryEntry, type HistoryKind } from '@nvx/contracts';
import { type CSSProperties, useEffect, useMemo, useState } from 'react';
import { relative } from '../lib/format';
import {
  deleteVersion,
  exactTime,
  keepVersion,
  lastSeen,
  MARK_WORDS,
  markSeen,
  repairVersion,
  restoreVersion,
  sinceWords,
  sizeWords,
  useHistory,
  useHistoryDiff,
  whoWords,
} from '../lib/history';
import { notify } from '../state/notify';
import { Icon } from '../ui/Icon';
import { loadError } from '../ui/LoadFailed';
import { Skeleton } from '../ui/primitives';
import { Shelf } from './Shelf';

/** The hue each kind draws its spine in (identity tokens; signal violet is never used for this). */
export const KIND_HUE: Record<HistoryKind, string> = {
  deleted: 'chalk',
  source: 'cyan',
  memory: 'jade',
  flow: 'azure',
  settings: 'amber',
  thread: 'magenta',
  note: 'coral',
  checkpoint: 'cyan',
  repo_file: 'jade',
};

const COMPACT_ENTRIES = 5;

export interface HistoryViewProps {
  kind: HistoryKind;
  /** The object's id (a memory path, a source id, a flow id, a scope, or `all` for Recently deleted). */
  objectId: string;
  /** A tile's back: the last five, with "Open history". */
  compact?: boolean;
  onOpenAll?: () => void;
  /** A link opened it: this version starts selected. */
  selected?: string | null;
  /** The person's window can reach Core. False: actions wait. */
  online?: boolean;
}

export function HistoryView(p: HistoryViewProps) {
  if (p.kind === 'deleted') return <Shelf compact={p.compact ?? false} />;
  return <Spine {...p} />;
}

function Spine({
  kind,
  objectId,
  compact = false,
  onOpenAll,
  selected: initial = null,
  online = true,
}: HistoryViewProps) {
  const q = useHistory(kind, objectId);
  const [picked, setPicked] = useState<string | null>(initial);
  const [asking, setAsking] = useState<string | null>(null);
  const [since] = useState(() => lastSeen(kind, objectId));
  const info = HISTORY_KIND_INFO[kind];
  const items = q.data?.items ?? [];
  const shown = compact ? items.slice(0, COMPACT_ENTRIES) : items;
  const away = q.isError && !!q.data;

  // The look is remembered for "Since you last looked", once the list has been seen.
  useEffect(() => {
    if (q.data && !compact) markSeen(kind, objectId);
  }, [q.data, kind, objectId, compact]);

  const sinceLine = useMemo(() => sinceWords(items, since), [items, since]);

  if (q.isPending) return <Skeleton lines={3} label="Loading history" />;
  if (q.isError && !q.data) {
    const e = loadError(q.error, 'History').error;
    return (
      <div className="history__empty" role="alert">
        <p>{e.title}</p>
        <p>{e.hint}</p>
        <Button type="button" variant="link" onClick={() => void q.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (q.data?.planned)
    return (
      <p className="history__empty" role="status">
        History for {info.label.toLowerCase()} is not available yet.
      </p>
    );
  if (items.length === 0)
    return (
      <p className="history__empty" role="status">
        No earlier versions yet.
      </p>
    );

  const hue = { '--hue': `var(--s-${KIND_HUE[kind]})` } as CSSProperties;
  const can = online && !away;

  return (
    <div className="history" style={hue} data-kind={kind} data-compact={compact || undefined}>
      {away ? (
        <p className="history__note" role="status">
          NVX Ancile is not answering. This is the last list. Changes wait until it is back.
        </p>
      ) : null}
      {q.data?.unavailable ? (
        <p className="history__note" role="status">
          Some versions are not available right now, so this list may be short.
        </p>
      ) : null}
      {sinceLine && !compact ? (
        <p className="history__since" role="status">
          {sinceLine}
        </p>
      ) : null}
      <ol className="history__spine" aria-label="Versions, newest first">
        {shown.map((e) => (
          <Entry
            key={e.version_id}
            e={e}
            open={picked === e.version_id}
            can={can}
            compact={compact}
            asking={asking === e.version_id}
            onToggle={() => setPicked((cur) => (cur === e.version_id ? null : e.version_id))}
            onAsk={(on) => setAsking(on ? e.version_id : null)}
            current={items.find((i) => i.marks.includes('current'))?.version_id ?? null}
          />
        ))}
      </ol>
      {compact && items.length > COMPACT_ENTRIES ? (
        <Button type="button" variant="link" className="history__all" onClick={onOpenAll}>
          Open history
        </Button>
      ) : null}
    </div>
  );
}

function Entry({
  e,
  open,
  can,
  compact,
  asking,
  current,
  onToggle,
  onAsk,
}: {
  e: HistoryEntry;
  open: boolean;
  can: boolean;
  compact: boolean;
  asking: boolean;
  current: string | null;
  onToggle: () => void;
  onAsk: (on: boolean) => void;
}) {
  const size = sizeWords(e.size_bytes);
  const kept = e.marks.includes('kept');
  const [merge, setMerge] = useState<{ current: string; restored: string } | null>(null);
  const body = `history-${e.kind}-${e.version_id}`.replace(/[^A-Za-z0-9_-]/g, '_');

  const restore = async () => {
    const r = await restoreVersion(e, current ? { against: current } : {});
    if (r?.outcome === 'merge' && r.merge) setMerge(r.merge);
  };

  return (
    <li className="history__entry" data-missing={e.content === 'missing' || undefined}>
      <button
        type="button"
        className="history__head"
        aria-expanded={open}
        aria-controls={open ? body : undefined}
        onClick={onToggle}
      >
        <span className="history__dot" aria-hidden="true" />
        <span className="history__text">
          <span className="history__what" dir="auto">
            {e.summary}
          </span>
          <span className="history__meta">
            <span>{whoWords(e.author)}</span>
            <time dateTime={e.at} title={exactTime(e.at)}>
              {relative(e.at)}
            </time>
            {size && !compact ? <span title="Space this version holds">{size}</span> : null}
          </span>
        </span>
        {e.marks.length ? (
          <span className="history__marks">
            {e.marks.map((m) => (
              <span key={m} className="history__mark" data-mark={m}>
                {MARK_WORDS[m] ?? m}
              </span>
            ))}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="history__body" id={body}>
          {e.content === 'missing' ? (
            <div className="history__missing" role="status">
              <p>This version's content is missing.</p>
              <Button type="button" size="sm" disabled={!can} onClick={() => void repairVersion(e)}>
                Repair
              </Button>
            </div>
          ) : (
            <Preview e={e} />
          )}
          {merge ? (
            <div className="history__merge" role="group" aria-label="A newer change exists">
              <p>
                This changed after you opened it. Nothing was overwritten. Compare the two, then restore
                anyway if you want this version.
              </p>
              <div className="history__sides">
                <pre role="group" aria-label="Now">
                  {merge.current}
                </pre>
                <pre role="group" aria-label="This version">
                  {merge.restored}
                </pre>
              </div>
              <Button
                type="button"
                size="sm"
                disabled={!can}
                onClick={() => {
                  setMerge(null);
                  void restoreVersion(e);
                }}
              >
                Restore anyway
              </Button>
            </div>
          ) : null}
          <div className="history__actions" role="group" aria-label={`Actions for ${e.summary}`}>
            {e.actions.includes('restore') ? (
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={!can}
                onClick={() => void restore()}
              >
                Restore
              </Button>
            ) : e.restorable_reason ? (
              <span className="history__why">{e.restorable_reason}</span>
            ) : null}
            <Button
              type="button"
              size="sm"
              disabled={!can}
              aria-pressed={kept}
              onClick={() => void keepVersion(e, !kept)}
            >
              {kept ? 'Stop keeping' : 'Keep forever'}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                void navigator.clipboard?.writeText(e.link).then(
                  () => notify({ level: 'success', title: 'Link copied' }),
                  () => notify({ level: 'warn', title: 'The link was not copied', body: e.link }),
                );
              }}
            >
              Copy link
            </Button>
            {e.actions.includes('delete') && !asking ? (
              <Button
                type="button"
                size="sm"
                className="history__delete"
                disabled={!can}
                onClick={() => onAsk(true)}
              >
                Delete this version
              </Button>
            ) : null}
          </div>
          {asking ? (
            <div className="history__confirm" role="group" aria-label="Delete this version for good?">
              <span>Delete this version for good? It cannot be restored.</span>
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={() => {
                  onAsk(false);
                  void deleteVersion(e);
                }}
              >
                Delete
              </Button>
              <Button type="button" size="sm" autoFocus onClick={() => onAsk(false)}>
                Keep it
              </Button>
            </div>
          ) : e.delete_refused && !e.marks.includes('current') ? (
            <p className="history__why">Cannot be deleted: {e.delete_refused}</p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** The diff against now, in the kind's own form. */
export function Preview({ e }: { e: Pick<HistoryEntry, 'kind' | 'object_id' | 'version_id'> }) {
  const d = useHistoryDiff(e.kind, e.object_id, e.version_id);
  if (d.isPending) return <Skeleton lines={2} label="Loading the comparison" />;
  if (d.isError || !d.data)
    return (
      <p className="history__why" role="status">
        The comparison could not be loaded. Try again in a moment.
      </p>
    );
  return <DiffBody d={d.data} />;
}

export function DiffBody({ d }: { d: HistoryDiff }) {
  if (d.missing)
    return (
      <p className="history__why" role="status">
        This version's content is missing.
      </p>
    );
  if (d.form === 'words' && d.words?.length)
    return (
      <p className="history__diff" dir="auto">
        {d.words.map((w, i) =>
          w.op === 'ins' ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: runs of one diff, never reordered
            <ins key={i} className="diff__ins">
              {w.text}
            </ins>
          ) : w.op === 'del' ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: runs of one diff, never reordered
            <del key={i} className="diff__del">
              {w.text}
            </del>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: runs of one diff, never reordered
            <span key={i}>{w.text}</span>
          ),
        )}
      </p>
    );
  if (d.form === 'patch' && d.patch)
    return (
      <pre className="history__patch" role="group" aria-label="Changes since this version">
        {d.patch.split('\n').map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: lines of one patch, never reordered
          <span key={i} data-line={line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : undefined}>
            {line}
            {'\n'}
          </span>
        ))}
      </pre>
    );
  if (d.form === 'structural' && d.rows?.length)
    return (
      <ul className="history__rows" aria-label="Changes since this version">
        {d.rows.map((r, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows of one diff, never reordered
          <li key={i}>
            <span className="history__rowlabel">{r.label}</span>
            <span>
              {r.from === null ? <em>none</em> : <del className="diff__del">{r.from}</del>}
              <Icon name="expand" size={11} />
              {r.to === null ? <em>none</em> : <ins className="diff__ins">{r.to}</ins>}
            </span>
          </li>
        ))}
      </ul>
    );
  return (
    <p className="history__why" role="status">
      {d.note ?? 'Nothing to compare.'}
    </p>
  );
}
