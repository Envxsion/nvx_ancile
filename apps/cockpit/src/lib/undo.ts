/**
 * ------------------------------------------------------------------
 *  Title    |  Undo from the thread
 *  Ref      |  spec LB5 (UI) · contracts undo.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Undo a step, a run, or everything since a message, and
 *           |  redo, for every engine (the built-in agent, the lab,
 *           |  Claude Code, the ACP engines).
 *  How      |  Every undo asks Core for a plan first (`preview`), then
 *           |  the same request without it. A plan with files changed
 *           |  since, or with the project's own git to put back, opens
 *           |  the choice dialog (undo/UndoDialog.tsx); any other plan
 *           |  goes ahead at once. After an undo a toast offers Redo.
 *           |  A file changed since is kept unless the person takes
 *           |  the undo for it.
 *  Note     |  Undo is the paired window's action: Core refuses a
 *           |  script with the install key.
 * ------------------------------------------------------------------
 */

import type { RunUndo, UndoOutcome } from '@nvx/contracts';
import { notify } from '../state/notify';
import { ApiCallError, api } from './api';
import { keys } from './data';
import { queryClient } from './query';

export type { RunUndo, UndoOutcome };
export type UndoChoices = Record<string, 'keep' | 'take'>;

/** What is being undone. `redo` brings back what an undo took away. */
export type UndoTarget =
  | { kind: 'run'; runId: string; threadId: string; file?: string }
  | { kind: 'step'; runId: string; call: string; threadId: string }
  | { kind: 'after'; runId: string; call: string; threadId: string }
  | { kind: 'message'; messageId: string; threadId: string }
  | { kind: 'redo'; undoId: string; threadId: string };

export const runUndoKey = (runId: string) => ['run-undo', runId] as const;

export const fetchRunUndo = (runId: string) => api.get<RunUndo>(`/runs/${runId}/undo`);

function route(t: UndoTarget): { path: string; body: Record<string, unknown> } {
  switch (t.kind) {
    case 'run':
      return {
        path: `/runs/${t.runId}/undo`,
        body: { scope: 'run', ...(t.file && { only: [t.file] }) },
      };
    case 'step':
      return { path: `/runs/${t.runId}/undo`, body: { scope: 'step', call: t.call } };
    case 'after':
      return { path: `/runs/${t.runId}/undo`, body: { scope: 'after', call: t.call } };
    case 'message':
      return { path: `/messages/${t.messageId}/undo-to`, body: {} };
    case 'redo':
      return { path: `/undo/${t.undoId}/redo`, body: {} };
  }
}

export const sendUndo = (t: UndoTarget, o: { preview: boolean; choices?: UndoChoices; refs?: boolean }) => {
  const r = route(t);
  return api.post<UndoOutcome>(r.path, {
    ...r.body,
    preview: o.preview,
    ...(o.choices && { choices: o.choices }),
    ...(o.refs && { refs: true }),
  });
};

/** Files changed since, listed for a choice. */
export const conflictsOf = (o: UndoOutcome) => o.files.filter((f) => f.conflict);

/** Does this plan need a word from the person before it goes ahead? */
export const needsChoice = (o: UndoOutcome): boolean =>
  conflictsOf(o).length > 0 || !!o.refs?.changes.length || !!o.refs?.blocked;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What the toast says after an undo. */
export function doneWords(o: UndoOutcome, t: UndoTarget): { title: string; body: string } {
  const n = o.counts.put_back + o.counts.removed;
  const what =
    t.kind === 'redo'
      ? 'Redone'
      : t.kind === 'step'
        ? 'Step undone'
        : t.kind === 'message'
          ? 'Gone back to the message'
          : 'Run undone';
  const parts: string[] = [];
  if (o.counts.kept)
    parts.push(
      `${plural(o.counts.kept, 'file')} kept as you changed ${o.counts.kept === 1 ? 'it' : 'them'}.`,
    );
  if (o.counts.failed)
    parts.push(`${plural(o.counts.failed, 'file')} could not be changed (is it open in another program?).`);
  if (o.too_large.length) parts.push(`${plural(o.too_large.length, 'file')} over 25 MB left alone.`);
  if (o.refs?.applied) parts.push("The project's git branches are back where they were.");
  if (o.refs?.not_undone.length) parts.push(`Not undone: ${o.refs.not_undone.join(', ')}.`);
  return {
    title: `${what}: ${plural(n, 'file')} ${t.kind === 'redo' ? 'put back as before' : 'put back'}`,
    body:
      parts.join(' ') ||
      (t.kind === 'redo' ? 'The folder is as it was before the undo.' : 'Redo brings them back.'),
  };
}

function refresh(t: UndoTarget): void {
  void queryClient.invalidateQueries({ queryKey: ['run-undo'] });
  void queryClient.invalidateQueries({ queryKey: ['lab-changes'] });
  void queryClient.invalidateQueries({ queryKey: ['task-state', t.threadId] });
  void queryClient.invalidateQueries({ queryKey: keys.thread(t.threadId) });
}

const failure = (error: unknown, what: string) =>
  notify({
    level: 'warn',
    title: error instanceof ApiCallError ? error.body.error.title : `${what} did not run`,
    body:
      error instanceof ApiCallError
        ? [error.body.error.detail, error.body.error.hint].filter(Boolean).join(' ')
        : 'Nothing was changed. Check that NVX Ancile is running, then try again.',
  });

/** Make the change, tell the person, and offer Redo. Resolves true when files moved. */
export async function applyUndo(
  t: UndoTarget,
  o: { choices?: UndoChoices; refs?: boolean } = {},
): Promise<boolean> {
  try {
    const out = await sendUndo(t, { preview: false, ...o });
    refresh(t);
    if (out.state === 'nothing') {
      notify({
        level: 'info',
        title: 'Nothing to put back',
        body: 'Every file is already as it was.',
      });
      return false;
    }
    const words = doneWords(out, t);
    notify({
      level: out.counts.failed ? 'warn' : 'success',
      title: words.title,
      body: words.body,
      ttlMs: 15_000,
      ...(out.redo &&
        out.undo_id &&
        t.kind !== 'redo' && {
          action: {
            label: 'Redo',
            run: () => void applyUndo({ kind: 'redo', undoId: out.undo_id as string, threadId: t.threadId }),
          },
        }),
    });
    return true;
  } catch (error) {
    failure(error, 'Undo');
    return false;
  }
}

/** The plan for an undo; null when Core could not make one (the person was told). */
export async function planUndo(t: UndoTarget): Promise<UndoOutcome | null> {
  try {
    return await sendUndo(t, { preview: true });
  } catch (error) {
    failure(error, 'Undo');
    return null;
  }
}
