/**
 * ------------------------------------------------------------------
 *  Title    |  A thread's task state
 *  Ref      |  ROADMAP.md HO2 · docs/api.md (Task state) · spec RL1 (HO2b)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Read a thread's task state for the side panel's Task tab
 *           |  and send a person's edits to it. Small on purpose: the
 *           |  Drawer asks it only whether the tab should show, and the
 *           |  panel itself loads when the tab opens.
 *  How      |  One query per thread, `['task-state', threadId]`. The bus
 *           |  topic task.state.changed makes it stale (lib/events.ts), so
 *           |  a run writing to it, a refresh landing or another window's
 *           |  edit all arrive without polling. An edit carries the run
 *           |  and revision that were on screen; Core refuses a stale one
 *           |  with `task_state.changed_since`, which `editTaskState`
 *           |  turns into a plain "changed" result so the panel can offer
 *           |  to reload instead of showing a toast.
 *  Note     |  Demo data has no task state. The actions HO2c adds
 *           |  (Resume, Continue on another model, Hand to…, Ask the
 *           |  agent that did this) are in lib/handover.ts.
 * ------------------------------------------------------------------
 */

import type { PatchTaskStateRequest, TaskStateEdit, TaskStateView } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { notify } from '../state/notify';
import { ApiCallError, api } from './api';
import { queryClient } from './query';

export const taskKeys = {
  thread: (threadId: string) => ['task-state', threadId] as const,
};

/** The task state of a thread's open branch; absent id (a new thread, a demo): nothing is asked. */
export function useTaskState(threadId: string | undefined) {
  return useQuery({
    queryKey: taskKeys.thread(threadId ?? 'none'),
    enabled: !!threadId?.startsWith('thr_'),
    queryFn: () => api.get<TaskStateView>(`/threads/${threadId}/task-state`),
    staleTime: 30_000,
  });
}

export type EditResult =
  | { ok: true; view: TaskStateView }
  /** Another window, or a run, changed the state since it was shown. Nothing was written. */
  | { ok: false; reason: 'changed' | 'gone' | 'failed' };

/** Send a person's edits against the run and revision on screen. Never throws. */
export async function editTaskState(
  threadId: string,
  seen: Pick<TaskStateView, 'run_id' | 'rev'>,
  edits: TaskStateEdit[],
): Promise<EditResult> {
  if (!seen.run_id) return { ok: false, reason: 'gone' };
  const body: PatchTaskStateRequest = { run_id: seen.run_id, rev: seen.rev, edits };
  try {
    const view = await api.patch<TaskStateView>(`/threads/${threadId}/task-state`, body);
    queryClient.setQueryData(taskKeys.thread(threadId), view);
    return { ok: true, view };
  } catch (error) {
    if (error instanceof ApiCallError) {
      const code = error.body.error.code;
      if (code === 'task_state.changed_since') return { ok: false, reason: 'changed' };
      if (code === 'task_state.line_gone' || code === 'task_state.not_found')
        return { ok: false, reason: 'gone' };
      notify({ level: 'error', title: error.body.error.title, body: error.body.error.hint });
    } else {
      notify({
        level: 'error',
        title: "That change didn't reach Core",
        body: 'Nothing changed. Check that NVX Ancile is running, then try again.',
      });
    }
    return { ok: false, reason: 'failed' };
  }
}

/** The state of a branch of a thread, for Merge: both sides are read, whatever the open branch is. */
export function useBranchTaskState(threadId: string, head: string) {
  return useQuery({
    queryKey: ['task-state', threadId, 'head', head] as const,
    queryFn: () => api.get<TaskStateView>(`/threads/${threadId}/task-state?head=${encodeURIComponent(head)}`),
    staleTime: 60_000,
  });
}

/* ---- words (pure, so the tests read the same words the panel shows) --------------------------------------------- */

export const FILE_MARKS: Record<string, string> = {
  applied: 'Applied',
  proposed: 'Proposed',
  declined: 'Declined',
  reverted: 'Put back',
};

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

/** What the state holds, in a line, for the merge dialog. */
export function summaryLine(v: Pick<TaskStateView, 'state'>): string {
  const s = v.state;
  if (!s) return 'Nothing recorded';
  const parts = [
    s.decisions.length ? plural(s.decisions.length, 'decision', 'decisions') : null,
    s.files.length ? plural(s.files.length, 'file', 'files') : null,
    s.items.some((i) => i.open)
      ? plural(s.items.filter((i) => i.open).length, 'open item', 'open items')
      : null,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Only the goal';
}

/** Where the goal came from, as a short phrase for a tooltip; the title is the only one shown in words. */
export function goalSourceWords(source: 'title' | 'model' | 'person'): string {
  if (source === 'title') return 'Taken from the thread title';
  if (source === 'person') return 'Written by you';
  return 'Written by the model';
}

/** The foot of the panel, when the model reads a shorter version than the one shown. */
export function overBoundWords(folded: TaskStateView['render']): string | null {
  if (!folded?.over) return null;
  const f = folded.folded;
  const left = [
    f.decisions ? plural(f.decisions, 'earlier decision', 'earlier decisions') : null,
    f.files ? plural(f.files, 'earlier file', 'earlier files') : null,
    f.closed_items ? plural(f.closed_items, 'settled item', 'settled items') : null,
    f.open_items ? plural(f.open_items, 'older open item', 'older open items') : null,
  ].filter(Boolean);
  return left.length
    ? `This is long. The model reads a shorter version, without ${left.join(', ')}.`
    : 'This is long. The model reads a shorter version.';
}
