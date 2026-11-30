/**
 * ------------------------------------------------------------------
 *  Title    |  What the lab changed
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Under a lab answer: every file it added, changed or
 *           |  deleted, with the diff one click away, and Undo, which
 *           |  puts the lab folder back as it was before the run.
 *  How      |  GET /runs/:id/diff compares the folder with the run's
 *           |  baseline checkpoint in Core's shadow store; Undo goes
 *           |  through the same flow as every engine (undo/useUndoFlow).
 *           |  Diff lines are coloured by their first character only:
 *           |  plain, readable, no syntax engine needed.
 *  Note     |  TODO(phase-3): side-by-side review with @pierre/diffs
 *           |  and a terminal view (xterm.js) for long shell output.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { keys } from '../lib/data';
import { queryClient } from '../lib/query';
import { type LabChange, labChanges, undoLabFile } from '../lib/turns';
import { type ConfirmCopy, ConfirmDialog } from '../ui/Confirm';
import { Icon } from '../ui/Icon';
import { useUndoFlow } from '../undo/useUndoFlow';

function Patch({ patch }: { patch: string }) {
  const lines = patch
    .split('\n')
    .filter(
      (l) => !l.startsWith('===') && !l.startsWith('---') && !l.startsWith('+++') && !l.startsWith('\\'),
    )
    // A patch's lines never reorder, so their position is a stable identity.
    .map((text, line) => ({ text, line }));
  return (
    <pre className="lab-diff" data-num>
      {lines.map(({ text: l, line }) => (
        <span
          key={line}
          data-line={
            l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('@@') ? 'hunk' : 'ctx'
          }
        >
          {l || ' '}
        </span>
      ))}
    </pre>
  );
}

const STATUS_WORD: Record<NonNullable<LabChange['status']>, string> = {
  added: 'Added',
  modified: 'Changed',
  deleted: 'Deleted',
};

/** Names the file and says what becomes of it; the other files stay as they are. */
export function undoFileCopy(f: LabChange): ConfirmCopy {
  const what =
    f.status === 'added'
      ? 'The lab added this file, so it is removed.'
      : f.status === 'deleted'
        ? 'The lab deleted this file, so it comes back.'
        : 'It goes back to how it was before this run.';
  return {
    title: `Put ${f.file} back?`,
    body: `${what} The other files the lab changed stay as they are.`,
    action: 'Put file back',
  };
}

export function LabChanges({
  runId,
  undone,
  threadId,
}: {
  runId: string;
  undone: boolean;
  threadId: string;
}) {
  const changes = useQuery({
    queryKey: ['lab-changes', runId],
    queryFn: () => labChanges(runId),
    staleTime: 10_000,
  });
  const [busy, setBusy] = useState(false);
  const flow = useUndoFlow();
  const [pending, setPending] = useState<LabChange | null>(null);
  const items = changes.data?.items ?? [];
  if (changes.isPending || (items.length === 0 && !undone)) return null;

  const undo = () => flow.start({ kind: 'run', runId, threadId });

  const undoOne = async (f: LabChange) => {
    if (!f.file) return;
    setBusy(true);
    if (await undoLabFile(runId, f.file, threadId)) {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['lab-changes', runId] }),
        queryClient.invalidateQueries({ queryKey: keys.thread(threadId) }),
      ]);
    }
    setBusy(false);
  };

  return (
    <section className="lab-changes" aria-label="Files the lab changed">
      <header className="lab-changes__head">
        <Icon name="node" size={13} />
        <span>
          {undone ? 'Undone. ' : ''}
          {items.length === 0
            ? 'No files differ from before this run'
            : `${items.length} ${items.length === 1 ? 'file' : 'files'} changed`}
        </span>
        {changes.data?.undo && items.length > 0 ? (
          <Button type="button" size="sm" onClick={() => void undo()} disabled={busy || flow.busy}>
            {flow.busy ? 'Undoing' : 'Undo these changes'}
          </Button>
        ) : null}
      </header>
      <ul className="lab-changes__list">
        {items.map((f) => (
          <li key={f.file} className="lab-changes__item">
            <details>
              <summary>
                <span className="lab-changes__status" data-status={f.status}>
                  {STATUS_WORD[f.status ?? 'modified']}
                </span>
                <span className="lab-changes__file" data-num>
                  {f.file}
                </span>
                <span className="mute" data-num>
                  +{f.additions} −{f.deletions}
                </span>
              </summary>
              {f.patch ? <Patch patch={f.patch} /> : null}
            </details>
            {changes.data?.undo && !undone && f.file ? (
              <Button
                type="button"
                size="sm"
                className="lab-changes__undo"
                onClick={() => setPending(f)}
                disabled={busy}
                aria-label={`Undo this file: ${f.file}`}
              >
                Undo this file
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {flow.dialog}
      <ConfirmDialog
        copy={pending ? undoFileCopy(pending) : null}
        onConfirm={() => pending && void undoOne(pending)}
        onClose={() => setPending(null)}
      />
    </section>
  );
}
