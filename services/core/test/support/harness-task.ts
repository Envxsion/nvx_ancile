/**
 * ------------------------------------------------------------------
 *  Title    |  The task state in the in-memory Core: its turn hooks and
 *           |  handover route
 *  Ref      |  LF1 · moved out of harness.ts unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Give the conductor the task state hooks it reads on a
 *           |  turn, and mount the handover routes over the task state,
 *           |  when a test built the harness with one.
 *  How      |  Both take the task state taskStateOver made
 *           |  (support/task-state.ts). The turn hooks render the
 *           |  state, refresh it on compaction and record what a run
 *           |  did.
 *  Note     |  The ask-an-agent route here makes its thread over the
 *           |  memory repo with fixed ids and no model.
 * ------------------------------------------------------------------
 */

import { ulid } from 'ulid';
import type { MemoryRunStore } from '../../src/runs/store';
import { handoverRoutes } from '../../src/taskstate/handover-routes';
import type { MemoryThreadRepo } from '../../src/threads/repo';
import { WORKSPACE_ID } from './harness-consts';
import type { taskStateOver } from './task-state';

type TaskKit = ReturnType<typeof taskStateOver>;

/** What the conductor reads of the task state on a turn. */
export function taskTurnHooks(task: TaskKit) {
  return {
    taskState: async (q: {
      threadId: string;
      headId: string;
      runId: string;
      local: boolean;
      cloudOk: boolean;
    }) =>
      (
        await task.service.renderFor(q.threadId, q.headId, {
          runId: q.runId,
          local: q.local,
          cloudOk: q.cloudOk,
        })
      )?.text ?? null,
    compactionState: task.service.refreshHook(),
    taskWork: {
      answered: (a: { runId: string; userText: string; answerText: string }) => task.work.afterAnswer(a),
      toolSettled: (a: { runId: string; tool: string; args: unknown; ok: boolean }) =>
        task.work.toolSettled(a),
    },
    handoverHold: (q: { threadId: string; headId: string; runId: string }) =>
      task.handover.holdsTools(q.threadId, q.headId, q.runId),
    sourcesUsed: async (runId: string, sources: { id: string; version: string | null }[]) => {
      for (const s of sources) await task.recorder.mirrorSource(runId, s.id, s.version);
    },
  };
}

/** The handover routes (continue on another model, ask the agent that did it) over the task state. */
export function taskHandoverRoute(d: { task: TaskKit; repo: MemoryThreadRepo; runs: MemoryRunStore }) {
  const { task, repo, runs } = d;
  return handoverRoutes({
    resume: task.resume,
    handover: task.handover,
    ask: {
      service: task.service,
      log: task.log,
      summaryFor: async () => null,
      createThread: async (a) => {
        const t = await repo.createThread({
          id: `thr_ask_${ulid()}`,
          workspace_id: WORKSPACE_ID,
          title: a.title,
          notebook_id: a.notebookId,
        });
        return { id: t.id, notebook_id: t.notebook_id ?? null };
      },
      seedMessage: async (a) => {
        const id = `msg_${ulid()}`;
        await repo.insertMessage({
          id,
          thread_id: a.threadId,
          parent_id: null,
          role: 'user',
          parts: [{ type: 'text', text: a.text }],
          status: 'complete',
          model_id: null,
          trace_id: 't'.repeat(32),
        });
        await repo.updateMessage(id, {
          provenance: { merge: { state_run: a.stateRun, ask_agent: { run_id: a.fromRunId } } },
        });
        await repo.patchThread(a.threadId, { active_head_id: id, root_message_id: id });
        return id;
      },
      newRunId: () => `ask_${ulid()}`,
      titleOf: async (id) => (await repo.getThread(id))?.title ?? 'a thread',
    },
    runThread: async (id) => {
      const r = await runs.get(id);
      return r ? { threadId: r.threadId } : null;
    },
    threadOk: async (id) => (await repo.getThread(id))?.workspace_id === WORKSPACE_ID,
    cloudOk: async () => true,
  });
}
