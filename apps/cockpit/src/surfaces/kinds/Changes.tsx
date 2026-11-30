/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: changes
 *  Ref      |  roadmap DI1, GU1 (DI3e) · spec DI3 §3, §5.6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show what a run changed so the person can review it and
 *           |  keep it or take it back: the files with lines added and
 *           |  removed (each opens to its diff), and the buttons of the
 *           |  system the run worked in.
 *  How      |  The model named the run; everything drawn comes from
 *           |  `/live` (kept by useLive, read only while the run is
 *           |  writing). A run in its own folder offers Merge (with its
 *           |  conflict preview and the branch to merge into), Keep and
 *           |  Discard through POST /worktrees/:id/actions; a run that
 *           |  worked in place offers Undo through the undo store's own
 *           |  route (with Redo in the toast). Nothing can be pressed
 *           |  while the run still writes. A merged, kept, discarded or
 *           |  undone run says so and offers nothing more. Paths and
 *           |  diffs are text nodes.
 *  Note     |  The same routes as the card under the answer
 *           |  (worktrees/WorktreeCard.tsx), so the two never disagree:
 *           |  each press refreshes that card's query too.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import {
  type ChangesDiff,
  type ChangesFile,
  type ChangesLive,
  changesSummary,
  type WorktreeAction,
} from '@nvx/contracts';
import { useEffect, useState } from 'react';
import { ApiCallError } from '../../lib/api';
import { queryClient } from '../../lib/query';
import { useThreadId } from '../../lib/threadContext';
import { applyUndo } from '../../lib/undo';
import { notify } from '../../state/notify';
import { actOnWorktree, fetchMergePreview, worktreeKey } from '../../worktrees/data';
import { getDiff, useLive } from '../live';
import { useSurfaceValue } from '../processor';
import type { KindProps } from './types';

type Ask =
  | { kind: 'overlap'; files: string[]; into?: string }
  | { kind: 'conflicts'; files: string[]; into?: string }
  | { kind: 'unmerged'; words: string }
  | { kind: 'text'; words: string }
  | null;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const list = (xs: string[]) =>
  xs.length <= 3 ? xs.join(', ') : `${xs.slice(0, 3).join(', ')} and ${xs.length - 3} more`;

/** What the surface says of itself, in one quiet line. */
export function stateLine(l: ChangesLive): string {
  switch (l.state) {
    case 'working':
      return 'Still working. Files appear here as it writes them.';
    case 'ready':
      return l.mode === 'worktree'
        ? `In its own folder${l.worktree?.branch ? `, on ${l.worktree.branch}` : ''}. Your folder is untouched until you merge.`
        : 'Made in your folder. Undo puts it back as it was.';
    case 'merged':
      return `Merged${l.worktree?.base_branch ? ` into ${l.worktree.base_branch}` : ''}.`;
    case 'kept':
      return `Kept${l.worktree?.branch ? ` on ${l.worktree.branch}` : ''}. Nothing was merged.`;
    case 'discarded':
      return 'Discarded.';
    case 'undone':
      return 'Undone. The files are back as they were before this run.';
    case 'nothing':
      return 'This run changed no file.';
    default:
      return 'The folder this run worked in is gone, so there is nothing to show.';
  }
}

const said = (err: unknown) =>
  err instanceof ApiCallError
    ? {
        code: err.body.error.code,
        title: err.body.error.title,
        hint: err.body.error.hint,
        detail: err.body.error.detail,
      }
    : null;

const counts = (f: ChangesFile) =>
  f.additions === null || f.deletions === null ? '' : `+${f.additions} −${f.deletions}`;

const kindOfLine = (ln: string): 'hunk' | 'add' | 'del' | 'ctx' =>
  ln.startsWith('@@')
    ? 'hunk'
    : ln.startsWith('+') && !ln.startsWith('+++')
      ? 'add'
      : ln.startsWith('-') && !ln.startsWith('---')
        ? 'del'
        : 'ctx';

function DiffView({ surfaceId, path }: { surfaceId: string; path: string }) {
  const [d, setD] = useState<ChangesDiff | 'wait' | 'gone'>('wait');
  useEffect(() => {
    let dead = false;
    setD('wait');
    getDiff(surfaceId, path).then(
      (x) => !dead && setD(x),
      () => !dead && setD('gone'),
    );
    return () => {
      dead = true;
    };
  }, [surfaceId, path]);
  if (d === 'wait') return <div className="sf__wait" style={{ height: 56 }} role="status" />;
  if (d === 'gone')
    return <p className="sf__note">This diff is not available any more. The file may have changed back.</p>;
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable diff must be reachable and scrollable by keyboard
    <pre className="sf-chg__diff" role="region" tabIndex={0} aria-label={`Changes to ${path}`}>
      {d.patch
        .replace(/\n$/, '')
        .split('\n')
        .map((ln, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: lines of one fixed text
          <span key={i} className="sf-chg__ln" data-k={kindOfLine(ln)}>
            {ln === '' ? ' ' : ln}
          </span>
        ))}
      {d.truncated ? (
        <span className="sf-chg__ln" data-k="hunk">
          The rest of this diff is left out.
        </span>
      ) : null}
    </pre>
  );
}

export function Changes({ p }: KindProps) {
  const live = useSurfaceValue<ChangesLive | null>(p, '/live');
  const { refresh } = useLive(p);
  const threadId = useThreadId();
  const [open, setOpen] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  if (!live)
    return (
      <div className="sf-chg" data-live-state="loading">
        <div className="sf__wait" role="status" />
      </div>
    );

  const wt = live.worktree;
  const done = () => {
    void queryClient.invalidateQueries({ queryKey: ['repos'] });
    if (live.run_id) void queryClient.invalidateQueries({ queryKey: worktreeKey(live.run_id) });
    refresh();
  };

  const run = async (action: WorktreeAction) => {
    if (!wt) return;
    setBusy(true);
    setNote(null);
    try {
      const res = await actOnWorktree(wt.id, action);
      setAsk(null);
      if (res.merge?.conflicts.length)
        setNote(
          `The merge stopped on ${list(res.merge.conflicts)}. Resolve ${res.merge.conflicts.length === 1 ? 'it' : 'them'} in the repository panel.`,
        );
      else if (action.op === 'merge')
        notify({
          level: 'info',
          title: 'Merged',
          body: res.merge?.output || 'The work of the run is merged.',
        });
      done();
    } catch (err) {
      const e = said(err);
      if (e?.code === 'worktree.overlap')
        setAsk({ kind: 'overlap', files: (e.detail ?? '').split('\n').filter(Boolean) });
      else if (e?.code === 'worktree.unmerged') setAsk({ kind: 'unmerged', words: `${e.title}. ${e.hint}` });
      else
        setAsk({
          kind: 'text',
          words: e ? `${e.title}. ${e.hint}` : 'That did not go through. Nothing was changed.',
        });
    } finally {
      setBusy(false);
    }
  };

  const merge = async (into?: string) => {
    if (!wt) return;
    setBusy(true);
    setNote(null);
    try {
      const pre = await fetchMergePreview(wt.id, into);
      if (pre.state === 'conflicts')
        return setAsk({ kind: 'conflicts', files: pre.conflicts, ...(into && { into }) });
      if (pre.overlap.length) return setAsk({ kind: 'overlap', files: pre.overlap, ...(into && { into }) });
      if (pre.state === 'unknown' && pre.message) return setAsk({ kind: 'text', words: pre.message });
    } catch (err) {
      const e = said(err);
      return setAsk({
        kind: 'text',
        words: e ? `${e.title}. ${e.hint}` : 'The merge could not be looked at first. Nothing was changed.',
      });
    } finally {
      setBusy(false);
    }
    await run({ op: 'merge', ...(into && { into }) });
  };

  const undo = async () => {
    if (!live.run_id || !threadId) return;
    setBusy(true);
    try {
      await applyUndo({ kind: 'run', runId: live.run_id, threadId });
      done();
    } finally {
      setBusy(false);
    }
  };

  const target = wt?.merge_target;
  const canAct = live.state === 'ready';
  const head = live.totals.files ? changesSummary(live) : 'No files changed';

  return (
    <div className="sf-chg" data-live-state={live.state} data-mode={live.mode}>
      <p className="sf__ask">{head}</p>
      {live.files.length ? (
        <ul
          className="sf-chg__files"
          aria-label="Files this run changed"
          data-long={live.files.length > 8 ? '' : undefined}
          tabIndex={live.files.length > 8 ? 0 : undefined}
        >
          {live.files.map((f) => {
            const on = open === f.path;
            return (
              <li key={f.path} className="sf-chg__file" data-row data-open={on || undefined}>
                <button
                  type="button"
                  className="sf-chg__row"
                  aria-expanded={on}
                  onClick={() => setOpen(on ? null : f.path)}
                >
                  <span className="sf-chg__path">{f.path}</span>
                  <span className="sf-chg__kind" data-text="meta">
                    {f.status === 'modified' ? '' : f.status}
                  </span>
                  <span className="sf-chg__counts" data-text="meta">
                    {counts(f)}
                  </span>
                </button>
                {on ? <DiffView surfaceId={p.surfaceId} path={f.path} /> : null}
              </li>
            );
          })}
          {live.files_more ? (
            <li className="sf__note">{`and ${plural(live.files_more, 'more file')}`}</li>
          ) : null}
        </ul>
      ) : null}

      <p className="sf__state sf-chg__line" role="status" aria-live="polite">
        {stateLine(live)}
        {live.note && live.mode === 'in_place' && live.state === 'ready' ? ` ${live.note}` : ''}
      </p>
      {wt?.overlap.length && canAct ? (
        <p className="sf__note">{`${list(wt.overlap)} ${wt.overlap.length === 1 ? 'was' : 'were'} also changed in your folder since this run started.`}</p>
      ) : null}

      {canAct && wt ? (
        <div className="sf__row" role="group" aria-label="What to do with these changes">
          {wt.offers.includes('merge') && wt.merge_blocked ? (
            <p className="sf__note">{`Merge waits: ${wt.merge_blocked}`}</p>
          ) : wt.offers.includes('merge') && target ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="primary"
                busy={busy}
                onClick={() => void merge(target.started_on)}
              >
                {`Merge into ${target.started_on}`}
              </Button>
              {target.now_on ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  busy={busy}
                  onClick={() => void merge(target.now_on as string)}
                >
                  {`Merge into ${target.now_on}`}
                </Button>
              ) : null}
            </>
          ) : wt.offers.includes('merge') ? (
            <Button type="button" size="sm" variant="primary" busy={busy} onClick={() => void merge()}>
              Merge
            </Button>
          ) : null}
          {wt.offers.includes('keep') ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => void run({ op: 'keep' })}
            >
              Keep
            </Button>
          ) : null}
          {wt.offers.includes('discard') ? (
            <Button
              type="button"
              size="sm"
              variant="quiet"
              disabled={busy}
              onClick={() => void run({ op: 'discard' })}
            >
              Discard
            </Button>
          ) : null}
        </div>
      ) : null}
      {canAct && live.can_undo ? (
        <div className="sf__row">
          <Button type="button" size="sm" variant="secondary" busy={busy} onClick={() => void undo()}>
            Undo these changes
          </Button>
        </div>
      ) : null}

      {ask ? (
        <div className="sf-chg__ask" role="group" aria-label="Before this goes ahead">
          {ask.kind === 'overlap' ? (
            <p>{`${list(ask.files)} ${ask.files.length === 1 ? 'was' : 'were'} changed in your folder since this run started. Git will stop and show you any real conflict.`}</p>
          ) : ask.kind === 'conflicts' ? (
            <p>{`Merging will stop on conflicts in ${list(ask.files)}. You resolve them side by side afterwards.`}</p>
          ) : (
            <p>{ask.words}</p>
          )}
          <div className="sf__row">
            {ask.kind === 'overlap' || ask.kind === 'conflicts' ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                busy={busy}
                onClick={() =>
                  void run({ op: 'merge', acknowledge_overlap: true, ...(ask.into && { into: ask.into }) })
                }
              >
                {ask.kind === 'conflicts' ? 'Merge and resolve the conflicts' : 'Merge anyway'}
              </Button>
            ) : ask.kind === 'unmerged' ? (
              <Button
                type="button"
                size="sm"
                variant="danger"
                busy={busy}
                onClick={() => void run({ op: 'discard', confirm_unmerged: true })}
              >
                Discard anyway
              </Button>
            ) : null}
            <Button type="button" size="sm" variant="quiet" onClick={() => setAsk(null)}>
              Not now
            </Button>
          </div>
        </div>
      ) : null}
      {note ? (
        <p className="sf__state sf__state--bad" role="alert">
          {note}
        </p>
      ) : null}
    </div>
  );
}
