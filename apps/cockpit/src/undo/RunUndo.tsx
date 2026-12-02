/**
 * ------------------------------------------------------------------
 *  Title    |  What Undo covers, on a run's card, and the undo controls
 *  Ref      |  spec LB5 (UI) · FB review 16 Nov, B7
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Under an answer that used tools: one quiet line that
 *           |  says what Undo puts back and what it cannot ("3 files
 *           |  put back. Not undone: 1 push, npm install
 *           |  (node_modules)."), with Undo this run beside it. On a
 *           |  finished step that changed files, Undo this step. After
 *           |  an undo the line says so and offers Redo.
 *  How      |  GET /runs/:id/undo (computed from the run's own tool
 *           |  calls and the store). A run with no tool step shows
 *           |  nothing. The controls use `useUndoFlow`, which asks for
 *           |  a plan first and opens the choice dialog only when a
 *           |  file changed since or the project's git would move.
 *  Note     |  TODO(phase-5): Undo this step also in the step's right-click
 *           |  menu (CX1 action registry).
 *           |  Quiet by default (QU1): the step control is in the
 *           |  step's open body and shows on hover or focus on a
 *           |  pointer device. The run line is muted meta text.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { useQuery } from '@tanstack/react-query';
import { openHistory } from '../history/open';
import { keys } from '../lib/data';
import { queryClient } from '../lib/query';
import type { ThreadView } from '../lib/types';
import { fetchRunUndo, runUndoKey } from '../lib/undo';
import { useUndoFlow } from './useUndoFlow';

/** The run line. `button` is false where another control already undoes the run (the lab's changes list). */
export function RunUndo({
  runId,
  threadId,
  button = true,
}: {
  runId: string;
  threadId: string;
  button?: boolean;
}) {
  const q = useQuery({
    queryKey: runUndoKey(runId),
    queryFn: () => fetchRunUndo(runId),
    staleTime: 10_000,
    retry: false,
  });
  const flow = useUndoFlow();
  const c = q.data;
  if (!c) return null;
  // A run that never used a tool has nothing to say.
  if (!c.folders.length && !c.not_undone.length && !c.off) return null;
  const files = c.files.put_back + c.files.removed;
  const undone = c.undone && !c.undone.redone ? c.undone : null;
  return (
    <p
      className="undo-line"
      data-text="meta"
      data-off={c.off ?? undefined}
      data-undone={undone ? true : undefined}
    >
      <span className="undo-line__text">
        {undone ? 'Undone. ' : ''}
        {c.line}
      </span>
      {button && c.enabled && files > 0 && !undone ? (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="undo-line__act"
          busy={flow.busy}
          onClick={() => void flow.start({ kind: 'run', runId, threadId })}
        >
          Undo this run
        </Button>
      ) : null}
      {c.enabled && c.folders[0] ? (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="undo-line__act"
          onClick={() => openHistory({ kind: 'checkpoint', id: (c.folders[0] as { id: string }).id })}
        >
          Folder history
        </Button>
      ) : null}
      {undone ? (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="undo-line__act"
          busy={flow.busy}
          onClick={() => void flow.start({ kind: 'redo', undoId: undone.undo_id, threadId })}
        >
          Redo
        </Button>
      ) : null}
      {flow.dialog}
    </p>
  );
}

/** The run a tool step belongs to, read from the thread already loaded. */
function runOfCall(threadId: string, callId: string): { runId: string; live: boolean } | null {
  const t = queryClient.getQueryData<ThreadView>(keys.thread(threadId));
  const m = t?.messages.find(
    (x) => x.runId && x.parts?.some((p) => p.type === 'tool_call' && p.call_id === callId),
  );
  return m?.runId ? { runId: m.runId, live: m.status === 'streaming' || m.status === 'pending' } : null;
}

/** On a finished step that changed files: Undo this step. Nothing at all when it changed none. */
export function StepUndo({ threadId, callId }: { threadId: string; callId: string }) {
  const found = runOfCall(threadId, callId);
  const q = useQuery({
    queryKey: runUndoKey(found?.runId ?? ''),
    queryFn: () => fetchRunUndo(found?.runId as string),
    enabled: !!found && !found.live,
    staleTime: 10_000,
    retry: false,
  });
  const flow = useUndoFlow();
  const step = q.data?.folders.flatMap((f) => f.steps).find((s) => s.call === callId);
  if (!found || !q.data?.enabled || !step || step.files === 0 || q.data.undone) return null;
  return (
    <div className="step-undo">
      <Button
        type="button"
        variant="link"
        size="sm"
        busy={flow.busy}
        onClick={() => void flow.start({ kind: 'step', runId: found.runId, call: callId, threadId })}
      >
        Undo this step
      </Button>
      <span className="mute" data-num>
        {step.files === 1 ? '1 file' : `${step.files} files`}
      </span>
      {flow.dialog}
    </div>
  );
}
