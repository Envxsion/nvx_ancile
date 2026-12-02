/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the run worker and the handlers it runs
 *  Ref      |  RL1a · HO2a-c · SB16 · LB2 · moved out of main.ts
 *           |  unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the worker that runs a chat turn, a flow test, a
 *           |  Claude Code turn, an engine turn, a fact-check and a lab
 *           |  run, and settles an approval that was left waiting.
 *  How      |  Each handler is given what a turn needs: the thread
 *           |  store, the registry and gateway, the tools and the gate,
 *           |  memory, the sources, the task state and the efficiency
 *           |  hooks. The resume check is a getter because it is built
 *           |  after the worker.
 *  Note     |  A cut-off run is put back by the worker only after the
 *           |  resume check says it may be.
 * ------------------------------------------------------------------
 */

import { resolve } from 'node:path';
import type { Sql } from 'postgres';
import type { AcpLive } from '../acp/live';
import type { BuiltinSettings } from '../automations/settings';
import { withFactFailed } from '../automations/wiring';
import type { ClaudeCodeLive } from '../claudecode/live';
import { type EndContextSwitch, endContextOn, PgEpochStore } from '../conductor/epoch';
import { chatTurnHandler } from '../conductor/pipeline';
import { knowledgeRetriever } from '../conductor/retrieval';
import type { SteerBus } from '../conductor/steer';
import type { AncileConfig } from '../config/load';
import { newTraceId } from '../context';
import type { Owner } from '../db/bootstrap';
import type { FactLedger } from '../efficiency/fact-ledger';
import type { LeanContext } from '../efficiency/lean-context';
import type { StuckCheck } from '../efficiency/stuck-check';
import { gatewayContextHook } from '../engines/gateway';
import type { PgEngineStore } from '../engines/store';
import type { loadEnv } from '../env';
import type { PgEventBus } from '../events/bus';
import type { VerdictCache } from '../factcheck/cache';
import { factcheckHandler, startFactcheck } from '../factcheck/handler';
import type { JudgeSlots } from '../factcheck/steps';
import type { PgFactcheckStore } from '../factcheck/store';
import type { WebChain } from '../factcheck/web-models';
import { flowTryHandler } from '../flows/try';
import type { FlowsService } from '../flows/turn';
import type { Gateway } from '../gateway/gateway';
import type { ModelRegistry } from '../gateway/registry';
import { alwaysInclude } from '../knowledge/always-include';
import type { KnowledgeClient } from '../knowledge/client';
import { anyReadableSource, type SourceAccess } from '../knowledge/source-tools';
import type { HttpEngine } from '../lab/engine-client';
import { LAB_PRINCIPAL, type LabMirror } from '../lab/event-mirror';
import { readLabFormat } from '../lab/format-setting';
import { labHandler } from '../lab/handler';
import type { LabPrivacy } from '../lab/private-calls';
import type { hasFeature } from '../license/verify';
import type { LinkService } from '../links/service';
import type { MemoryService } from '../memory/service';
import type { ModelDefaultsStore } from '../models/defaults';
import { sourcesOf as notebookSourceList } from '../notebooks/delete';
import type { ProjectFolders } from '../notebooks/folder';
import type { FilesNotebookRepo } from '../notes/files-repo';
import { log } from '../obs/logger';
import type { Gate } from '../permissions/gateTypes';
import { reconcileApprovals, withdrawApprovals } from '../permissions/reconcile';
import type { PgPermissionStore } from '../permissions/store';
import type { SettingsService } from '../preferences/service';
import type { ProHooks } from '../pro/types';
import type { RepoService } from '../repos/service';
import type { RunEventLog } from '../runs/events';
import type { PgRunLedger } from '../runs/ledger';
import type { PgRunStore } from '../runs/store';
import { RunWorker } from '../runs/worker';
import type { FoldBackoff } from '../saver/backoff';
import { isSaverMode, type SaverMode } from '../saver/fold';
import { allowedSources, type ScopeResolver } from '../scopes';
import { outcomesOf } from '../search/factcheck';
import type { SearchLayer } from '../search/layer';
import { type PgSettings, SETTING } from '../settings';
import type { SignalService } from '../signals/service';
import { checked as signalChecked } from '../signals/writers';
import type { HeldRuns } from '../surfaces/ask';
import type { EnvCapture } from '../taskstate/env';
import type { LabFileMirror } from '../taskstate/files';
import type { HandoverService } from '../taskstate/handover';
import type { TaskRecorder } from '../taskstate/recorder';
import type { TaskStateService } from '../taskstate/service';
import type { TurnWork } from '../taskstate/work';
import type { PgBranchStore } from '../threads/branches';
import type { PgThreadRepo } from '../threads/repo';
import type { Workspace } from '../tools/builtin/fs';
import type { ToolDemand } from '../tools/demand';
import { DEFAULT_OFFLOAD_CHARS, type PgToolArtifacts } from '../tools/offload';
import type { ToolRegistry, ToolScope } from '../tools/registry';
import type { wireUndo } from '../undo/wire';
import { projectFolderFor, taskWorkHooks } from '../wiring/qf15';
import * as w22 from '../wiring/w22';

export function wireRunWorker(d: {
  requeueCheck: () => ((run: { id: string; threadId: string | null }) => Promise<number>) | null;
  env: ReturnType<typeof loadEnv>;
  runStore: PgRunStore;
  runEvents: RunEventLog;
  events: PgEventBus;
  runLedger: PgRunLedger;
  permissions: PgPermissionStore;
  heldRuns: HeldRuns;
  owner: Owner;
  relayAnswer: (
    a: Parameters<ClaudeCodeLive['resolved']>[0],
    status: 'approved' | 'denied' | 'expired',
    reason: string | null,
    updatedArgs?: unknown,
  ) => Promise<boolean>;
  envCapture: EnvCapture;
  taskRecorder: TaskRecorder;
  threads: PgThreadRepo;
  registry: ModelRegistry;
  gateway: Gateway;
  tools: ToolRegistry;
  toolResults: PgToolArtifacts;
  saverBackoff: FoldBackoff;
  preferences: () => SettingsService;
  gate: Gate;
  inAutoTierOf: (refs: { threadId: string | null; notebookId: string | null }) => Promise<boolean>;
  notesKit: ReturnType<typeof w22.wireNotes>;
  kn: KnowledgeClient;
  retrievalLimits: { k: number; perSource: number };
  m11: ReturnType<typeof w22.wireM11>;
  scopes: ScopeResolver;
  notebooks: FilesNotebookRepo;
  repos: RepoService;
  branchStore: PgBranchStore;
  flows: FlowsService;
  memory: MemoryService;
  engineStore: PgEngineStore;
  contextLinks: LinkService;
  sourceAccessFor: (scope: ToolScope | undefined) => Promise<SourceAccess>;
  projectFolders: () => ProjectFolders;
  alwaysDeps: Parameters<typeof alwaysInclude>[0];
  proHooks: () => ProHooks | undefined;
  hasProFeature: () => (f: Parameters<typeof hasFeature>[1]) => boolean;
  modelDefaults: ModelDefaultsStore;
  builtinSettings: BuiltinSettings;
  steerBus: SteerBus;
  sql: Sql;
  toolDemand: ToolDemand;
  stuckCheck: StuckCheck;
  leanContext: LeanContext;
  factLedger: FactLedger | undefined;
  taskService: TaskStateService;
  turnWork: TurnWork;
  handoverSvc: HandoverService;
  settings: PgSettings;
  factchecks: PgFactcheckStore;
  familyOf: (id: string | null) => string | null;
  webFor: NonNullable<Parameters<typeof startFactcheck>[0]['webFor']>;
  notebookFlags: (id: string | null) => Promise<{ critical: boolean; sharing: boolean }>;
  claudeLive: ClaudeCodeLive;
  acpLive: AcpLive;
  factcheckJudges: JudgeSlots;
  verdictCache: VerdictCache;
  config: AncileConfig;
  factcheckWeb: WebChain;
  searchLayer: SearchLayer;
  signalLayer: SignalService;
  engine: HttpEngine | null;
  mirror: LabMirror | null;
  workspace: Workspace;
  undo: ReturnType<typeof wireUndo>;
  labFiles: LabFileMirror;
  labPrivacy: LabPrivacy | undefined;
  codeIntel: () => Awaited<ReturnType<typeof w22.wireCodeIntel>>;
}) {
  const {
    requeueCheck,
    env,
    runStore,
    runEvents,
    events,
    runLedger,
    permissions,
    heldRuns,
    owner,
    relayAnswer,
    envCapture,
    taskRecorder,
    threads,
    registry,
    gateway,
    tools,
    toolResults,
    saverBackoff,
    preferences,
    gate,
    inAutoTierOf,
    notesKit,
    kn,
    retrievalLimits,
    m11,
    scopes,
    notebooks,
    repos,
    branchStore,
    flows,
    memory,
    engineStore,
    contextLinks,
    sourceAccessFor,
    projectFolders,
    alwaysDeps,
    proHooks,
    hasProFeature,
    modelDefaults,
    builtinSettings,
    steerBus,
    sql,
    toolDemand,
    stuckCheck,
    leanContext,
    factLedger,
    taskService,
    turnWork,
    handoverSvc,
    settings,
    factchecks,
    familyOf,
    webFor,
    notebookFlags,
    claudeLive,
    acpLive,
    factcheckJudges,
    verdictCache,
    config,
    factcheckWeb,
    searchLayer,
    signalLayer,
    engine,
    mirror,
    workspace,
    undo,
    labFiles,
    labPrivacy,
    codeIntel,
  } = d;
  const worker: RunWorker = new RunWorker({
    beforeRequeue: async (run) => {
      const check = requeueCheck();
      if (!check) throw new Error('the resume check is not ready yet');
      return check(run);
    },
    concurrency: env.ANCILE_RUN_CONCURRENCY,
    store: runStore,
    events: runEvents,
    bus: events,
    // The agent board and the run record read the run's own log; this only says that it moved.
    onState: (run, seq) => events.publishMessage('run.state.changed', { run, seq }),
    // RL1a: rows left open for a run that ended or vanished are settled on the sweeper's beat.
    reconcileLedger: (o) => runLedger.reconcile(o),
    reconcile: () =>
      reconcileApprovals({
        permissions,
        runs: runStore,
        events: runEvents,
        bus: events,
        worker: w22.unlessHeld(worker, heldRuns),
        userId: owner.userId,
        traceId: newTraceId,
        onResolved: (a, status, reason) => relayAnswer(a, status, reason),
      }),
    onSettled: async (run) => {
      await withdrawApprovals({ permissions, bus: events }, run.id);
      // HO2c: the models the run used are known now.
      await envCapture.capture(run.id, { again: true });
      // HO2a: bring the run's task state up to date with who answered which approval (a cancelled one becomes an open item).
      const records = await permissions.approvalRecords({ runId: run.id, limit: 200 }).catch(() => []);
      await taskRecorder.syncApprovals(
        run.id,
        records.map((r) => ({
          approvalId: r.approval_id,
          decision: r.decision,
          what: `${r.tool} ${r.resource}`,
        })),
      );
    },
    steps: {
      starting: async (runId, seq, key, kind) => {
        await envCapture.capture(runId);
        return taskRecorder.mirrorStepStarting(runId, seq, key, kind);
      },
      settled: (runId, seq, key, outcome) => taskRecorder.mirrorStepSettled(runId, seq, key, outcome),
    },
    handlers: {
      chat_turn: chatTurnHandler({
        repo: threads,
        registry,
        gateway,
        tools,
        toolResults,
        saverBackoff,
        // TX1: Settings â†’ Models â†’ Saver; the thread's own choice wins, then its notebook's, then the workspace's.
        saverMode: async ({ threadId, notebookId }): Promise<SaverMode> => {
          const read = async (scope: string): Promise<SaverMode | undefined> => {
            const v = await preferences()
              .get(scope)
              .then(
                (d) => d.values['advanced.saver'],
                () => undefined,
              );
            return isSaverMode(v) ? v : undefined;
          };
          return (
            (await read(`thread:${threadId}`)) ??
            (notebookId ? await read(`notebook:${notebookId}`) : undefined) ??
            (await read('everywhere')) ??
            'off'
          );
        },
        // Settings â†’ Models â†’ Largest tool result sent whole (thousands of characters; 0 sends everything whole).
        toolResultLimit: async () => {
          const kb = (await preferences().get('everywhere')).values['advanced.toolResultKb'];
          return typeof kb === 'number' && kb >= 0 ? kb * 1000 : DEFAULT_OFFLOAD_CHARS;
        },
        gate,
        permissions,
        bus: events,
        userId: owner.userId,
        promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
        approvalTtlMs: env.ANCILE_APPROVAL_TTL_S * 1000,
        automationApprovalTtlMs: env.ANCILE_APPROVAL_TTL_AUTOMATION_S * 1000,
        // AZ1: in the Auto tier a flow's Human node is answered with the safe choice, not waited for.
        inAutoTier: inAutoTierOf,
        retriever: notesKit.retriever(knowledgeRetriever(kn, retrievalLimits)),
        retrievalLimits,
        context: m11.compiler,
        scopes,
        // Only a notebook in this workspace lends its title (an @-mentioned id is user input).
        notebookTitle: async (id) => {
          const nb = await notebooks.get(id);
          return nb && nb.workspace_id === owner.workspaceId ? nb.title : null;
        },
        hasRepos: () => repos.hasAny(),
        notebookSourceCount: async (id) => {
          const s = await kn.get<{ sources: number }>(`/notebooks/${encodeURIComponent(id)}/stats`);
          return typeof s.sources === 'number' ? s.sources : null;
        },
        branches: branchStore,
        flows,
        memory,
        engineContext: gatewayContextHook({ threads, store: engineStore }),
        links: contextLinks,
        sourcesMode: async (id) => (await notebooks.get(id))?.sources_mode ?? null,
        hasSources: async ({ notebookId, threadId }) =>
          anyReadableSource(await sourceAccessFor({ notebookId, threadId }), (id) =>
            notebookSourceList(kn, id),
          ),
        // QF15b: file tools and the terminal work in the notebook's project folder when it has a usable one.
        projectFolder: w22.worktrees.agentFinder(projectFolderFor(() => projectFolders())), // RP2a
        // S2: the notebook's marked sources, within what the thread's scope lets it read.
        alwaysInclude: async ({ notebookId, threadId }) => {
          const scope = await scopes.effective({ notebookId, threadId }).catch(() => undefined);
          const allow = scope ? allowedSources(scope, undefined) : undefined;
          if (scope?.scope.sources && !allow?.length) return '';
          return (await alwaysInclude({ ...alwaysDeps, ...(allow && { allow }) }, notebookId)).text;
        },
        // EN1 (Pro): a notebook's effort default, or auto effort. Read at each turn, so a lapse stops it.
        localModelFor: (q) => {
          const hooks = proHooks();
          return hooks?.localModelFor && hasProFeature()('flow_lab')
            ? hooks.localModelFor(q)
            : Promise.resolve(null);
        },
        effortFor: (q) => {
          const hooks = proHooks();
          return hooks?.effortFor && hasProFeature()('flow_lab') ? hooks.effortFor(q) : Promise.resolve(null);
        },
        modelDefaults: () => modelDefaults.get(),
        switches: builtinSettings,
        steer: steerBus,
        epochs: new PgEpochStore(sql),
        toolDemand,
        // RF1a: the stuck check on every settled tool result; lean context when a thread starts and ends a turn.
        efficiency: {
          stuck: stuckCheck,
          lean: leanContext,
          // RF1b: planned compaction (its own switch) and project facts from the commands a turn ran.
          historyRecall: async () =>
            (await preferences().get('everywhere')).values['advanced.historyRecall'] !== false,
          plannedCompaction: async () =>
            (await preferences().get('everywhere')).values['advanced.plannedCompaction'] !== false,
          ...(factLedger && { facts: { command: (q) => (factLedger as FactLedger).command(q) } }),
        },
        // HO2b: the thread's task state in the end-of-request block, and the refresh a compaction makes.
        taskState: async (q) =>
          (
            await taskService.renderFor(q.threadId, q.headId, {
              runId: q.runId,
              local: q.local,
              cloudOk: q.cloudOk,
            })
          )?.text ?? null,
        // The plan, decisions, next step and files fill in as the work happens, with no model call.
        taskWork: taskWorkHooks(turnWork),
        compactionState: taskService.refreshHook(),
        handoverHold: (q) => handoverSvc.holdsTools(q.threadId, q.headId, q.runId),
        sourcesUsed: async (runId, sources) => {
          for (const s of sources) await taskRecorder.mirrorSource(runId, s.id, s.version);
        },
        endContext: async (family) =>
          endContextOn(
            await settings.get<EndContextSwitch>(SETTING.endContext).catch(() => undefined),
            family,
          ),
        // Grounded mode (DESIGN.md Â§10.7): every answer in the notebook is fact-checked.
        afterAnswer: async (a) => {
          // Pro (Flow lab): a shadow flow answers the same question off the record. Never awaited.
          const hooks = proHooks();
          if (hooks?.afterAnswer)
            void hooks
              .afterAnswer(a)
              .catch((err: unknown) => log.warn({ err }, 'a Pro after-answer step failed'));
          if (!a.notebookId || !(await notebooks.get(a.notebookId))?.grounded) return;
          await startFactcheck(
            { repo: threads, runs: runStore, store: factchecks, worker, familyOf, webFor, notebookFlags },
            a.messageId,
            { workspaceId: a.workspaceId, notebookId: a.notebookId },
          );
        },
      }),
      flow_try: flowTryHandler(flows),
      claude_code: claudeLive.handler(),
      engine: acpLive.handler(),
      factcheck: factcheckHandler({
        gateway,
        registry,
        promptsDir: resolve(env.ANCILE_PROMPTS_DIR),
        kn,
        // Each Claude Code judge is a session on your Claude plan: Settings â†’ Claude Code caps them.
        judges: factcheckJudges,
        repo: threads,
        store: factchecks,
        cache: verdictCache,
        config: config.factcheck ?? undefined,
        scopeOf: (ref) => scopes.effective(ref),
        web: factcheckWeb,
        gate,
        userId: owner.userId,
        // WB2a: which web sources held up teaches the search layer's reliability counts.
        webOutcomes: (claims) => {
          for (const o of outcomesOf(
            claims.map((c) => ({ claim: c.text, verdict: c.verdict, evidence: c.evidence })),
          ))
            void searchLayer.outcome(o).catch(() => undefined);
        },
        // IL1a: the answer's writer passed or failed the check (one signal per check).
        onChecked: withFactFailed(signalChecked(signalLayer)),
      }),
      ...(engine &&
        mirror && {
          agent: labHandler({
            engine,
            mirror,
            repo: threads,
            workspaceDir: workspace.dir,
            workspaceRoot: workspace.root,
            undo: undo.lab,
            files: labFiles,
            ...(labPrivacy && { privacy: labPrivacy }),
            deadlineMs: env.ANCILE_LAB_TIMEOUT_S * 1000,
            // LB2: only a repository the owner registered and linked is theirs to take instructions from.
            projectRoot: async (threadId) => {
              const t = await threads.getThread(threadId);
              const linked = await repos.linkedFor({ threadId, notebookId: t?.notebook_id ?? null });
              return linked ? { root: await repos.root(linked.id), name: linked.name } : null;
            },
            formatOnEdit: () => readLabFormat(settings),
            codeErrors: (dir, files) => codeIntel().labErrors(dir, files),
            // LB3: the formatter is a command like any other, so the gate decides it, on the real command.
            allowFormat: async (line, who) =>
              (
                await gate.check({
                  userId: owner.userId,
                  principal: LAB_PRINCIPAL,
                  action: 'shell.exec',
                  resource: `shell:${line}`,
                  toolTier: 'gated',
                  destructive: false,
                  scope: { threadId: who.threadId, notebookId: null, workspaceId: who.workspaceId },
                  runId: who.runId,
                  traceId: who.traceId,
                })
              ).outcome === 'allow',
          }),
        }),
    },
  });
  return { worker };
}
