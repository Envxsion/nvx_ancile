/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the routes for Auto review, memory, imports and
 *           |  fact-checks
 *  Ref      |  LF1 Â· moved out of main.ts unchanged Â·
 *           |  docs/auto-mode.md Â· docs/memory.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Mount the routes for Auto's plans and reviewer check,
 *           |  memory, local models, export and import, chat imports,
 *           |  and the trust routes that run a fact-check, correct a
 *           |  claim and check a selection.
 *  How      |  The trust routes are given the same judges, web policy
 *           |  and scope reader the conductor's fact-check uses, so a
 *           |  check run from the Cockpit and one run after an answer
 *           |  agree.
 *  Note     |  The order is the order they have always been mounted in.
 * ------------------------------------------------------------------
 */

import { resolve } from 'node:path';
import type { Hono } from 'hono';
import type { AppEnv } from '../app';
import { chatImportRoutes } from '../chatimport/routes';
import type { ChatImportService } from '../chatimport/service';
import type { Owner } from '../db/bootstrap';
import type { DecisionRouter } from '../decisions/router';
import type { loadEnv } from '../env';
import { preflightJudge } from '../factcheck/allow';
import type { VerdictCache } from '../factcheck/cache';
import { correctClaim } from '../factcheck/correct';
import type { startFactcheck } from '../factcheck/handler';
import { trustRoutes } from '../factcheck/routes';
import { checkSelection } from '../factcheck/selection';
import type { JudgeSlots } from '../factcheck/steps';
import type { PgFactcheckStore } from '../factcheck/store';
import type { WebChain } from '../factcheck/web-models';
import type { Gateway } from '../gateway/gateway';
import type { ModelRegistry } from '../gateway/registry';
import type { InterpreterService } from '../interpreter/service';
import type { KnowledgeClient } from '../knowledge/client';
import type { SourceIntegrity } from '../knowledge/integrity';
import type { LoadedModels } from '../localmodels/loaded';
import { localModelRoutes } from '../localmodels/routes';
import type { LocalModels } from '../localmodels/service';
import { memoryRoutes } from '../memory/routes';
import type { MemoryService } from '../memory/service';
import type { MemoryTransfer } from '../memory/transfer';
import type { FilesNotebookRepo } from '../notes/files-repo';
import type { AutoReview } from '../permissions/auto';
import { ReviewerCheck } from '../permissions/auto/check';
import type { PgPlanStore } from '../permissions/auto/plans';
import { autoRoutes } from '../permissions/auto/routes';
import { coreReviewers } from '../permissions/auto/wire';
import type { Gate } from '../permissions/gateTypes';
import type { PgPermissionStore } from '../permissions/store';
import { portabilityRoutes } from '../portability/routes';
import type { PortabilityService } from '../portability/service';
import type { PrivacyPolicies } from '../privacy/policy';
import type { RunEventLog } from '../runs/events';
import type { PgRunStore } from '../runs/store';
import type { RunWorker } from '../runs/worker';
import type { ScopeResolver } from '../scopes';
import type { SignalService } from '../signals/service';
import type { PgThreadRepo } from '../threads/repo';
import type { ToolRegistry } from '../tools/registry';
import * as w22 from '../wiring/w22';

export function wireTrustRoutes(d: {
  autoPlans: PgPlanStore;
  runEvents: RunEventLog;
  gateAuto: { review: AutoReview; enabled: () => boolean };
  decisions: DecisionRouter;
  gateway: Gateway;
  registry: ModelRegistry;
  memory: MemoryService;
  threads: PgThreadRepo;
  memoryTransfer: MemoryTransfer;
  localModels: LocalModels;
  loadedModels: LoadedModels;
  portability: PortabilityService;
  notebooks: FilesNotebookRepo;
  owner: Owner;
  chatImports: ChatImportService;
  runStore: PgRunStore;
  factchecks: PgFactcheckStore;
  worker: RunWorker;
  permissions: PgPermissionStore;
  familyOf: (id: string | null) => string | null;
  tools: ToolRegistry;
  scopes: ScopeResolver;
  signalLayer: SignalService;
  freeRoute: Awaited<ReturnType<typeof w22.watchWithFreeCatalogue>>['freeRoute'];
  notesKit: ReturnType<typeof w22.wireNotes>;
  integrity: SourceIntegrity;
  webFor: NonNullable<Parameters<typeof startFactcheck>[0]['webFor']>;
  factcheckWeb: WebChain;
  notebookFlags: (id: string | null) => Promise<{ critical: boolean; sharing: boolean }>;
  verdictCache: VerdictCache;
  env: ReturnType<typeof loadEnv>;
  kn: KnowledgeClient;
  factcheckJudges: JudgeSlots;
  presetNow: () => string;
  privacy: PrivacyPolicies;
  gate: Gate;
  interpreter: InterpreterService;
}): Hono<AppEnv>[] {
  const {
    autoPlans,
    runEvents,
    gateAuto,
    decisions,
    gateway,
    registry,
    memory,
    threads,
    memoryTransfer,
    localModels,
    loadedModels,
    portability,
    notebooks,
    owner,
    chatImports,
    runStore,
    factchecks,
    worker,
    permissions,
    familyOf,
    tools,
    scopes,
    signalLayer,
    freeRoute,
    notesKit,
    integrity,
    webFor,
    factcheckWeb,
    notebookFlags,
    verdictCache,
    env,
    kn,
    factcheckJudges,
    presetNow,
    privacy,
    gate,
    interpreter,
  } = d;
  return [
    autoRoutes({
      plans: autoPlans,
      events: runEvents,
      reviewer: () => gateAuto.review.reviewerStatus(),
      check: new ReviewerCheck({
        reviewers: () => coreReviewers({ decisions, gateway: gateway.as('permission'), registry }),
      }),
    }),
    memoryRoutes({ service: memory, threads, registry, transfer: memoryTransfer }),
    localModelRoutes({ models: localModels, loaded: loadedModels }),
    portabilityRoutes({
      portability,
      notebookExists: async (id) => {
        const n = await notebooks.get(id);
        return !!n && n.workspace_id === owner.workspaceId && !n.archived_at;
      },
    }),
    chatImportRoutes({
      imports: chatImports,
      notebookExists: async (id) => {
        const n = await notebooks.get(id);
        return !!n && n.workspace_id === owner.workspaceId && !n.archived_at;
      },
    }),
    trustRoutes({
      workspaceId: owner.workspaceId,
      repo: threads,
      runs: runStore,
      store: factchecks,
      worker,
      permissions,
      familyOf,
      modelName: (id) => (id ? (registry.get(id)?.display_name ?? null) : null),
      actionOf: (tool) => tools.get(tool)?.action,
      scopeOf: (ref) => scopes.effective(ref),
      memoryEntry: (path, key, answeredAt) => memory.entryUsed(path, key, answeredAt),
      // IL1a: the Why line from the model's record (wiring/m11.ts; moved out of here unchanged).
      evidence: w22.whyEvidence(signalLayer, threads),
      free: freeRoute.answers.of, // FR1b: "a free offer" and its terms, as read when it answered
      integrity: notesKit.integrity(integrity),
      webFor,
      webStatus: () => factcheckWeb.describe(),
      notebookFlags,
      registry,
      cache: verdictCache,
      notebooks,
      preflight: (a) => preflightJudge({ registry, scopeOf: (ref) => scopes.effective(ref) }, a),
      correct: {
        run: (input, signal) =>
          correctClaim(
            {
              gateway,
              registry,
              repo: threads,
              familyOf,
              scopeOf: (ref) => scopes.effective(ref),
              integrity,
              latest: (id) => factchecks.latestFor(id),
            },
            { ...input, workspaceId: owner.workspaceId },
            signal,
          ),
      },
      selection: {
        run: (input, signal) =>
          checkSelection(
            {
              gateway,
              registry,
              promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
              kn,
              judges: factcheckJudges,
              repo: threads,
              familyOf,
              scopeOf: (ref) => scopes.effective(ref),
              notebookWeb: async (id) => (await notebooks.get(id))?.check_on_web ?? true,
              strictWeb: () => presetNow() === 'careful',
              privateWeb: (id, threadId) =>
                privacy.allows('factcheck_web', { notebookId: id, threadId: threadId ?? null }),
              web: factcheckWeb,
              gate,
              userId: owner.userId,
              codeTier: tools.get('python_run')?.tier,
              runPython: (a, sig) =>
                interpreter.run({ threadId: a.threadId, callId: null, code: a.code, files: [] }, sig),
            },
            input,
            signal,
          ).then((r) => ({ check: r.check, cached: r.cached })),
      },
    }),
  ];
}
