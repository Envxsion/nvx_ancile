/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: export and import, the trash, and the flows
 *           |  service
 *  Ref      |  EX1 Â· docs/notebooks.md (Restoring) Â· DESIGN.md Â§16
 *           |  Â· moved out of main.ts unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the store the fact-checks and flows are kept in,
 *           |  the service that exports everything to open formats and
 *           |  reads it back, Recently deleted with its storage limits,
 *           |  and the Flows service that decides how a message is
 *           |  answered.
 *  How      |  Recently deleted removes what is past its 30 days once a
 *           |  day, never during a run, then applies the storage
 *           |  limits. A thread that is purged takes its flow links and
 *           |  its images with it.
 *  Note     |  Pro is told when something is removed or restored,
 *           |  through hooks that are read when they fire.
 * ------------------------------------------------------------------
 */

import { join, resolve } from 'node:path';
import type { Sql } from 'postgres';
import type { AutomationRunner } from '../automations/runner';
import type { ClaudeCodeAssembly } from '../claudecode';
import type { ControllerClient } from '../compute/controller';
import { knowledgeRetriever } from '../conductor/retrieval';
import { listBackups } from '../db/backup';
import type { Owner } from '../db/bootstrap';
import { decideRoute } from '../decisions/ask';
import type { DecisionRouter } from '../decisions/router';
import type { loadEnv } from '../env';
import type { PgEventBus } from '../events/bus';
import { PgFactcheckStore } from '../factcheck/store';
import { memoryText } from '../flows/routes';
import { PgFlowStore } from '../flows/store';
import { FlowsService } from '../flows/turn';
import type { Gateway } from '../gateway/gateway';
import type { ModelRegistry } from '../gateway/registry';
import { HistoryMarks } from '../history/service';
import type { ImageStore } from '../images/store';
import type { KnowledgeClient } from '../knowledge/client';
import type { PgTombstoneStore } from '../knowledge/integrity';
import { notebookLookup } from '../memory/notebookLookup';
import type { GitMemoryProvider } from '../memory/repo';
import type { MemoryService } from '../memory/service';
import type { MemoryTransfer } from '../memory/transfer';
import type { FilesNotebookRepo } from '../notes/files-repo';
import { flowsPort, gitMemory, knowledgeSources, pgAutomations, pgSettings } from '../portability/adapters';
import { PortabilityService } from '../portability/service';
import type { ProHooks, ProRemoval, ProTrashEvent } from '../pro/types';
import type { PgRunStore } from '../runs/store';
import type { PgScopeStore } from '../scopes/store';
import type { PgSettings } from '../settings';
import type { PgBranchStore } from '../threads/branches';
import type { PgThreadRepo } from '../threads/repo';
import { RecentlyDeleted } from '../trash/service';
import { PgStorageProbe, StoragePolicy } from '../trash/storage';
import { spendUsd } from '../usage/report';

export function wireTrashAndFlows(d: {
  sql: Sql;
  owner: Owner;
  notebooks: FilesNotebookRepo;
  scopeStore: PgScopeStore;
  threads: PgThreadRepo;
  branchStore: PgBranchStore;
  imageStore: ImageStore;
  kn: KnowledgeClient;
  dataDir: string;
  memoryProvider: GitMemoryProvider;
  memoryTransfer: MemoryTransfer;
  runStore: PgRunStore;
  settings: PgSettings;
  proHooks: () => ProHooks | undefined;
  tombstones: PgTombstoneStore;
  claudeCode: ClaudeCodeAssembly;
  automations: () => AutomationRunner;
  events: PgEventBus;
  proRemoved: (e: ProRemoval) => Promise<void>;
  registry: ModelRegistry;
  gateway: Gateway;
  env: ReturnType<typeof loadEnv>;
  retrievalLimits: { k: number; perSource: number };
  memory: MemoryService;
  decisions: DecisionRouter;
  compute: ControllerClient;
}) {
  const {
    sql,
    owner,
    notebooks,
    scopeStore,
    threads,
    branchStore,
    imageStore,
    kn,
    dataDir,
    memoryProvider,
    memoryTransfer,
    runStore,
    settings,
    proHooks,
    tombstones,
    claudeCode,
    automations,
    events,
    proRemoved,
    registry,
    gateway,
    env,
    retrievalLimits,
    memory,
    decisions,
    compute,
  } = d;
  const factchecks = new PgFactcheckStore(sql);
  // ---- Flows (Phase 5b): graphs that decide how a message is answered ----
  const flowStore = new PgFlowStore(sql, owner.workspaceId);
  // EX1: export everything (or one notebook) to open formats, and read it back in.
  const portabilityNotebooks = notebookLookup({
    workspaceId: owner.workspaceId,
    notebooks,
    scopes: scopeStore,
  });
  const notebookIdsHere = async () => (await notebooks.list(owner.workspaceId)).map((n) => n.id);
  const portability = new PortabilityService({
    workspaceId: owner.workspaceId,
    notebooks,
    threads,
    branches: branchStore,
    images: imageStore,
    sources: knowledgeSources({ kn, workspaceId: owner.workspaceId, notebookIds: notebookIdsHere, dataDir }),
    memory: gitMemory({
      provider: memoryProvider,
      transfer: memoryTransfer,
      notebooks: async () =>
        (await portabilityNotebooks()).map((n) => ({ id: n.id, slug: n.slug, private: n.private })),
      // QF15f: a thread or task note is exported with its notebook, so a private one stays out.
      // QF15h: a thread in the Trash is found too; one that cannot be found at all counts as private.
      scope: {
        runThread: async (id) => (await runStore.get(id))?.threadId ?? null,
        stateOf: async (id) => (await threads.statesOf(owner.workspaceId, [id]))[0] ?? null,
      },
    }),
    settings: pgSettings(sql, settings),
    flows: flowsPort({ flows: flowStore, notebookIds: notebookIdsHere }),
    automations: pgAutomations(sql),
    isPrivate: (id) => scopeStore.isPrivate(id),
    // A private notebook comes back private: this only ever tightens.
    makePrivate: async (id) => void (await sql`update core.notebooks set private = true where id = ${id}`),
    exportsDir: join(dataDir, 'exports'),
  });
  // Recently deleted (docs/notebooks.md, Restoring): notebooks, notes, sources and threads wait 30 days.
  // One daily pass removes what is past its time (never during a run), then applies the storage limits.
  const proTrashed = async (e: ProTrashEvent) => {
    await proHooks()?.trashed?.(e);
  };
  const storageProbe = new PgStorageProbe(sql, async () =>
    (await listBackups(dataDir)).reduce((n, b) => n + b.bytes, 0),
  );
  const historyMarks = new HistoryMarks(settings);
  const recentlyDeleted = new RecentlyDeleted({
    workspaceId: owner.workspaceId,
    notebooks,
    threads,
    kn,
    tombstones,
    scopes: scopeStore,
    settings,
    runs: runStore,
    flowStore,
    claudeCode: claudeCode.service,
    automations: { resumeFor: async (t) => (await automations().resumeFor(t)) ?? 0 },
    bus: events,
    pro: {
      removed: proRemoved,
      restored: async (e) => {
        await proHooks()?.restored?.(e);
      },
      retentionDays: async (e) => (await proHooks()?.trashRetentionDays?.(e)) ?? null,
    },
    afterThreadPurge: async (id) => {
      await flowStore.orphan('thread', id);
      await imageStore.deleteThread(id);
    },
    sizes: storageProbe,
    isKept: async (kind, id) => (await historyMarks.keeps()).has(`deleted|all|${kind}:${id}`),
  });
  const storagePolicy = new StoragePolicy({
    workspaceId: owner.workspaceId,
    settings,
    kn,
    trash: recentlyDeleted,
    probe: storageProbe,
    retentionDays: 30,
  });
  const flows = new FlowsService({
    store: flowStore,
    repo: threads,
    registry,
    gateway,
    promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
    retriever: knowledgeRetriever(kn, retrievalLimits),
    kn,
    memory: memoryText((q) => memory.pack(q)),
    decideRoute: (q) =>
      decideRoute(
        decisions,
        { text: q.text, routes: q.routes, instructions: q.instructions, multi: q.multi, context: q.context },
        { notebookId: q.notebookId, threadId: q.threadId ?? null },
      ),
    monthSpendUsd: async () => {
      const now = new Date();
      // Billed model usage (not Claude Code: your Claude plan covers it), plus what GPU
      // nodes have cost this month (when the Controller answers).
      const models = await spendUsd(sql, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
      const gpu = await compute
        .get<{ total_to_date: number }>('/costs')
        .then((c) => Number(c.total_to_date) || 0)
        .catch(() => 0);
      return models + gpu;
    },
    // A rule's "node is awake": the Controller's own view of the node.
    nodeAwake: async (nodeId) =>
      compute
        .get<{ items: { id: string; observed_state: string }[] }>('/nodes')
        .then((r) => r.items.some((n) => n.id === nodeId && n.observed_state === 'running'))
        .catch(() => false),
  });
  // ---- end Flows ----
  return {
    factchecks,
    flowStore,
    portability,
    proTrashed,
    historyMarks,
    recentlyDeleted,
    storagePolicy,
    flows,
  };
}
