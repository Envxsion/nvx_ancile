/**
 * An in-memory Core for tests: real conductor, worker, gate, permission
 * routes and thread routes, with memory stores, the fake provider and a
 * temporary workspace directory. Nothing touches a network or Postgres.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type AnswerEffort, CLIENT_ID_HEADER, type ModelConfig, type RunEvent } from '@nvx/contracts';
import { CircuitBreaker } from '@nvx/resilience';
import { ulid } from 'ulid';
import { createApp } from '../../src/app';
import { automationRoutes } from '../../src/automations/routes';
import {
  AutomationRunner,
  type JobSpec,
  MemoryAutomationStore,
  type RunnerExtras,
} from '../../src/automations/runner';
import { userJobs } from '../../src/automations/userJobs';
import { MemoryEpochStore } from '../../src/conductor/epoch';
import { declaredTools, requestOverhead } from '../../src/conductor/overhead';
import { chatTurnHandler } from '../../src/conductor/pipeline';
import type { ContextCompilerDeps } from '../../src/context-compiler/service';
import { credentialRoutes } from '../../src/credentials/routes';
import { MemoryEventBus } from '../../src/events/bus';
import { preflightJudge } from '../../src/factcheck/allow';
import { type FactcheckDeps, factcheckHandler, startFactcheck } from '../../src/factcheck/handler';
import { trustRoutes } from '../../src/factcheck/routes';
import { checkSelection, type SelectionDeps } from '../../src/factcheck/selection';
import { MemoryFactcheckStore } from '../../src/factcheck/store';
import { flowRoutes } from '../../src/flows/routes';
import { MemoryFlowStore } from '../../src/flows/store';
import { flowTryHandler } from '../../src/flows/try';
import { FlowsService } from '../../src/flows/turn';
import { FakeProvider } from '../../src/gateway/fake';
import { Gateway } from '../../src/gateway/gateway';
import { ModelRegistry } from '../../src/gateway/registry';
import { MemoryNonceStore } from '../../src/http/nonce';
import type { KnowledgeClient } from '../../src/knowledge/client';
import { FREE } from '../../src/license/verify';
import { logIngestRoutes, logRoutes } from '../../src/logs/routes';
import { mcpClientRoutes } from '../../src/mcp/clients';
import { MemoryMcpClientStore, mcpEndpoint } from '../../src/mcp/server';
import { MemoryIndex } from '../../src/memory/index';
import { utilityFrom } from '../../src/memory/llm';
import { MemoryProposalStore } from '../../src/memory/proposals';
import { GitMemoryProvider } from '../../src/memory/repo';
import { memoryRoutes } from '../../src/memory/routes';
import { DEFAULT_MEMORY_CONFIG, MemoryService } from '../../src/memory/service';
import { MemoryTransfer } from '../../src/memory/transfer';
import { ModelDefaultsStore, modelDefaultsRoutes } from '../../src/models/defaults';
import { traceRoutes } from '../../src/obs/routes';
import { MemoryObsStore, ObsPipeline } from '../../src/obs/store';
import { BuiltinPolicy, loadCedarEvaluator } from '../../src/permissions/cedar';
import type { PolicyEvaluator } from '../../src/permissions/decide';
import { createGate } from '../../src/permissions/gate';
import { reconcileApprovals, withdrawApprovals } from '../../src/permissions/reconcile';
import { permissionRoutes } from '../../src/permissions/routes';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { HeldSettings, heldAdapters } from '../../src/preferences/held';
import { recordHeldChanges } from '../../src/preferences/heldRoutes';
import { MemorySettingsHistory } from '../../src/preferences/history';
import { settingsRoutes } from '../../src/preferences/routes';
import { SettingsService } from '../../src/preferences/service';
import { type McpReach, PrivateMcp } from '../../src/privacy/mcp';
import { PrivacyPolicies } from '../../src/privacy/policy';
import { privacyRoutes } from '../../src/privacy/routes';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { RunWorker } from '../../src/runs/worker';
import { FoldBackoff } from '../../src/saver/backoff';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';
import { type ProviderTester, setupRoutes } from '../../src/setup/routes';
import { MemoryStateStore, stateRoutes } from '../../src/state/routes';
import { handoverRoutes } from '../../src/taskstate/handover-routes';
import { taskStateRoutes } from '../../src/taskstate/routes';
import { MemoryBookmarkStore } from '../../src/threads/bookmarks';
import { MemoryBranchStore } from '../../src/threads/branches';
import { branchRoutes } from '../../src/threads/branchRoutes';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { threadRoutes } from '../../src/threads/routes';
import { MemorySendLocks } from '../../src/threads/send-lock';
import { branchSuggester } from '../../src/threads/suggest';
import { memoryTagIndex, tagRoutes } from '../../src/threads/tagRoutes';
import { fsTools, Workspace } from '../../src/tools/builtin/fs';
import { demandTools, ToolDemand } from '../../src/tools/demand';
import { DEFAULT_OFFLOAD_CHARS, MemoryToolArtifacts, resultFetchTool } from '../../src/tools/offload';
import { ToolRegistry } from '../../src/tools/registry';
import { MemoryCallLedger } from '../../src/usage/ledger';
import { MemoryUsageSource } from '../../src/usage/report';
import { usageRoutes } from '../../src/usage/routes';
import { contextCompilerOf, contextCompilerRoutes } from './context-compiler';
import { inertHeldDeps } from './held';
import { BROWSER, type Credentials, headersFor as headersForAuth, testHosts, testLocalAuth } from './local';
import { type TaskStateHarnessOptions, taskStateOver } from './task-state';

export const WORKSPACE_ID = 'wsp_01TESTWORKSPACE000000000000';
export const USER_ID = 'usr_01TESTUSER00000000000000000';
export const TOKEN = 'x'.repeat(32);
export const GATEWAY = 'g'.repeat(32);
export { BROWSER, COCKPIT_ORIGIN, type Credentials, LOCAL_KEY, LOCAL_PORT, SCRIPT } from './local';

export interface HarnessOptions {
  /** Which lab sessions the gateway's key may spend for (absent: none, as when no lab run is going). */
  labCallers?: import('../../src/app').LabCallers;
  scopes?: import('../../src/scopes').ScopeResolver;
  /** More service-token routes under /internal/v1 (a test of a route only the desktop host calls). */
  internalRoutes?: import('hono').Hono<import('../../src/app').AppEnv>[];
  /** The notebooks that exist, as far as the thread routes can tell (absent: not checked). */
  threadNotebooks?: string[];
  /** Notebook retrieval for grounded turns. */
  retriever?: import('../../src/conductor/retrieval').Retriever;
  /** How many sources the turn's notebook has (absent: unknown, so it is searched). */
  sourceCount?: number;
  /** Whether a repository is registered (git tools are offered only then; absent: yes). */
  hasRepos?: boolean;
  /** RL6: store large tool results aside (limit in characters; default 16,000) and offer tool_result_fetch. */
  toolResults?: { limit?: number; ids?: () => string };
  /** TX1: the Saver's mode for every thread (needs toolResults, which holds each fold's full text). */
  saver?: { mode: import('../../src/saver/fold').SaverMode };
  /** DR1: how often a streaming answer is saved to its row (ms). Absent: the default, 2.5 s. */
  partialMs?: number;
  /** MC4, TD1: tools on demand, over the harness's settings. `visible` lists a tool for a notebook or not. */
  toolDemand?: { visible?: import('../../src/tools/demand').Visible };
  /** Tools registered beside the built-in fs tools. */
  extraTools?: import('../../src/tools/registry').ToolSpec[];
  extraRoutes?: import('hono').Hono<import('../../src/app').AppEnv>[];
  /** RF1a: the efficiency layer's hooks on the turn loop (the stuck check, lean context). */
  efficiency?: import('../../src/efficiency/hooks').TurnEfficiency;
  /** S1: how a notebook's sources reach the model (default: follows the model). */
  sourcesMode?: (notebookId: string) => Promise<import('@nvx/contracts').SourcesMode | null>;
  /** S1: whether the thread has a source it may read (absent: yes, so the source tools are offered). */
  hasSources?: (q: { notebookId: string | null; threadId: string }) => Promise<boolean>;
  /** S2: the block of "Always include" sources for a thread's notebook. */
  alwaysInclude?: (q: { notebookId: string; threadId: string }) => Promise<string>;
  /** Context links a turn reads through (docs/notebooks.md). */
  links?: { forTurn(threadId: string): Promise<import('../../src/links/service').TurnLinks> };
  models?: ModelConfig[];
  taskClasses?: Record<string, string[]>;
  offline?: boolean;
  cedar?: Record<string, string>;
  /** A policy evaluator of the test's own (one that can change its mind while a run waits). */
  policy?: PolicyEvaluator;
  tester?: ProviderTester;
  /** Called when a provider's key is saved in setup (the first model check). */
  onKeySaved?: (provider: string) => void;
  /** What Ollama has pulled (the registry asks it); absent: never asked. */
  ollamaTags?: () => Promise<string[] | null>;
  /** A real git memory repository (seeded from memory-template/) and its routes. */
  memory?: boolean;
  /** Memory export and import: the notebooks there are, and those whose scope keeps memory out. */
  memoryNotebooks?: import('../../src/memory/transfer').TransferNotebook[];
  /** Memory's clock, to age watch items (M8). */
  memoryNow?: () => Date;
  /** Look a notebook up by id; the default always finds one. null means it was deleted. */
  memoryNotebook?: (id: string) => Promise<{ id: string; slug: string; title: string } | null>;
  memoryReadOnly?: string[];
  /** Model catalogues for Settings → Models (recorded fixtures). */
  catalogue?: import('../../src/gateway/catalogue').CatalogueSource;
  /** The clock the usage report cuts its range with. */
  now?: () => number;
  /** Knowledge's /evidence for fact-checks; without it, every claim lacks evidence. */
  kn?: Pick<KnowledgeClient, 'post'>;
  /** Extra dependencies for whole-answer fact-checks (scope, web search, the gate). */
  factcheck?: Partial<FactcheckDeps>;
  /** Extra dependencies for checking a highlighted claim (scope, web search, sandbox). */
  selection?: Partial<SelectionDeps>;
  /** Extra dependencies for the trust routes: mission-critical choice, the verdict cache (TR3, SI1). */
  trust?: Partial<Parameters<typeof trustRoutes>[0]>;
  /** Whether a fact-check may use the web (FC4). */
  webFor?: NonNullable<Parameters<typeof startFactcheck>[0]['webFor']>;
  /** What became of cited sources (track G): citations' states and a re-run's previous score. */
  integrity?: import('../../src/knowledge/integrity').SourceIntegrity;
  /** Notebooks in grounded mode: their answers are fact-checked when they finish. */
  grounded?: string[];
  /** Phase 5 operations: logs, traces and replay, MCP server and its apps. */
  ops?: boolean;
  /** Flows: spend so far this month, for rule tests. */
  monthSpendUsd?: number;
  /** Settings → API keys: environment overrides, the service check, RunPod via a Controller. */
  credentials?: {
    env?: Record<string, string | undefined>;
    serviceCheck?: import('../../src/credentials/routes').ServiceCheck;
    cloudflareCheck?: import('../../src/credentials/routes').CloudflareCheck;
    runpod?: import('../../src/credentials/routes').CredentialRouteDeps['runpod'];
  };
  /** CA2: the per-family switch for the end-of-request layout (default on for every family). */
  endContext?: (family: string) => boolean | Promise<boolean>;
  /** HO2b: the task state over memory stores (renderer, routes, refresh, merge); `private` threads are private. */
  taskState?: TaskStateHarnessOptions;
  /** CA6a: the check before every chat send (cache/prefix/guard.ts), to see what a real turn's start does. */
  prefixGuard?: import('../../src/cache/prefix/guard').PrefixGuard;
  /** The conductor's engine hook (thread and notebook instructions, a persona), as main.ts wires it. */
  engineContext?: import('../../src/conductor/pipeline').EngineContextHook;
  /** M11: the context compiler over a memory receipt store (true), or with these parts of its own. */
  contextCompiler?: boolean | Partial<ContextCompilerDeps>;
  /** The built-in automations' switches the features read (Name new threads, Suggest a branch, …). */
  switches?: import('../../src/automations/settings').JobSwitches;
  /** CH7: where notes added while a model works are taken (Pro's route offers them). */
  steer?: import('../../src/conductor/steer').SteerBus;
  /** EN1 (Pro): the effort a notebook default or auto effort chooses for a turn whose thread chose none. */
  effortFor?: (q: import('../../src/conductor/pipeline').EffortQuery) => Promise<AnswerEffort | null>;
  /** ST1b: the settings routes and the recorder for held settings, over stand-in modules (support/held.ts). */
  held?: boolean;
  /** PF1: the per-notebook tool-server list route, over these servers and notebooks. */
  privateMcp?: { specs: Record<string, McpReach>; notebooks: string[] };
  /** Automations: built-in jobs and their extras (setup, options, more handlers). */
  automations?: {
    jobs?: Record<string, JobSpec>;
    handlers?: Record<string, import('../../src/automations/runner').JobHandler>;
    extras?: RunnerExtras;
    notebooks?: string[];
  };
}

/** memory-template/ at the repository root. */
export const MEMORY_TEMPLATE = fileURLToPath(new URL('../../../../memory-template', import.meta.url));
/** The repository's own prompts, so fact-check tests run the real templates. */
const PROMPTS_DIR = join(import.meta.dirname, '../../../../prompts');
export async function harness(opts: HarnessOptions = {}) {
  /** A clock tests can move (subtree delete Undo). */
  const clock = { now: Date.now() };
  const dir = await mkdtemp(join(tmpdir(), 'ancile-ws-'));
  const repo = new MemoryThreadRepo();
  const bookmarks = new MemoryBookmarkStore(repo);
  const branches = new MemoryBranchStore();
  branches.isLive = (id) => {
    const m = repo.msgs.get(id);
    return !!m && !m.deleted_at;
  };
  const runs = new MemoryRunStore();
  // HO2b: the task state over memory stores, when a test asks for it.
  const task = opts.taskState ? taskStateOver(repo, runs, opts.taskState) : null;
  const sendLocks = new MemorySendLocks(runs);
  const events = new MemoryRunEventLog();
  const bus = new MemoryEventBus();
  const perms = new MemoryPermissionStore();
  const factchecks = new MemoryFactcheckStore();
  const settings = new MemorySettings();
  const modelDefaults = new ModelDefaultsStore(settings);
  const secrets = new MemorySecretStore(new SecretBox(Buffer.alloc(32, 7).toString('base64')));
  const provider = new FakeProvider();
  const registry = new ModelRegistry({
    models: opts.models ?? [],
    taskClasses: opts.taskClasses ?? {},
    secrets,
    settings,
    offline: opts.offline ?? true,
    ...(opts.ollamaTags && { ollamaTags: opts.ollamaTags }),
  });
  await registry.refresh();
  const ledger = new MemoryCallLedger(WORKSPACE_ID);
  const gateway = new Gateway({
    client: provider,
    breaker: new CircuitBreaker(),
    ledger,
    ...(opts.prefixGuard && { prefixGuard: opts.prefixGuard }),
  });
  // Flows (Phase 5b)
  const flowStore = new MemoryFlowStore();
  const flows = new FlowsService({
    store: flowStore,
    repo,
    registry,
    gateway,
    promptsDir: PROMPTS_DIR,
    ...(opts.retriever && { retriever: opts.retriever }),
    ...(opts.kn && { kn: opts.kn }),
    monthSpendUsd: async () => opts.monthSpendUsd ?? 0,
  });
  const workspace = new Workspace(dir);
  await workspace.ensure();
  const tools = new ToolRegistry();
  for (const t of [...fsTools(workspace), ...(opts.extraTools ?? [])]) tools.register(t);
  const toolDemand = opts.toolDemand ? new ToolDemand(settings, opts.toolDemand.visible) : undefined;
  if (toolDemand) for (const t of demandTools(tools, toolDemand)) tools.register(t);
  const toolResults = new MemoryToolArtifacts(opts.toolResults?.ids);
  const saverBackoff = new FoldBackoff();
  if (opts.toolResults)
    tools.register(resultFetchTool(toolResults, (a, runId) => saverBackoff.open(a.thread_id, a.tool, runId)));
  const epochs = new MemoryEpochStore();
  const policy: PolicyEvaluator =
    opts.policy ??
    (opts.cedar ? await loadCedarEvaluator({ files: opts.cedar, preset: 'balanced' }) : new BuiltinPolicy());
  const gate = createGate({ policy, store: perms, workspaceRoot: workspace.root, fs: workspace.probe() });
  let memory: MemoryService | undefined;
  let memoryTransfer: MemoryTransfer | undefined;
  if (opts.memory) {
    const memoryProvider = new GitMemoryProvider({
      root: join(dir, 'memory'),
      author: { name: 'NVX Ancile', email: 'memory@ancile.local' },
      template: MEMORY_TEMPLATE,
    });
    const memoryIndex = new MemoryIndex(memoryProvider);
    const memoryProposals = new MemoryProposalStore();
    memory = new MemoryService({
      provider: memoryProvider,
      index: memoryIndex,
      proposals: memoryProposals,
      config: DEFAULT_MEMORY_CONFIG,
      user: { name: 'You', email: 'you@ancile.local' },
      settings,
      bus,
      ...(task && {
        onRunProposal: async (e: {
          runId: string;
          proposalId: string;
          targetPath: string;
          commit: string | null;
          applied: boolean;
        }) => {
          await task.recorder.mirrorMemoryProposal(e.runId, e.proposalId);
          if (e.applied && e.commit)
            await task.recorder.mirrorNote(e.runId, e.targetPath.slice(0, 120), e.commit);
        },
      }),
      utility: utilityFrom({ gateway, registry, promptsDir: join(dir, 'no-prompts') }),
      threads: repo,
      notebook:
        opts.memoryNotebook ?? (async (id) => ({ id, slug: 'test-notebook', title: 'Test notebook' })),
      ...(opts.memoryNow && { now: opts.memoryNow }),
      // Whose a notebook's memory file is (moving an entry out of a private one asks first).
      ...(opts.memoryNotebooks && { notebooks: async () => opts.memoryNotebooks ?? [] }),
      // Tests sweep for passive memory themselves; no timers left running.
      idleMs: 0,
    });
    await memory.start();
    memoryTransfer = new MemoryTransfer({
      service: memory,
      provider: memoryProvider,
      index: memoryIndex,
      proposals: memoryProposals,
      user: { name: 'You', email: 'you@ancile.local' },
      notebooks: async () => opts.memoryNotebooks ?? [],
      memoryWritable: async (id) => !opts.memoryReadOnly?.includes(id),
    });
  }

  const contextCompiler = contextCompilerOf(opts.contextCompiler, DEFAULT_MEMORY_CONFIG.types);

  // Routes and the reconciler reach whichever worker is current (restart() swaps it).
  const workerRef = {
    kick: () => worker.kick(),
    cancel: (id: string) => worker.cancel(id),
    wait: (id: string, seconds?: number) => worker.wait(id, seconds),
    retry: (id: string) => worker.retry(id),
    resume: (id: string, cp?: unknown) => worker.resume(id, cp),
  };

  const makeWorker = (): RunWorker =>
    new RunWorker({
      store: runs,
      events,
      bus,
      pollMs: 20,
      sweepMs: 60_000,
      // Tests call reconcileNow() themselves.
      reconcileMs: 60_000,
      reconcile: () =>
        reconcileApprovals({
          permissions: perms,
          runs,
          events,
          bus,
          worker: workerRef,
          userId: USER_ID,
          traceId: () => 't'.repeat(32),
        }),
      onSettled: async (run) => {
        await withdrawApprovals({ permissions: perms, bus }, run.id);
      },
      handlers: {
        chat_turn: chatTurnHandler({
          repo,
          registry,
          gateway,
          tools,
          ...(opts.toolResults && {
            toolResults,
            toolResultLimit: async () => opts.toolResults?.limit ?? DEFAULT_OFFLOAD_CHARS,
            ...(opts.saver && { saverMode: async () => opts.saver?.mode ?? 'off', saverBackoff }),
          }),
          gate,
          permissions: perms,
          bus,
          userId: USER_ID,
          promptsDir: join(dir, 'no-prompts'),
          deltaMs: 0,
          ...(opts.partialMs !== undefined && { partialMs: opts.partialMs }),
          epochs,
          now: () => clock.now,
          ...(toolDemand && { toolDemand }),
          ...(opts.efficiency && { efficiency: opts.efficiency }),
          ...(opts.endContext && { endContext: opts.endContext }),
          ...(opts.engineContext && { engineContext: opts.engineContext }),
          ...(task && {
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
              answered: (a: { runId: string; userText: string; answerText: string }) =>
                task.work.afterAnswer(a),
              toolSettled: (a: { runId: string; tool: string; args: unknown; ok: boolean }) =>
                task.work.toolSettled(a),
            },
            handoverHold: (q: { threadId: string; headId: string; runId: string }) =>
              task.handover.holdsTools(q.threadId, q.headId, q.runId),
            sourcesUsed: async (runId: string, sources: { id: string; version: string | null }[]) => {
              for (const s of sources) await task.recorder.mirrorSource(runId, s.id, s.version);
            },
          }),
          ...(opts.scopes && { scopes: opts.scopes }),
          ...(opts.retriever && { retriever: opts.retriever }),
          ...(contextCompiler && { context: contextCompiler }),
          ...(opts.links && { links: opts.links }),
          ...(opts.sourcesMode && { sourcesMode: opts.sourcesMode }),
          ...(opts.hasSources && { hasSources: opts.hasSources }),
          ...(opts.alwaysInclude && { alwaysInclude: opts.alwaysInclude }),
          ...(opts.switches && { switches: opts.switches }),
          ...(opts.steer && { steer: opts.steer }),
          ...(opts.effortFor && { effortFor: opts.effortFor }),
          modelDefaults: () => modelDefaults.get(),
          notebookTitle: async () => 'Test notebook',
          ...(opts.hasRepos !== undefined && { hasRepos: () => opts.hasRepos as boolean }),
          ...(opts.sourceCount !== undefined && {
            notebookSourceCount: async () => opts.sourceCount ?? null,
          }),
          branches,
          flows,
          ...(memory && { memory }),
          afterAnswer: async (a) => {
            if (!a.notebookId || !opts.grounded?.includes(a.notebookId)) return;
            await startFactcheck(
              { repo, runs, store: factchecks, worker: workerRef, familyOf },
              a.messageId,
              { workspaceId: a.workspaceId, notebookId: a.notebookId },
            );
          },
        }),
        flow_try: flowTryHandler(flows),
        factcheck: factcheckHandler({
          gateway,
          registry,
          promptsDir: PROMPTS_DIR,
          ...(opts.kn && { kn: opts.kn }),
          repo,
          store: factchecks,
          ...opts.factcheck,
        }),
      },
    });
  const familyOf = (id: string | null) => (id ? (registry.get(id)?.family ?? null) : null);
  let worker = makeWorker();
  await worker.start();

  // Phase 5 operations (opts.ops)
  const obsStore = new MemoryObsStore();
  const obs = new ObsPipeline(obsStore, { flushMs: 5 });
  const mcpClients = new MemoryMcpClientStore();
  // Automations (opts.ops): the runner is never started; tests call tick() and runNow().
  const automationStore = new MemoryAutomationStore();
  const notebookIds = opts.automations?.notebooks ?? ['nbk_pumps'];
  const automations = new AutomationRunner(
    opts.automations?.jobs ?? {},
    opts.automations?.handlers ?? {},
    automationStore,
    undefined,
    {
      ...opts.automations?.extras,
      userHandlers: {
        ...userJobs({
          turn: { repo, runs, worker: workerRef, registry, branches },
          workspaceId: WORKSPACE_ID,
          bus,
          flowExists: async (id) => !!(await flowStore.get(id)),
          notebookTitle: async (id) => (notebookIds.includes(id) ? 'Pumps' : null),
          ...(opts.kn && { kn: opts.kn as Pick<KnowledgeClient, 'get' | 'post'> }),
        }),
        ...opts.automations?.extras?.userHandlers,
      },
    },
  );
  const opsRoutes = opts.ops
    ? [
        automationRoutes({
          runner: automations,
          notebookExists: async (id) => notebookIds.includes(id),
          flowExists: async (id) => !!(await flowStore.get(id)),
          registry,
        }),
        logRoutes({ pipeline: obs }),
        traceRoutes({
          store: obsStore,
          runs,
          runEvents: events,
          turn: { repo, runs, worker: workerRef, registry, branches },
        }),
        mcpClientRoutes({
          clients: mcpClients,
          permissions: perms,
          userId: USER_ID,
          publicUrl: 'http://core.test',
        }),
      ]
    : [];

  // ST1b: the recorder for held settings, over stand-ins (the real memory service when the harness has one).
  const heldFakes = opts.held ? inertHeldDeps({ ...(memory && { memory }), defaults: modelDefaults }) : null;
  const preferences = heldFakes
    ? new SettingsService({
        settings: new MemorySettings(),
        state: new MemoryStateStore(),
        history: new MemorySettingsHistory(),
        publish: (e) => bus.publish(e),
        held: new HeldSettings(heldAdapters(heldFakes)),
      })
    : null;
  const heldSettings =
    preferences && heldFakes
      ? recordHeldChanges({ held: new HeldSettings(heldAdapters(heldFakes)), settings: preferences })
      : undefined;

  const localAuth = testLocalAuth();
  const nonces = new MemoryNonceStore();
  const app = createApp({
    version: 'test',
    localAuth,
    hosts: testHosts(),
    nonces,
    serviceToken: TOKEN,
    gatewayToken: GATEWAY,
    ...(opts.labCallers && { labCallers: opts.labCallers }),
    events: bus,
    runEvents: events,
    ready: async () => ({ ok: true, checks: {} }),
    health: () => [],
    license: () => FREE,
    internal: { registry, gateway },
    runs,
    ...(heldSettings && { heldSettings }),
    ...(opts.internalRoutes && !opts.ops && { internalRoutes: opts.internalRoutes }),
    ...(opts.ops && {
      internalRoutes: [logIngestRoutes({ pipeline: obs }), ...(opts.internalRoutes ?? [])],
      mcp: mcpEndpoint({
        clients: mcpClients,
        gate,
        permissions: perms,
        userId: USER_ID,
        workspaceId: WORKSPACE_ID,
        version: 'test',
        notebooks: async () => [{ id: 'nbk_pumps', title: 'Pumps', description: null }],
        search: async ({ query }) => ({
          hits: [
            {
              kind: 'chunk',
              chunk_id: 'chk_1',
              source_id: 'src_1',
              source_title: 'P-300 sheet',
              text: `The P-300 pump moves 42 litres a minute. (${query})`,
              heading_path: [],
              page: 2,
              char_start: 0,
              char_end: 40,
              score: 1,
              rerank_score: null,
              ranks: { vector: 1, text: 1 },
            },
          ],
          mode: 'hybrid',
          embedder: 'test',
          ms: 1,
        }),
      }),
    }),
    routes: [
      ...opsRoutes,
      ...(opts.extraRoutes ?? []),
      // Before any general /models/:id route.
      modelDefaultsRoutes(modelDefaults),
      ...(preferences && heldFakes ? [settingsRoutes(preferences), privacyRoutes(heldFakes.policies)] : []),
      ...(opts.privateMcp
        ? [
            privacyRoutes(new PrivacyPolicies({ settings: new MemorySettings() }), {
              mcp: new PrivateMcp({
                settings: new MemorySettings(),
                specOf: (n) => opts.privateMcp?.specs[n],
              }),
              servers: () => Object.keys(opts.privateMcp?.specs ?? {}),
              specOf: (n) => opts.privateMcp?.specs[n],
              notebookExists: async (id) => opts.privateMcp?.notebooks.includes(id) ?? false,
            }),
          ]
        : []),
      flowRoutes({
        workspaceId: WORKSPACE_ID,
        flows,
        repo,
        runs,
        worker: workerRef,
        tools,
        turn: { repo, runs, worker: workerRef, registry, branches },
      }),
      tagRoutes({ workspaceId: WORKSPACE_ID, repo, bookmarks, tags: memoryTagIndex(repo) }),
      ...(task ? [taskStateRoutes({ workspaceId: WORKSPACE_ID, repo, service: task.service })] : []),
      ...(task
        ? [
            handoverRoutes({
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
            }),
          ]
        : []),
      threadRoutes({
        repo,
        runs,
        worker: workerRef,
        registry,
        workspaceId: WORKSPACE_ID,
        ...(task && { resumeRun: (id: string, o: { acknowledged: boolean }) => task.resume.resume(id, o) }),
        branches,
        flowStore,
        sendLocks,
        ...(opts.threadNotebooks && {
          notebookExists: async (id: string) => opts.threadNotebooks?.includes(id) ?? false,
        }),
        ...(opts.switches && { switches: opts.switches }),
        afterSend: branchSuggester({
          gateway,
          registry,
          promptsDir: PROMPTS_DIR,
          repo,
          bus,
          ...(opts.switches && { switches: opts.switches }),
        }),
      }),
      branchRoutes({
        workspaceId: WORKSPACE_ID,
        repo,
        runs,
        branches,
        gateway,
        registry,
        promptsDir: PROMPTS_DIR,
        now: () => clock.now,
        ...(opts.switches && { switches: opts.switches }),
        ...(task && {
          taskState: task.service.refreshHook(),
          taskMerge: {
            seed: (a: Parameters<typeof task.service.seedMerged>[0]) => task.service.seedMerged(a),
          },
        }),
        overhead: async ({ model, notebookId }) =>
          requestOverhead({
            promptsDir: PROMPTS_DIR,
            model,
            specs: declaredTools(tools.list(), {
              notebookId,
              hasRepos: opts.hasRepos ?? true,
              demand: await toolDemand?.config(),
            }),
            memory: 0,
          }),
      }),
      permissionRoutes({
        store: perms,
        preset: (() => {
          let now: 'careful' | 'balanced' | 'hands_off' = 'balanced';
          return {
            get: async () => now,
            set: async (p: typeof now) => {
              now = p;
            },
          };
        })(),
        events,
        bus,
        worker: workerRef,
        userId: USER_ID,
        scopeRefs: async (a) => ({
          threadId: a.thread_id,
          notebookId: (a.thread_id && (await repo.getThread(a.thread_id))?.notebook_id) || null,
          workspaceId: WORKSPACE_ID,
        }),
      }),
      setupRoutes({
        registry,
        secrets,
        settings,
        tester: opts.tester ?? (async ({ model }) => ({ model: model?.id ?? 'x' })),
        ...(opts.onKeySaved && { onKeySaved: opts.onKeySaved }),
        ...(opts.catalogue && { catalogue: opts.catalogue }),
      }),
      credentialRoutes({
        secrets,
        env: opts.credentials?.env ?? {},
        registry,
        tester: opts.tester ?? (async ({ model }) => ({ model: model?.id ?? 'x' })),
        serviceCheck: opts.credentials?.serviceCheck ?? (async () => undefined),
        cloudflareCheck: opts.credentials?.cloudflareCheck ?? (async () => undefined),
        runpod: opts.credentials?.runpod,
      }),
      stateRoutes(new MemoryStateStore()),
      usageRoutes({
        workspaceId: WORKSPACE_ID,
        source: new MemoryUsageSource({
          messages: () => repo.msgs.values(),
          workspaceOf: (id) => repo.threads.get(id)?.workspace_id ?? null,
          runKind: (id) => runs.runs.get(id)?.kind ?? null,
          titleOf: (id) => repo.threads.get(id)?.title ?? null,
          threadDeleted: (id) => !!repo.threads.get(id)?.deleted_at,
          calls: () => ledger.calls,
        }),
        ...(opts.now && { now: opts.now }),
      }),
      ...(memory
        ? [
            memoryRoutes({
              service: memory,
              threads: repo,
              registry,
              ...(memoryTransfer && { transfer: memoryTransfer }),
            }),
          ]
        : []),
      ...contextCompilerRoutes(contextCompiler, {
        workspaceId: WORKSPACE_ID,
        repo,
        retriever: opts.retriever,
      }),
      trustRoutes({
        workspaceId: WORKSPACE_ID,
        repo,
        runs,
        store: factchecks,
        worker: workerRef,
        permissions: perms,
        familyOf,
        modelName: (id) => (id ? (registry.get(id)?.display_name ?? null) : null),
        actionOf: (tool) => tools.get(tool)?.action,
        ...(opts.integrity && { integrity: opts.integrity }),
        ...(opts.webFor && { webFor: opts.webFor }),
        preflight: (a) => preflightJudge({ registry, scopeOf: opts.selection?.scopeOf }, a),
        registry,
        ...opts.trust,
        selection: {
          run: (input, signal) =>
            checkSelection(
              {
                gateway,
                registry,
                promptsDir: PROMPTS_DIR,
                ...(opts.kn && { kn: opts.kn }),
                repo,
                familyOf,
                ...opts.selection,
              },
              input,
              signal,
            ),
        },
      }),
    ],
  });

  /** The headers a caller with these credentials sends. */
  const headersFor = (who: Credentials) => headersForAuth(localAuth, who);

  /** A request to /api/v1 as a paired browser on the Cockpit, unless `who` says otherwise. */
  const request = (path: string, init: RequestInit = {}, who: Credentials = BROWSER) =>
    app.request(`/api/v1${path}`, {
      ...init,
      headers: { ...headersFor(who), ...(init.headers as Record<string, string> | undefined) },
    });

  /** One Cockpit window by default (a paired browser); pass another client id to be a second window. */
  const callAs = async <T = unknown>(
    who: Credentials,
    method: string,
    path: string,
    body?: unknown,
    client = 'harness-window-1',
  ): Promise<{ status: number; body: T }> => {
    const res = await request(
      path,
      {
        method,
        headers: { 'content-type': 'application/json', [CLIENT_ID_HEADER]: client },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      },
      who,
    );
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
  };
  const call = <T = unknown>(method: string, path: string, body?: unknown, client = 'harness-window-1') =>
    callAs<T>(BROWSER, method, path, body, client);

  /** Wait until the run is no longer queued or running. */
  const settle = async (runId: string, timeoutMs = 3_000) => {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const r = await runs.get(runId);
      if (r && !['queued', 'running'].includes(r.status)) return r;
      if (Date.now() > end) throw new Error(`run ${runId} did not settle (status ${r?.status})`);
      await new Promise((res) => setTimeout(res, 10));
    }
  };

  const eventsOf = async (runId: string): Promise<RunEvent[]> => events.since(runId, 0);

  const text = (evs: RunEvent[]) => evs.flatMap((e) => (e.type === 'text.delta' ? [e.delta] : [])).join('');

  const newThread = async (body: Record<string, unknown> = {}) =>
    (await call<{ id: string }>('POST', '/threads', body)).body.id;

  const send = async (threadId: string, text: string, extra: Record<string, unknown> = {}) => {
    const r = await call<{ run_id: string; user_message_id: string; assistant_message_id: string }>(
      'POST',
      `/threads/${threadId}/messages`,
      {
        parent_id: null,
        parts: [{ type: 'text', text }],
        ...extra,
      },
    );
    if (r.status !== 202) throw new Error(`send failed: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };

  return {
    dir,
    app,
    repo,
    /** HO2b: the task state (service, log, recorder), when the harness was built with `taskState`. */
    task,
    bookmarks,
    runs,
    events,
    bus,
    perms,
    factchecks,
    settings,
    modelDefaults,
    preferences,
    heldFakes,
    secrets,
    registry,
    provider,
    gateway,
    ledger,
    workspace,
    memory,
    contextCompiler,
    branches,
    flows,
    flowStore,
    tools,
    toolDemand,
    toolResults,
    saverBackoff,
    epochs,
    clock,
    obs,
    obsStore,
    mcpClients,
    automations,
    automationStore,
    nonces,
    get worker() {
      return worker;
    },
    /** Simulate a Core restart: a fresh worker over the same stores. */
    async restart() {
      worker.stop();
      worker = makeWorker();
      await worker.start();
    },
    call,
    /** The same, as any caller: a script with the key, no credentials, a stranger's origin … */
    callAs,
    /** A raw /api/v1 request, as a paired browser unless told otherwise. */
    request,
    headersFor,
    localAuth,
    settle,
    eventsOf,
    text,
    newThread,
    send,
    async close() {
      worker.stop();
      await worker.drain();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

export type Harness = Awaited<ReturnType<typeof harness>>;
