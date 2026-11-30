/**
 * The task state over memory stores, for the in-memory Core (support/harness.ts) and for tests of its own:
 * the log, a recorder, a service, and a message tree that tells them which runs sit on a branch's path.
 */

import type { MemoryRunStore } from '../../src/runs/store';
import { MemorySettings } from '../../src/settings';
import { HandoverService, threadSummariser } from '../../src/taskstate/handover';
import type { PathSource, ThreadFacts } from '../../src/taskstate/pg-context';
import type { ContextOf } from '../../src/taskstate/recorder';
import { TaskRecorder } from '../../src/taskstate/recorder';
import { type ResumeDeps, ResumeService } from '../../src/taskstate/resume';
import { type TaskStateDeps, TaskStateService } from '../../src/taskstate/service';
import { MemoryTaskBackend, TaskStateLog } from '../../src/taskstate/store';
import { TurnWork } from '../../src/taskstate/work';
import type { MemoryThreadRepo } from '../../src/threads/repo';

export interface TaskStateHarnessOptions {
  /** Threads whose notebook is private (their state is private). */
  privateThreads?: string[];
  /** The folders a thread's files live in (the reality check). */
  rootsOf?: TaskStateDeps['rootsOf'];
  /** Is the utility model on this machine (a private thread is refreshed only then)? Default no. */
  utilityIsLocal?: boolean;
  /** HO2c: which models a thread may hand over to (default: all). */
  modelAllowed?: (
    threadId: string,
    modelId: string,
  ) => Promise<{ ok: true; window: number | null } | { ok: false; reason: string }>;
  /** HO2c: what the resume check asks of the world; each defaults to "nothing differs". */
  resume?: Partial<ResumeDeps>;
  /** Called when a state moved (the bus topic task.state.changed). */
  onChanged?: (c: { thread: string; run: string; rev: number }) => void;
  /** GH1g B11: the kinds of outside text a thread or run read (null: none; a throw: unreadable). Default: not asked. */
  taintSources?: PathSource['taintSources'];
}

/** The thread and the runs on a message's path, read from the memory repo. */
export function memoryPaths(
  repo: MemoryThreadRepo,
  privateThreads: readonly string[] = [],
  taintSources?: PathSource['taintSources'],
): PathSource {
  return {
    ...(taintSources && { taintSources }),
    async thread(id): Promise<ThreadFacts | null> {
      const t = await repo.getThread(id);
      return t
        ? {
            notebook_id: t.notebook_id ?? null,
            private: privateThreads.includes(id),
            title: t.title,
            active_head_id: t.active_head_id ?? null,
          }
        : null;
    },
    async runsOnPath(threadId, headId) {
      if (!headId) return [];
      const all = await repo.messages(threadId);
      const byId = new Map(all.map((m) => [m.id, m]));
      const out: string[] = [];
      let cur = byId.get(headId);
      const seen = new Set<string>();
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        const merged = (cur.provenance as { merge?: { state_run?: string } } | undefined)?.merge?.state_run;
        const run = cur.run_id ?? merged;
        if (run && !out.includes(run)) out.push(run);
        cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
      }
      return out;
    },
  };
}

export function taskStateOver(
  repo: MemoryThreadRepo,
  runs: Pick<MemoryRunStore, 'get'>,
  o: TaskStateHarnessOptions = {},
) {
  const backend = new MemoryTaskBackend();
  const log = new TaskStateLog(backend, undefined, o.onChanged);
  const paths = memoryPaths(repo, o.privateThreads, o.taintSources);
  const contextOf: ContextOf = async (runId) => {
    const run = await runs.get(runId);
    if (!run?.threadId) return null;
    const t = await repo.getThread(run.threadId);
    let base: string | null = null;
    // The nearest run before this one on its branch that has a state.
    for (const id of run.messageId ? await paths.runsOnPath(run.threadId, run.messageId) : []) {
      if (id !== runId && (await log.get(id))) {
        base = id;
        break;
      }
    }
    return {
      runId,
      threadId: run.threadId,
      notebookId: t?.notebook_id ?? null,
      private: (o.privateThreads ?? []).includes(run.threadId),
      baseRunId: base,
      title: t?.title ?? null,
    };
  };
  const recorder = new TaskRecorder(log, contextOf);
  const work = new TurnWork(recorder, log, contextOf);
  const service = new TaskStateService({
    log,
    contextOf,
    paths,
    ...(o.rootsOf && { rootsOf: o.rootsOf }),
    utilityIsLocal: () => o.utilityIsLocal ?? false,
  });
  const settings = new MemorySettings();
  const handover = new HandoverService({
    service,
    log,
    settings,
    thread: async (id) => {
      const t = await repo.getThread(id);
      return t ? { id: t.id, notebook_id: t.notebook_id ?? null, title: t.title } : null;
    },
    modelAllowed: o.modelAllowed ?? (async () => ({ ok: true, window: 200_000 })),
    summaryFor: async () => null,
    summariseThread: threadSummariser(repo),
  });
  const resume = new ResumeService({
    log,
    run: async (id) => {
      const r = await runs.get(id);
      return r
        ? { id: r.id, status: r.status, kind: r.kind, threadId: r.threadId, traceId: r.traceId }
        : undefined;
    },
    context: contextOf,
    otherLiveRuns: async () => 0,
    openApprovals: async () => 0,
    folderNow: async () => null,
    notebookOf: async (threadId) => (await repo.getThread(threadId))?.notebook_id ?? null,
    engineVersion: async () => undefined,
    roots: async () => [],
    readFile: async () => null,
    noteHead: async () => null,
    modelsMissing: async () => [],
    steps: async () => [],
    regate: async () => ({ outcome: 'allow', reason: null }),
    retry: async () => false,
    ...o.resume,
  });
  return { backend, log, recorder, work, service, paths, contextOf, handover, settings, resume };
}
