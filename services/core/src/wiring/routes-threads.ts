/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the routes for threads, branches, tasks and
 *           |  handovers
 *  Ref      |  LF1 Â· moved out of main.ts unchanged Â· HO2b Â· HO2c Â·
 *           |  docs/api.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Mount the routes for flows, a thread's task state, what
 *           |  a run read from outside, handover and ask-the-agent,
 *           |  tags and bookmarks, where a Claude Code session is
 *           |  stored, threads and branches.
 *  How      |  After a message is sent, a model may suggest a branch
 *           |  and name the thread, only when the person gave those
 *           |  jobs a model. A thread's overhead is counted as a turn
 *           |  counts it, with the system text, the tools and the
 *           |  pinned memory.
 *  Note     |  The order is the order they have always been mounted in.
 * ------------------------------------------------------------------
 */

import { resolve } from 'node:path';
import type { Hono } from 'hono';
import type { Sql } from 'postgres';
import { ulid } from 'ulid';
import type { AppEnv } from '../app';
import type { BuiltinSettings } from '../automations/settings';
import type { ClaudeCodeAssembly } from '../claudecode';
import { claudeConfigDir } from '../claudecode/paths';
import type { PgClaudeCodeStore } from '../claudecode/store';
import { declaredTools, requestOverhead } from '../conductor/overhead';
import { newTraceId } from '../context';
import type { Owner } from '../db/bootstrap';
import type { loadEnv } from '../env';
import type { PgEventBus } from '../events/bus';
import { flowRoutes } from '../flows/routes';
import type { PgFlowStore } from '../flows/store';
import type { FlowsService } from '../flows/turn';
import type { Gateway } from '../gateway/gateway';
import type { ModelRegistry } from '../gateway/registry';
import type { ImageStore } from '../images/store';
import type { JobModels } from '../jobs/store';
import type { MemoryService } from '../memory/service';
import type { FilesNotebookRepo } from '../notes/files-repo';
import type { TaintLedger } from '../permissions/taint';
import type { ProRemoval } from '../pro/types';
import type { RepoService } from '../repos/service';
import type { PgRunStore } from '../runs/store';
import type { RunWorker } from '../runs/worker';
import type { PgNeedToKnowLog, PgPurposeStore } from '../safety/needToKnow';
import { safetyRoutes } from '../safety/routes';
import type { ScopeResolver } from '../scopes';
import type { HandoverService, SummaryChoice } from '../taskstate/handover';
import { handoverRoutes } from '../taskstate/handover-routes';
import type { ResumeService } from '../taskstate/resume';
import { taskStateRoutes } from '../taskstate/routes';
import type { TaskStateService } from '../taskstate/service';
import type { TaskStateLog } from '../taskstate/store';
import { PgBookmarkStore } from '../threads/bookmarks';
import type { PgBranchStore } from '../threads/branches';
import { branchRoutes } from '../threads/branchRoutes';
import type { PgThreadRepo } from '../threads/repo';
import { threadRoutes } from '../threads/routes';
import type { PgSendLocks } from '../threads/send-lock';
import { StoredInService, storedInRoutes } from '../threads/stored-in';
import { branchSuggester } from '../threads/suggest';
import { pgTagIndex, tagRoutes } from '../threads/tagRoutes';
import { threadNamer } from '../threads/title';
import type { ToolDemand } from '../tools/demand';
import type { ToolRegistry } from '../tools/registry';

export function wireThreadRoutes(d: {
  owner: Owner;
  flows: FlowsService;
  threads: PgThreadRepo;
  runStore: PgRunStore;
  worker: RunWorker;
  tools: ToolRegistry;
  registry: ModelRegistry;
  branchStore: PgBranchStore;
  builtinSettings: BuiltinSettings;
  taskService: TaskStateService;
  runPurposes: PgPurposeStore;
  needToKnowLog: PgNeedToKnowLog;
  taintLedger: TaintLedger;
  resumeSvc: ResumeService;
  handoverSvc: HandoverService;
  taskStates: TaskStateLog;
  summaryFor: (
    threadId: string,
    headId: string | null,
    windowTokens: number | null,
    reserve: number,
  ) => Promise<SummaryChoice | null>;
  threadCloudOk: (threadId: string) => Promise<boolean>;
  sql: Sql;
  env: ReturnType<typeof loadEnv>;
  claudeCodeStore: PgClaudeCodeStore;
  claudeCode: ClaudeCodeAssembly;
  imageStore: ImageStore;
  proRemoved: (e: ProRemoval) => Promise<void>;
  notebooks: FilesNotebookRepo;
  flowStore: PgFlowStore;
  sendLocks: PgSendLocks;
  gateway: Gateway;
  scopes: ScopeResolver;
  events: PgEventBus;
  jobModels: JobModels;
  memory: MemoryService;
  repos: RepoService;
  toolDemand: ToolDemand;
}): Hono<AppEnv>[] {
  const {
    owner,
    flows,
    threads,
    runStore,
    worker,
    tools,
    registry,
    branchStore,
    builtinSettings,
    taskService,
    runPurposes,
    needToKnowLog,
    taintLedger,
    resumeSvc,
    handoverSvc,
    taskStates,
    summaryFor,
    threadCloudOk,
    sql,
    env,
    claudeCodeStore,
    claudeCode,
    imageStore,
    proRemoved,
    notebooks,
    flowStore,
    sendLocks,
    gateway,
    scopes,
    events,
    jobModels,
    memory,
    repos,
    toolDemand,
  } = d;
  return [
    flowRoutes({
      workspaceId: owner.workspaceId,
      flows,
      repo: threads,
      runs: runStore,
      worker,
      tools,
      turn: {
        repo: threads,
        runs: runStore,
        worker,
        registry,
        branches: branchStore,
        switches: builtinSettings,
      },
    }),
    taskStateRoutes({ workspaceId: owner.workspaceId, repo: threads, service: taskService }),
    safetyRoutes({
      purposes: runPurposes,
      log: needToKnowLog,
      runExists: async (id) => !!(await runStore.get(id)),
      taint: taintLedger,
    }),
    handoverRoutes({
      resume: resumeSvc,
      handover: handoverSvc,
      ask: {
        service: taskService,
        log: taskStates,
        summaryFor,
        createThread: (a) =>
          threads.createThread({
            id: `thr_${ulid()}`,
            workspace_id: owner.workspaceId,
            title: a.title,
            notebook_id: a.notebookId,
          }),
        // The thread opens with one message that carries the run's record; its state lives under a run of its own.
        seedMessage: async (a) => {
          const id = `msg_${ulid()}`;
          await threads.insertMessage({
            id,
            thread_id: a.threadId,
            parent_id: null,
            role: 'user',
            parts: [{ type: 'text', text: a.text }],
            status: 'complete',
            model_id: null,
            trace_id: newTraceId(),
          });
          await threads.updateMessage(id, {
            provenance: { merge: { state_run: a.stateRun, ask_agent: { run_id: a.fromRunId } } },
          });
          await threads.patchThread(a.threadId, { active_head_id: id, root_message_id: id });
          return id;
        },
        newRunId: () => `ask_${ulid()}`,
        titleOf: async (threadId) => (await threads.getThread(threadId))?.title ?? 'a thread',
        // SC3b: what the run read from outside goes with its record into the new thread.
        carry: async (from, to) => {
          await taintLedger.carry(from, to);
        },
      },
      runThread: async (id) => {
        const r = await runStore.get(id);
        return r ? { threadId: r.threadId } : null;
      },
      threadOk: async (id) => (await threads.getThread(id))?.workspace_id === owner.workspaceId,
      cloudOk: threadCloudOk,
    }),
    tagRoutes({
      workspaceId: owner.workspaceId,
      repo: threads,
      bookmarks: new PgBookmarkStore(sql),
      tags: pgTagIndex(sql),
    }),
    storedInRoutes(
      () =>
        new StoredInService({
          workspaceId: owner.workspaceId,
          dataDir: resolve(env.ANCILE_DATA_DIR),
          threads,
          sessions: () => claudeCodeStore.sessions(owner.workspaceId),
          forgetSession: (id) => claudeCodeStore.removeSession(owner.workspaceId, id),
          claudeDir: () => claudeConfigDir(),
          projectsDir: () => claudeCode.service.projectsDir(),
          excluded: (cwd) => claudeCode.service.folderExcluded(cwd),
          busy: async (threadId, sessionId, cwd) =>
            (await runStore.activeForThread(threadId)).length > 0 ||
            !!(await claudeCode.holders.holder({ sessionId, cwd, modifiedMs: null }).catch(() => null)),
          notebookPrivate: async (id) =>
            (await sql<{ private: boolean }[]>`select private from core.notebooks where id = ${id}`)[0]
              ?.private === true,
        }),
    ),
    threadRoutes({
      afterDelete: async (id) => {
        await imageStore.deleteThread(id);
        await proRemoved({ kind: 'thread', id }).catch(() => undefined);
      },
      repo: threads,
      runs: runStore,
      worker,
      resumeRun: (id, o) => resumeSvc.resume(id, o),
      registry,
      workspaceId: owner.workspaceId,
      notebookExists: async (id) => (await notebooks.get(id))?.workspace_id === owner.workspaceId,
      notebookPrivate: async (id) =>
        (await sql<{ private: boolean }[]>`select private from core.notebooks where id = ${id}`)[0]
          ?.private === true,
      flowStore,
      branches: branchStore,
      sendLocks,
      switches: builtinSettings,
      afterSend: (() => {
        const suggest = branchSuggester({
          gateway,
          registry,
          scopes,
          promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
          repo: threads,
          bus: events,
          switches: builtinSettings,
        });
        // SK1: a model writes the title only when the person gave the Thread titles job one.
        const name = threadNamer({
          gateway,
          registry,
          scopes,
          promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
          repo: threads,
          jobs: jobModels,
          switches: builtinSettings,
        });
        return async (thread, userMessageId) => {
          await Promise.all([suggest(thread, userMessageId), name(thread, userMessageId)]);
        };
      })(),
    }),
    branchRoutes({
      workspaceId: owner.workspaceId,
      repo: threads,
      runs: runStore,
      branches: branchStore,
      gateway,
      registry,
      scopes,
      promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
      switches: builtinSettings,
      taskState: taskService.refreshHook(),
      taskMerge: {
        seed: async (a) => {
          // M5: what held for the merged thread holds for the new one.
          await memory.mergeThreadScope(a.fromThreadId, a.toThreadId).catch(() => 0);
          return taskService.seedMerged(a);
        },
      },
      // HO1: the fit check counts the system text, the tools block and the pinned memory as a turn does.
      overhead: async ({ model, notebookId }) =>
        requestOverhead({
          promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
          model,
          specs: declaredTools(tools.list(), {
            notebookId,
            hasRepos: repos.hasAny(),
            demand: await toolDemand.config(),
          }),
          memory: model
            ? await memory
                .pack({
                  notebookId,
                  modelId: model.id,
                  contextWindow: model.context_window,
                  query: '',
                  part: 'pinned',
                })
                .then((p) => p.tokens)
                .catch(() => 0)
            : 0,
        }),
    }),
  ];
}
