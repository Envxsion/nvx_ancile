/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the routes for notebooks, trash, history,
 *           |  privacy and scopes
 *  Ref      |  LF1 Â· moved out of main.ts unchanged Â· docs/scopes.md
 *           |  Â· docs/privacy.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Mount the routes for the disk guard, project folders,
 *           |  notebooks and their notes, Recently deleted, history,
 *           |  context links, private-notebook settings, decisions,
 *           |  background-job models, the value map, what has been
 *           |  learned, and scopes.
 *  How      |  A scope that is made private clears the notebook's
 *           |  shared fact-check verdicts. A change of scope or privacy
 *           |  is told to the other windows.
 *  Note     |  The order is the order they have always been mounted in.
 * ------------------------------------------------------------------
 */

import type { Hono } from 'hono';
import type { Sql } from 'postgres';
import type { AppEnv } from '../app';
import type { ClaudeCodeAssembly } from '../claudecode';
import type { Owner } from '../db/bootstrap';
import type { DecisionRouter } from '../decisions/router';
import { decisionRoutes } from '../decisions/routes';
import type { LeanContext } from '../efficiency/lean-context';
import type { Presets } from '../efficiency/presets';
import type { Retro } from '../efficiency/retro';
import { efficiencyRoutes } from '../efficiency/routes';
import { answerRows } from '../efficiency/value-map';
import { isLocalModel } from '../engines/select';
import type { PgEventBus } from '../events/bus';
import type { VerdictCache } from '../factcheck/cache';
import type { WebChain } from '../factcheck/web-models';
import type { PgFlowStore } from '../flows/store';
import type { ModelRegistry } from '../gateway/registry';
import type { createGuard } from '../guard/wire';
import { historyRoutes } from '../history/routes';
import type { createHistory } from '../history/wire';
import { jobRoutes } from '../jobs/routes';
import type { JobModels } from '../jobs/store';
import { alwaysInclude } from '../knowledge/always-include';
import type { KnowledgeClient } from '../knowledge/client';
import type { EmbeddingService } from '../knowledge/embedding';
import type { PgTombstoneStore } from '../knowledge/integrity';
import { knowledgeStorage } from '../knowledge/versions';
import { linkRoutes } from '../links/routes';
import type { LinkService } from '../links/service';
import type { McpManager } from '../mcp/manager';
import type { ProjectFolders } from '../notebooks/folder';
import { folderRoutes } from '../notebooks/folder-routes';
import type { NotebookMergeService } from '../notebooks/merge';
import { notebookRoutes } from '../notebooks/routes';
import type { FilesNotebookRepo } from '../notes/files-repo';
import type { PrivateMcp } from '../privacy/mcp';
import type { PrivacyPolicies } from '../privacy/policy';
import { privacyRoutes } from '../privacy/routes';
import type { ProRemoval, ProTrashEvent } from '../pro/types';
import type { PgRunStore } from '../runs/store';
import type { Labels } from '../safety/labels';
import { classifier, PgSharedHistoryStore, SharedHistory } from '../scopes/history';
import { scopeRoutes } from '../scopes/routes';
import type { PgScopeStore } from '../scopes/store';
import { signalRoutes } from '../signals/routes';
import type { SignalService } from '../signals/service';
import { sourceDiskGuard } from '../system/disk';
import type { PgThreadRepo } from '../threads/repo';
import { trashRoutes } from '../trash/routes';
import type { RecentlyDeleted } from '../trash/service';
import type { StoragePolicy } from '../trash/storage';
import type * as w22 from '../wiring/w22';

export function wireNotebookRoutes(d: {
  dataDir: string;
  hostGuard: ReturnType<typeof createGuard>;
  projectFolders: ProjectFolders;
  notebooks: FilesNotebookRepo;
  owner: Owner;
  threads: PgThreadRepo;
  kn: KnowledgeClient;
  flowStore: PgFlowStore;
  tombstones: PgTombstoneStore;
  notebookMerge: NotebookMergeService;
  verdictCache: VerdictCache;
  runStore: PgRunStore;
  claudeCode: ClaudeCodeAssembly;
  proRemoved: (e: ProRemoval) => Promise<void>;
  embedding: EmbeddingService;
  sql: Sql;
  proTrashed: (e: ProTrashEvent) => Promise<void>;
  events: PgEventBus;
  alwaysDeps: Parameters<typeof alwaysInclude>[0];
  notesKit: ReturnType<typeof w22.wireNotes>;
  recentlyDeleted: RecentlyDeleted;
  storagePolicy: StoragePolicy;
  history: ReturnType<typeof createHistory>;
  contextLinks: LinkService;
  privacy: PrivacyPolicies;
  privateMcp: PrivateMcp;
  mcp: McpManager;
  notebookInWorkspace: (id: string) => Promise<boolean>;
  decisions: DecisionRouter;
  jobModels: JobModels;
  registry: ModelRegistry;
  signalLayer: SignalService;
  modelWebSearch: WebChain;
  leanContext: LeanContext;
  retro: Retro;
  presets: Presets;
  scopeStore: PgScopeStore;
  labels: Labels;
}): Hono<AppEnv>[] {
  const {
    dataDir,
    hostGuard,
    projectFolders,
    notebooks,
    owner,
    threads,
    kn,
    flowStore,
    tombstones,
    notebookMerge,
    verdictCache,
    runStore,
    claudeCode,
    proRemoved,
    embedding,
    sql,
    proTrashed,
    events,
    alwaysDeps,
    notesKit,
    recentlyDeleted,
    storagePolicy,
    history,
    contextLinks,
    privacy,
    privateMcp,
    mcp,
    notebookInWorkspace,
    decisions,
    jobModels,
    registry,
    signalLayer,
    modelWebSearch,
    leanContext,
    retro,
    presets,
    scopeStore,
    labels,
  } = d;
  return [
    // Room on the disk before a source is added (system/disk.ts).
    sourceDiskGuard({ dataDir, guard: hostGuard.guard }),
    hostGuard.routes(),
    folderRoutes({ folders: projectFolders, notebooks }),
    notebookRoutes({
      workspaceId: owner.workspaceId,
      notebooks,
      threads,
      kn,
      flowStore,
      tombstones,
      merge: notebookMerge,
      verdictCache,
      runs: runStore,
      claudeCode: claudeCode.service,
      gone: proRemoved,
      embedding,
      storage: () => knowledgeStorage(kn, sql),
      trashed: proTrashed,
      bus: events,
      alwaysState: async (id) => (await alwaysInclude(alwaysDeps, id)).state,
    }),
    notesKit.routes,
    trashRoutes({ trash: recentlyDeleted, storage: storagePolicy }),
    historyRoutes({ history: history.service, storage: history.storage }),
    linkRoutes(contextLinks),
    privacyRoutes(privacy, {
      mcp: privateMcp,
      servers: () => mcp.status().map((h) => h.server),
      specOf: (n) => mcp.specOf(n),
      notebookExists: notebookInWorkspace,
    }),
    decisionRoutes(decisions),
    // SK1: the model each background job uses, and what Automatic is picking now.
    jobRoutes({
      store: jobModels,
      registry,
      evidence: (i) => signalLayer.evidence(i),
      decisions,
      web: modelWebSearch,
    }),
    // RF1a: the value map, and a notebook's lean context (answers from the paired browser only).
    efficiencyRoutes({
      lean: leanContext,
      retro,
      presets,
      answers: () =>
        answerRows({
          sql,
          workspaceId: owner.workspaceId,
          privateOf: async (ids) => {
            const out = new Set<string>();
            for (const id of ids) if (await scopeStore.isPrivate(id).catch(() => true)) out.add(id);
            return out;
          },
        }),
      nameOf: (id) => registry.get(id)?.display_name ?? null,
      notebookExists: async (id) => (await notebooks.get(id))?.workspace_id === owner.workspaceId,
    }),
    // IL1a: what NVX Ancile has learned, the Why line, and Reset (the paired browser only).
    signalRoutes({
      signals: signalLayer,
      privateShared: () => privacy.allows('signals_shared', { private: true }),
    }),
    scopeRoutes({
      store: scopeStore,
      labels,
      // Other windows refresh, and the bus forgets what it knew about the notebook's privacy.
      onChange: (ref) => {
        if (ref.notebookId)
          void events
            .publish({
              type: 'notebook.changed',
              notebook_id: ref.notebookId,
              what: ref.privacy ? 'privacy' : 'scope',
            })
            .catch(() => undefined);
      },
      onPrivate: async (id) => {
        await verdictCache.setShared(id, false);
        await notebooks.patch(id, { share_checks: false });
      },
      history: new SharedHistory({
        store: new PgSharedHistoryStore(sql),
        classify: classifier((id) => {
          const m = registry.get(id);
          return m ? { provider: m.provider, local: isLocalModel(m) } : undefined;
        }),
      }),
    }),
  ];
}
