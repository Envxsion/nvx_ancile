/**
 * ------------------------------------------------------------------
 *  Title    |  Conductor: small turn hooks kept out of pipeline.ts
 *  Ref      |  QF15b, QF15c, QF15d
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the pieces tonight's fixes added to the chat turn
 *           |  so pipeline.ts stays under its line limit: how a flow
 *           |  step starts as the chat does, what the model is told
 *           |  about the project folder, and the task-state notes
 *           |  after an answer and after a tool call.
 *  How      |  Plain functions over the thread repo, the epoch store
 *           |  and the `taskWork` hooks. pipeline.ts calls them where
 *           |  the code used to sit inline; behaviour is unchanged.
 *  Note     |  Read only: a flow never opens or changes an epoch.
 *           |  Errors from the task-state notes are logged and the
 *           |  turn goes on.
 * ------------------------------------------------------------------
 */

import type { Part } from '@nvx/contracts';
import { forStepModel } from '../flows/stepMemory';
import type { ModelMessage } from '../gateway/types';
import { noticeOnce, SECRET_NOTICE, scrubAnswer } from '../permissions/secretGuard';
import { linkedLine, scratchLine } from '../reach/finder';
import type { RunEventInput } from '../runs/events';
import type { MessageRecord, ThreadRepo } from '../threads/repo';
import { textOf } from '../threads/repo';
import { branchKeyFor, historyFor, pathFor } from './context';
import { maskReasoning } from './deltaBatcher';
import type { EpochRecord, EpochStore } from './epoch';

/**
 * QF15d: a flow step starts as the plain chat does: the latest epoch's frozen system prompt on this branch, the
 * earlier messages as they were sent, and the thread's cache scope. Null when nothing was sent on this branch yet.
 */
export async function flowThreadStart(
  repo: ThreadRepo,
  epochs: EpochStore,
  all: MessageRecord[],
  cp: {
    input: { userMessageId: string; threadId: string };
    compaction?: { skipThrough?: string | null } | null;
  },
  /** The step's own model: a note written for another model is taken out of the frozen prompt (QF15f). */
  model?: { id: string } | null,
): Promise<{
  system: string;
  history: ModelMessage[];
  cache: { threadId: string; branch: string; epochId: string };
} | null> {
  const path = pathFor(all, cp.input.userMessageId);
  const sentMap = await repo.sentForms(path.map((m) => m.id));
  let prev: EpochRecord | undefined;
  for (let i = path.length - 1; i >= 0 && !prev; i--) {
    const id = sentMap.get((path[i] as MessageRecord).id)?.epoch_id;
    if (id) prev = await epochs.get(id);
  }
  if (!prev) return null;
  return {
    system: forStepModel(prev.system_text, model?.id),
    history: historyFor(all, cp.input.userMessageId, cp.compaction?.skipThrough, sentMap),
    cache: {
      threadId: cp.input.threadId,
      branch: branchKeyFor(all, cp.input.userMessageId),
      epochId: prev.id,
    },
  };
}

/** QF15b: where file and terminal tools work, in the model's words (a relative path starts there). */
export const projectFolderLine = (
  project: { dir: string; linked?: { path: string; mode: 'read' | 'write' }[] } | null,
  threadId?: string,
): string =>
  project
    ? [
        `Project folder: this notebook's project folder is ${project.dir.split('\\').join('/')}. File tools and the terminal start there, so a relative path or a command without a folder means that folder, not the shared /workspace. Work inside it.`,
        linkedLine(project.linked), // RP2b: the folders linked beside it, and which are read only
        threadId && project.linked?.length ? scratchLine(threadId) : '',
      ]
        .filter(Boolean)
        .join('\n\n')
    : '';

type Warner = { warn(o: object, msg: string): void };

export interface TaskWorkHooks {
  answered(a: {
    runId: string;
    userText: string;
    answerText: string;
    /** RP2b: where the turn happened, so reach can hear the person's words. */
    threadId?: string;
    notebookId?: string | null;
  }): Promise<unknown>;
  toolSettled(a: { runId: string; tool: string; args: unknown; ok: boolean }): Promise<unknown>;
}

/** QF15c: the plan, next step, decision and goal a turn made go into the task state (no model). */
export async function noteAnswerWork(
  work: TaskWorkHooks | undefined,
  repo: ThreadRepo,
  runId: string,
  cp: {
    input: { userMessageId: string; typedByPerson?: boolean; threadId?: string; notebookId?: string | null };
    parts: Part[];
  },
  log: Warner,
): Promise<void> {
  if (!work) return;
  // QF15f: a turn nobody typed (Beam, Insights, a flow test, an automation) has no words to take a decision from.
  const userText = cp.input.typedByPerson
    ? textOf((await repo.getMessage(cp.input.userMessageId))?.parts ?? [])
    : '';
  await work
    .answered({
      runId,
      userText,
      answerText: textOf(cp.parts),
      ...(cp.input.threadId && { threadId: cp.input.threadId }),
      notebookId: cp.input.notebookId ?? null,
    })
    .catch((err: unknown) => log.warn({ err }, 'the task state could not note the work of the turn'));
}

/**
 * QF15a: an answer never keeps a detected secret in full, in what is stored or what is shown. The parts are
 * replaced in place; the person is told once per run.
 */
export async function maskAnswerSecrets(
  cp: { parts: Part[] },
  runId: string,
  messageId: string,
  emit: (e: RunEventInput) => Promise<unknown>,
): Promise<void> {
  const text = scrubAnswer(cp.parts);
  const thought = maskReasoning(text.parts);
  const masked = { parts: thought.parts, hit: text.hit || thought.hit };
  if (!masked.hit) return;
  cp.parts = masked.parts;
  await emit({ type: 'message.snapshot', message_id: messageId, parts: cp.parts });
  if (noticeOnce(runId)) await emit({ type: 'warning', code: 'secret.removed', message: SECRET_NOTICE });
}

/** QF15c: a file a tool wrote or deleted joins the task state (read from the call, not from its result). */
export async function noteToolWork(
  work: TaskWorkHooks | undefined,
  runId: string,
  call: { tool: string; args: unknown },
  ok: boolean,
  log: Warner,
): Promise<void> {
  await work
    ?.toolSettled({ runId, tool: call.tool, args: call.args, ok })
    .catch((err: unknown) => log.warn({ err }, 'the task state could not note a file a tool wrote'));
}

/** QF15b: the notebook's project folder, read now (null: the shared workspace). */
export async function projectFolderOf(
  find:
    | ((notebookId: string, runId?: string) => Promise<{ dir: string; roots: string[] } | null>)
    | undefined,
  notebookId: string | null | undefined,
  /** RP2a: the run asking, so a run with a worktree of its own is given that folder. */
  runId?: string,
): Promise<{ dir: string; roots: string[] } | null> {
  return notebookId && find ? await find(notebookId, runId).catch(() => null) : null;
}
