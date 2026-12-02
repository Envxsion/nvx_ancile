/**
 * An in-memory Core for tests: real conductor, worker, gate, permission
 * routes and thread routes, with memory stores, the fake provider and a
 * temporary workspace directory. Nothing touches a network or Postgres.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CircuitBreaker } from '@nvx/resilience';
import { createApp } from '../../src/app';
import { automationRoutes } from '../../src/automations/routes';
import { AutomationRunner, MemoryAutomationStore } from '../../src/automations/runner';
import { userJobs } from '../../src/automations/userJobs';
import { MemoryEpochStore } from '../../src/conductor/epoch';
import { declaredTools, requestOverhead } from '../../src/conductor/overhead';
import { chatTurnHandler } from '../../src/conductor/pipeline';
import { credentialRoutes } from '../../src/credentials/routes';
import { MemoryEventBus } from '../../src/events/bus';
import { preflightJudge } from '../../src/factcheck/allow';
import { factcheckHandler, startFactcheck } from '../../src/factcheck/handler';
import { trustRoutes } from '../../src/factcheck/routes';
import { checkSelection } from '../../src/factcheck/selection';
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
import { MemoryMcpClientStore } from '../../src/mcp/server';
import { memoryRoutes } from '../../src/memory/routes';
import { DEFAULT_MEMORY_CONFIG, type MemoryService } from '../../src/memory/service';
import type { MemoryTransfer } from '../../src/memory/transfer';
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
import { PrivateMcp } from '../../src/privacy/mcp';
import { PrivacyPolicies } from '../../src/privacy/policy';
import { privacyRoutes } from '../../src/privacy/routes';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { RunWorker } from '../../src/runs/worker';
import { FoldBackoff } from '../../src/saver/backoff';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';
import { setupRoutes } from '../../src/setup/routes';
import { MemoryStateStore, stateRoutes } from '../../src/state/routes';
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
import { callsOver } from './harness-calls';
import { GATEWAY, PROMPTS_DIR, TOKEN, USER_ID, WORKSPACE_ID } from './harness-consts';
import { memoryOver } from './harness-memory';
import { opsMcp } from './harness-ops';
import type { HarnessOptions } from './harness-options';
import { taskHandoverRoute, taskTurnHooks } from './harness-task';
import { inertHeldDeps } from './held';
import { testHosts, testLocalAuth } from './local';
import { taskStateOver } from './task-state';

export { GATEWAY, MEMORY_TEMPLATE, TOKEN, USER_ID, WORKSPACE_ID } from './harness-consts';
export type { HarnessOptions } from './harness-options';
export { BROWSER, COCKPIT_ORIGIN, type Credentials, LOCAL_KEY, LOCAL_PORT, SCRIPT } from './local';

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
  if (opts.memory)
    ({ memory, memoryTransfer } = await memoryOver({
      dir,
      opts,
      settings,
      bus,
      task,
      gateway,
      registry,
      repo,
    }));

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
          ...(task && taskTurnHooks(task)),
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
      mcp: opsMcp({ mcpClients, gate, perms }),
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
      ...(task ? [taskHandoverRoute({ task, repo, runs })] : []),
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

  const { headersFor, request, callAs, call, settle, eventsOf, text, newThread, send } = callsOver({
    app,
    localAuth,
    runs,
    events,
  });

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
