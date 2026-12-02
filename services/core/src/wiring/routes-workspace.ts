/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the routes for Pro, tools, repositories, engines
 *           |  and the lab
 *  Ref      |  LF1 Â· moved out of main.ts unchanged Â· docs/engines.md
 *           |  Â· docs/claude-code.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Mount the routes for Pro's features, tools and tool
 *           |  servers, repositories, the code editor's files, Claude
 *           |  Code, running work, engines, OpenRouter, the run ledger,
 *           |  usage, the lab, and the routes the later wiring modules
 *           |  own.
 *  How      |  A Pro feature with no route in the free build answers
 *           |  402, so the Cockpit shows it as Pro. The file routes use
 *           |  their own gate, rooted where the file is.
 *  Note     |  The order is the order they have always been mounted in.
 * ------------------------------------------------------------------
 */

import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Hono } from 'hono';
import type { Sql } from 'postgres';
import type { EngineRegistry } from '../acp/registry';
import { acpEngineRoutes } from '../acp/routes';
import { activityRoutes } from '../activity/routes';
import type { ActivityService } from '../activity/service';
import type { AppEnv } from '../app';
import { attachmentRoutes } from '../attachments/routes';
import type { AttachmentService } from '../attachments/service';
import type { ClaudeCodeAssembly } from '../claudecode';
import type { ClaudeCodeLive } from '../claudecode/live';
import type { ClaudeCodeMcpList } from '../claudecode/mcp-list';
import type { ClaudeCodeMcpManage } from '../claudecode/mcp-manage';
import type { PlanLimits } from '../claudecode/plan-limits';
import type { TurnQueue } from '../claudecode/queue';
import { claudeCodeRoutes } from '../claudecode/routes';
import type { SameRepoFinder } from '../claudecode/same-repo';
import type { PgClaudeCodeStore } from '../claudecode/store';
import type { AncileConfig } from '../config/load';
import type { Owner } from '../db/bootstrap';
import type { Engines } from '../engines';
import { engineRoutes } from '../engines/routes';
import type { EngineRuntimes } from '../engines/runtime-fetch';
import type { PgEngineStore } from '../engines/store';
import type { loadEnv } from '../env';
import type { PgEventBus } from '../events/bus';
import { nativeProbe as filesProbe, rootSource } from '../files/roots';
import { fileRoutes } from '../files/routes';
import { FileService } from '../files/service';
import type { FreeCatalogue } from '../free/catalogue';
import { freeRoutes } from '../free/routes';
import type { CreditLedger } from '../gateway/credit';
import type { Gateway } from '../gateway/gateway';
import type { ModelRegistry } from '../gateway/registry';
import { imageRoutes } from '../images/routes';
import type { ImageService } from '../images/service';
import { interpreterRoutes } from '../interpreter/routes';
import type { PyodideRuntime } from '../interpreter/runtime';
import type { InterpreterService, PgFigureStore } from '../interpreter/service';
import type { KnowledgeClient } from '../knowledge/client';
import type { HttpEngine } from '../lab/engine-client';
import type { LabPrivacy } from '../lab/private-calls';
import { labRoutes } from '../lab/routes';
import type { hasFeature } from '../license/verify';
import type { LocalModels } from '../localmodels/service';
import type { McpDetector } from '../mcp/detect';
import type { McpToolGuard } from '../mcp/guard';
import type { McpImport } from '../mcp/import';
import type { McpOfferService } from '../mcp/offer';
import type { McpPresets } from '../mcp/presets';
import { toolRoutes } from '../mcp/routes';
import type { McpService } from '../mcp/service';
import type { ProjectFolders } from '../notebooks/folder';
import type { FilesNotebookRepo } from '../notes/files-repo';
import { fromInfo } from '../openrouter/advisor';
import { openRouterRoutes } from '../openrouter/routes';
import type { OpenRouterService } from '../openrouter/service';
import { GATE, type GateRoot, gateFor } from '../permissions/factory';
import type { Gate } from '../permissions/gateTypes';
import type { PgPermissionStore } from '../permissions/store';
import type { TaintLedger } from '../permissions/taint';
import type { Autonomy } from '../permissions/tiers';
import type { SettingsService } from '../preferences/service';
import { lockedProRoutes, proRoutes } from '../pro/routes';
import type { ProModule } from '../pro/types';
import type { GitHubAccessor } from '../repos/github';
import { repoRoutes } from '../repos/routes';
import type { RepoService } from '../repos/service';
import type { RunEventLog } from '../runs/events';
import type { PgRunLedger } from '../runs/ledger';
import { runLedgerRoutes } from '../runs/routes';
import type { PgRunStore } from '../runs/store';
import type { RunWorker } from '../runs/worker';
import type { ScopeResolver } from '../scopes';
import type { PgScopeStore } from '../scopes/store';
import type { SearchLayer } from '../search/layer';
import type { EnvFirstSecretStore } from '../secrets';
import type { PgSettings } from '../settings';
import type { SignalService } from '../signals/service';
import type { HeldRuns } from '../surfaces/ask';
import type { DesktopHost } from '../system/desktop';
import type { TerminalManager } from '../terminal/manager';
import type { PgBranchStore } from '../threads/branches';
import type { PgThreadRepo } from '../threads/repo';
import type { PgSendLocks } from '../threads/send-lock';
import type { Workspace } from '../tools/builtin/fs';
import type { ToolDemand } from '../tools/demand';
import type { ToolRegistry } from '../tools/registry';
import type { wireUndo } from '../undo/wire';
import type { CacheLedger } from '../usage/cache-ledger';
import type { PgUsageSource } from '../usage/report';
import { usageRoutes } from '../usage/routes';
import { projectAt } from '../wiring/qf15';
import * as w22 from '../wiring/w22';

export function wireWorkspaceRoutes(d: {
  proFeatures: ProModule | null;
  hasProFeature: (f: Parameters<typeof hasFeature>[1]) => boolean;
  tools: ToolRegistry;
  mcpServers: McpService;
  mcpGuard: McpToolGuard;
  mcpPresets: McpPresets;
  toolDemand: ToolDemand;
  mcpDetector: McpDetector;
  mcpImporter: McpImport;
  mcpOffers: McpOfferService;
  repos: RepoService;
  github: GitHubAccessor;
  secrets: EnvFirstSecretStore;
  workspace: Workspace;
  claudeCodeStore: PgClaudeCodeStore;
  owner: Owner;
  projectFolders: ProjectFolders;
  gate: Gate;
  gateChecks: GateRoot;
  permissions: PgPermissionStore;
  threads: PgThreadRepo;
  turnQueue: TurnQueue;
  claudeCode: ClaudeCodeAssembly;
  claudeLive: ClaudeCodeLive;
  sendLocks: PgSendLocks;
  sameRepo: SameRepoFinder;
  claudeMcpList: ClaudeCodeMcpList;
  claudeMcpManage: ClaudeCodeMcpManage;
  activity: ActivityService;
  engineRegistry: EngineRegistry;
  env: ReturnType<typeof loadEnv>;
  terminalsRef: { current: TerminalManager | null };
  engineRuntimes: EngineRuntimes;
  engines: Engines;
  engineStore: PgEngineStore;
  openRouter: OpenRouterService;
  registry: ModelRegistry;
  localModels: LocalModels;
  runLedger: PgRunLedger;
  usageSource: PgUsageSource;
  cacheLedger: CacheLedger;
  planLimits: PlanLimits;
  creditLedger: CreditLedger;
  engine: HttpEngine | null;
  runStore: PgRunStore;
  worker: RunWorker;
  undo: ReturnType<typeof wireUndo>;
  settings: PgSettings;
  labPrivacy: LabPrivacy | undefined;
  sql: Sql;
  scopes: ScopeResolver;
  config: AncileConfig;
  autonomy: Autonomy;
  taintLedger: TaintLedger;
  heldRuns: HeldRuns;
  mail: ReturnType<typeof w22.newMail>;
  m11: ReturnType<typeof w22.wireM11>;
  branchStore: PgBranchStore;
  events: PgEventBus;
  desktop: DesktopHost;
  pyodide: PyodideRuntime;
  interpreter: InterpreterService;
  interpreterFigures: PgFigureStore;
  images: ImageService;
  attachments: AttachmentService;
  freeCatalogue: FreeCatalogue;
  notebookKeepsLocal: (notebookId: string) => Promise<boolean>;
  kn: KnowledgeClient;
  notebooks: FilesNotebookRepo;
  retrievalLimits: { k: number; perSource: number };
  codeIntel: Awaited<ReturnType<typeof w22.wireCodeIntel>>;
  lb46: ReturnType<typeof w22.wireLb46>;
  gateway: Gateway;
  scopeStore: PgScopeStore;
  preferences: SettingsService;
  searchLayer: SearchLayer;
  safeMode: boolean;
  cc5: ReturnType<typeof w22.wireHandoff>;
  runEvents: RunEventLog;
  signalLayer: SignalService;
  reach: ReturnType<typeof w22.wireReach>;
}): Hono<AppEnv>[] {
  const {
    proFeatures,
    hasProFeature,
    tools,
    mcpServers,
    mcpGuard,
    mcpPresets,
    toolDemand,
    mcpDetector,
    mcpImporter,
    mcpOffers,
    repos,
    github,
    secrets,
    workspace,
    claudeCodeStore,
    owner,
    projectFolders,
    gate,
    gateChecks,
    permissions,
    threads,
    turnQueue,
    claudeCode,
    claudeLive,
    sendLocks,
    sameRepo,
    claudeMcpList,
    claudeMcpManage,
    activity,
    engineRegistry,
    env,
    terminalsRef,
    engineRuntimes,
    engines,
    engineStore,
    openRouter,
    registry,
    localModels,
    runLedger,
    usageSource,
    cacheLedger,
    planLimits,
    creditLedger,
    engine,
    runStore,
    worker,
    undo,
    settings,
    labPrivacy,
    sql,
    scopes,
    config,
    autonomy,
    taintLedger,
    heldRuns,
    mail,
    m11,
    branchStore,
    events,
    desktop,
    pyodide,
    interpreter,
    interpreterFigures,
    images,
    attachments,
    freeCatalogue,
    notebookKeepsLocal,
    kn,
    notebooks,
    retrievalLimits,
    codeIntel,
    lb46,
    gateway,
    scopeStore,
    preferences,
    searchLayer,
    safeMode,
    cc5,
    runEvents,
    signalLayer,
    reach,
  } = d;
  return [
    proRoutes({ routes: proFeatures?.routes ?? [], hasFeature: hasProFeature }),
    // A Pro feature with no route here (the free build) answers 402, so the Cockpit shows it as Pro.
    lockedProRoutes(),
    toolRoutes({
      tools,
      servers: mcpServers,
      guard: mcpGuard,
      presets: mcpPresets,
      demand: toolDemand,
      detector: mcpDetector,
      importer: mcpImporter,
      offers: mcpOffers,
    }),
    repoRoutes({ repos, github, secrets, mcp: mcpServers }),
    // The code editor: read and save files, through the same gate as fs.read and fs.write.
    fileRoutes({
      files: new FileService({
        roots: rootSource({
          workspace: { dir: workspace.dir, root: workspace.root },
          repos: () => repos.list(),
          claudeProjects: () => claudeCodeStore.projects(owner.workspaceId),
          projectFolders: () => projectFolders.readyRoots(),
        }),
        workspace: { dir: workspace.dir, root: workspace.root },
        gate,
        gateFor: (root) =>
          gateFor(gateChecks, GATE.editor, {
            workspaceRoot: root,
            fs: filesProbe(),
            projectFolder: projectAt(() => projectFolders, root),
          }),
        store: permissions,
        userId: owner.userId,
        workspaceId: owner.workspaceId,
        notebookOf: async (id) => (await threads.getThread(id))?.notebook_id ?? null,
      }),
    }),
    claudeCodeRoutes({
      queue: () => turnQueue,
      service: () => claudeCode.service,
      live: () => claudeLive,
      sendLocks,
      sameRepo: () => sameRepo,
      mcpList: () => claudeMcpList,
      mcpManage: () => claudeMcpManage,
    }),
    activityRoutes({ activity }),
    acpEngineRoutes({
      registry: () => engineRegistry,
      scratchDir: async () => {
        const dir = resolve(env.ANCILE_DATA_DIR, 'engines', 'work', '_signin');
        await mkdir(dir, { recursive: true });
        return dir;
      },
      // EH1b: a sign-in runs in a tab of WS2's terminal.
      terminal: () => terminalsRef.current,
      runtimes: engineRuntimes,
    }),
    engineRoutes({
      engines: () => engines,
      threads,
      store: engineStore,
      workspaceId: owner.workspaceId,
      sendLocks,
    }),
    openRouterRoutes({
      service: openRouter,
      candidates: async () => {
        const ready = registry
          .info()
          .filter((m) => m.status === 'ready')
          .map(fromInfo);
        const local = (await localModels.view().catch(() => null))?.items ?? [];
        for (const l of local)
          if (l.kind === 'chat' && !l.model_id)
            ready.push({
              id: `ollama/${l.source}`,
              name: l.name,
              provider: 'ollama',
              via: 'direct',
              context: l.context_window,
              capabilities: l.capabilities,
              input: 0,
              output: 0,
              suggestion: true,
            });
        return ready;
      },
    }),
    runLedgerRoutes({ ledger: runLedger }),
    usageRoutes({
      workspaceId: owner.workspaceId,
      source: usageSource,
      cache: cacheLedger.store,
      limits: () => planLimits,
      credit: () => creditLedger.status(),
    }),
    labRoutes({
      engine,
      repo: threads,
      runs: runStore,
      worker,
      workspaceId: owner.workspaceId,
      workspaceDir: workspace.dir,
      workspaceRoot: workspace.root,
      undo,
      settings,
      repos,
      ...(labPrivacy && { privacy: labPrivacy }),
    }),
    ...w22.answerRoutes({ sql, threads, tools, scopes, owner, overrides: config.tools?.tools }),
    ...w22.wireDi3(sql, tools, scopes, owner, autonomy, permissions, worker, taintLedger, heldRuns, config),
    w22.worktrees.routes(), // RP2a
    ...mail.wire(
      { tools, compiler: m11.compiler, overrides: config.tools?.tools },
      { repo: threads, runs: runStore, worker, registry, branches: branchStore },
    ), // AM1: agent mail (wiring/am1.ts)
    w22.wireAb1({ sql, owner, permissions, scopes, events, desktop }), // AB1: the agents board
    interpreterRoutes({ runtime: pyodide, service: interpreter, figures: interpreterFigures }),
    imageRoutes({ images, threads, workspaceId: owner.workspaceId }),
    attachmentRoutes({ attachments, threads, workspaceId: owner.workspaceId }),
    freeRoutes({ catalogue: freeCatalogue, keepsLocal: (id) => notebookKeepsLocal(id) }),
    ...m11.routes,
    ...m11.searchTest({ kn, notebooks, registry, limits: retrievalLimits }),
    codeIntel.routes,
    ...lb46.routes,
    w22.keystoneRoutesFor(
      { owner, registry, gateway, threads, notebooks, kn, scopeStore, preferences, tools, searchLayer },
      notebookKeepsLocal,
    ),
    w22.wirePrompts({ sql, owner, registry, threads, scopeStore, kn, events, safeMode }).routes, // W3
    ...cc5.routes,
    w22.wireSkills(
      { sql, owner, runStore, runEvents, threads, scopeStore },
      { registry, gateway, signals: signalLayer, tools, overrides: config.tools?.tools },
    ), // M13a: learned skills (wiring/m13a.ts)
    reach.routes, // RP2b: the folders a notebook can reach (wiring/rp2b.ts)
  ];
}
