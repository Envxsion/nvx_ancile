/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the engine registry, plan terms and Codex,
 *           |  Copilot and MCP finding
 *  Ref      |  EH1a-f · PV2a · moved out of main.ts unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build what lets a thread run on an engine over the Agent
 *           |  Client Protocol: the runtime fetcher, the engine
 *           |  registry, the list of plans and what each maker reports
 *           |  of its allowance, the MCP servers found in Codex and
 *           |  others, and the live layer that runs a turn.
 *  How      |  An engine SDK is fetched here when the person turns the
 *           |  engine on, never shipped. A plan's terms and its limit
 *           |  on requests at once are read before a turn starts, and
 *           |  an engine that says its plan is used up shows Out until
 *           |  the next reading.
 *  Note     |  The model fabric is built after this in main(), so it is
 *           |  handed over as a getter and read when a turn asks.
 * ------------------------------------------------------------------
 */

import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { homedir as osHomedir } from 'node:os';
import { resolve } from 'node:path';
import type { Sql } from 'postgres';
import { AcpLive } from '../acp/live';
import { EngineRegistry } from '../acp/registry';
import { engineKeySource, PgEngineState } from '../acp/routes';
import { denyHost } from '../acp/signin';
import type { ClaudeCodeAssembly } from '../claudecode';
import type { Owner } from '../db/bootstrap';
import { EngineRuntimes } from '../engines/runtime-fetch';
import type { loadEnv } from '../env';
import type { PgEventBus } from '../events/bus';
import type { Fabric } from '../fabric/fabric';
import { type PlanGateDeps, planGate, planOfEngine } from '../fabric/plan-gate';
import { codexReadings, PlanReports, refusalReading } from '../fabric/plan-readings';
import type { SourceQueue } from '../fabric/queue';
import { fetchVerdicts, PlanBook } from '../fabric/verdicts';
import type { ModelRegistry } from '../gateway/registry';
import type { createGuard } from '../guard/wire';
import { McpDetector } from '../mcp/detect';
import { McpImport } from '../mcp/import';
import type { McpOfferService } from '../mcp/offer';
import type { McpService } from '../mcp/service';
import { CodexClient } from '../native/codex';
import { allowanceOf, codexReporter, locateOnPath, mmxReporter, PlanReporters } from '../native/reporters';
import type { ProjectFolders } from '../notebooks/folder';
import { log } from '../obs/logger';
import type { Gate } from '../permissions/gateTypes';
import type { PgPermissionStore } from '../permissions/store';
import type { RunEventLog } from '../runs/events';
import type { PgRunStore } from '../runs/store';
import type { RunWorker } from '../runs/worker';
import type { EnvFirstSecretStore } from '../secrets';
import type { PgSettings } from '../settings';
import type { SummaryChoice } from '../taskstate/handover';
import type { TerminalManager } from '../terminal/manager';
import type { PgThreadRepo } from '../threads/repo';
import type { wireUndo } from '../undo/wire';
import type * as w22 from '../wiring/w22';

export async function wireEnginesAndPlans(d: {
  env: ReturnType<typeof loadEnv>;
  hostGuard: ReturnType<typeof createGuard>;
  sql: Sql;
  owner: Owner;
  secrets: EnvFirstSecretStore;
  safeMode: boolean;
  settings: PgSettings;
  events: PgEventBus;
  registry: ModelRegistry;
  fabric: () => Fabric | null;
  claudeCode: ClaudeCodeAssembly;
  mcpServers: McpService;
  undo: ReturnType<typeof wireUndo>;
  mcpOffers: McpOfferService;
  fabricQueue: SourceQueue;
  notebookSources: (id: string) => Promise<{ id: string; title: string }[]>;
  cc5: ReturnType<typeof w22.wireHandoff>;
  summaryFor: (
    threadId: string,
    headId: string | null,
    windowTokens: number | null,
    reserve: number,
  ) => Promise<SummaryChoice | null>;
  threads: PgThreadRepo;
  runStore: PgRunStore;
  runEvents: RunEventLog;
  worker: () => RunWorker;
  permissions: PgPermissionStore;
  folderGate: (root: string) => Gate;
  projectFolders: () => ProjectFolders;
}) {
  const {
    env,
    hostGuard,
    sql,
    owner,
    secrets,
    safeMode,
    settings,
    events,
    registry,
    fabric,
    claudeCode,
    mcpServers,
    undo,
    mcpOffers,
    fabricQueue,
    notebookSources,
    cc5,
    summaryFor,
    threads,
    runStore,
    runEvents,
    worker,
    permissions,
    folderGate,
    projectFolders,
  } = d;
  // EH1a: engines over the Agent Client Protocol. The registry knows what is installed and what the maker's terms say;
  // the live layer runs a thread's turn on one and serves everything it asks of Ancile through the gate.
  // EH1f: an engine SDK's runtime is fetched here, never shipped with the installer; the card offers it.
  const engineRuntimes = new EngineRuntimes({
    dir: resolve(env.ANCILE_DATA_DIR, 'engines'),
    // C2: an engine download waits while disk space or memory is short.
    guardWait: (engine) => hostGuard.guard.hold('download', `Downloading the ${engine} runtime`),
    // A fetched runtime ends the card's "running over ACP" line; a removed one brings it back on the next turn.
    changed: (engine) => {
      void engineRuntimes
        .path(engine)
        .then((p) => {
          if (p) engineRegistry.noteFallback(engine, null);
        })
        .catch(() => undefined);
    },
  });
  const engineRegistry = new EngineRegistry({
    state: new PgEngineState(sql, owner.workspaceId),
    keys: engineKeySource(secrets),
    dir: resolve(env.ANCILE_DATA_DIR, 'engines'),
    runtime: (id) => engineRuntimes.describe(id),
    ...(env.ANCILE_ENGINES === 'off' && {
      off: 'Engines are switched off in this run (ANCILE_ENGINES=off).',
    }),
    // DR1: safe mode starts without engines.
    ...(safeMode &&
      env.ANCILE_ENGINES !== 'off' && { off: 'Engines are off while NVX Ancile is in safe mode.' }),
    // EH1b: the card's usage line, NVX Ancile's own count of each engine's turns from the run ledger.
    usage: async () => {
      const rows = await sql<{ engine: string; h5: string; d7: string }[]>`
        select checkpoint->>'engineId' as engine,
               count(*) filter (where created_at > now() - interval '5 hours') as h5,
               count(*) as d7
        from core.runs
        where kind = 'engine' and created_at > now() - interval '7 days'
        group by 1`;
      return Object.fromEntries(
        rows
          .filter((r) => r.engine)
          .map((r) => [r.engine, { turns_5h: Number(r.h5), turns_7d: Number(r.d7) }] as const),
      );
    },
    // EH1c: the plan's allowance as the engine's maker reports it (Codex's app-server), from PV2a's plan reports.
    allowance: (id) => {
      try {
        const p = planOfEngine(planGateDeps, id);
        return p ? allowanceOf(planReports.get(p.id, Date.now()), Date.now()) : null;
      } catch {
        // Asked before the plan book below is built (start-up): nothing reported yet.
        return null;
      }
    },
  });
  // WS2: the terminal manager is built below (it needs the project folders); an engine's commands reach it through this.
  const terminalsRef: { current: TerminalManager | null } = { current: null };
  // PV2a: the verdict list in force (built in, or a newer one nvx.sh signed), your confirmations, and the
  // makers' own allowance reports. nvx.sh is asked only once its public key is set (verdicts.ts).
  const planBook = new PlanBook({
    settings,
    ...(env.ANCILE_ENGINES !== 'off' && { fetchToken: fetchVerdicts() }),
    notify: (n) =>
      events.publish({
        type: 'notification',
        id: n.id,
        level: 'info',
        title: n.title,
        body: n.body,
        action: { label: 'Open plans', href: '/settings/models' },
        category: 'health',
      }),
  });
  await planBook
    .load()
    .catch((err: unknown) => log.warn({ err }, 'the plans list was not read; the built-in one applies'));
  const planReports = new PlanReports();
  const planGateDeps: PlanGateDeps = {
    book: planBook,
    billingOf: (id) => {
      try {
        return engineRegistry.definition(id).billing;
      } catch {
        return null;
      }
    },
    planOfModel: (id) => {
      const m = registry.get(id);
      const f = fabric();
      return m && f ? (f.source(f.sourceOf(m))?.plan ?? null) : null;
    },
  };
  // EH1c: the makers' own tools asked for their plans' allowance when the plan cards refresh (at most once a
  // minute, only for a plan you confirmed): Codex's app-server and MiniMax's `mmx quota`.
  const engineScratch = async () => {
    const dir = resolve(env.ANCILE_DATA_DIR, 'engines', 'work', '_signin');
    await mkdir(dir, { recursive: true });
    return dir;
  };
  const enginesOn = env.ANCILE_ENGINES !== 'off';
  const planReporters = new PlanReporters({
    reports: planReports,
    confirmed: (id) => planBook.confirmed(id),
    makerOf: (id) => planBook.entry(id)?.maker ?? 'The maker',
    changed: () =>
      void fabric()
        ?.refresh(true)
        .catch(() => undefined),
    reporters: [
      codexReporter({
        start: async () => {
          if (!enginesOn) return null;
          const u = await engineRegistry.usable('codex');
          return CodexClient.start(
            { cmd: u.cmd, args: u.args, env: u.env, cwd: await engineScratch() },
            denyHost,
            u.def.capabilities,
            u.def.name,
            { pin: u.def.pin },
          );
        },
      }),
      mmxReporter({ locate: () => (enginesOn ? locateOnPath('mmx', process.env, existsSync) : null) }),
    ],
  });
  // EH1e: MCP servers found in Codex, Copilot and Cursor, and "Use in NVX Ancile" for them. Codex is asked first
  // (a short-lived app-server, like the plan reporter's), its config files second.
  const mcpImportHolder: { current: McpImport | null } = { current: null };
  const mcpDetector = new McpDetector({
    home: osHomedir(),
    folders: async () => (await claudeCode.service.projects()).map((p) => p.cwd),
    imported: async () => (await mcpImportHolder.current?.importedSet()) ?? new Set<string>(),
    codexStatus: async () => {
      if (!enginesOn) return null;
      const u = await engineRegistry.usable('codex').catch(() => null);
      if (!u) return null;
      const client = await CodexClient.start(
        { cmd: u.cmd, args: u.args, env: u.env, cwd: await engineScratch() },
        denyHost,
        u.def.capabilities,
        u.def.name,
        { pin: u.def.pin },
      );
      try {
        return { codexHome: client.codexHome, list: await client.mcpStatus() };
      } finally {
        client.close();
      }
    },
  });
  const mcpImporter = new McpImport({ detector: mcpDetector, servers: mcpServers, settings });
  mcpImportHolder.current = mcpImporter;
  const acpLive = new AcpLive({
    undo: undo.engine,
    // C2: wait or ask before a turn starts, pause at a step when the disk is full.
    guard: hostGuard.guard,
    // EH1e: what a session is offered from the shared MCP pool: the proxy, with every other server switched off.
    mcpOffer: (engineId, threadId, caps) => mcpOffers.offerFor(engineId, threadId, caps),
    mcpUnasked: (engineId, threadId, title) => mcpOffers.unaskedVerdict(engineId, threadId, title),
    // EH1f: the offer is forgotten when a thread's engine session ends, so the card's left-on list does not grow.
    mcpForget: (engineId, threadId) => mcpOffers.forget(engineId, threadId),
    runtimes: engineRuntimes,
    // EH1c: Codex's own rate-limit reports and account changes, as a live session sends them.
    nativeOptions: (id) =>
      id === 'codex'
        ? {
            onRateLimits: (snaps) => {
              const p = planOfEngine(planGateDeps, id);
              if (p) planReporters.reported(p.id, codexReadings(snaps, Date.now()));
            },
            onAccount: (signedIn) => engineRegistry.noteSignIn(id, signedIn ? 'signed_in' : 'signed_out'),
          }
        : id === 'copilot'
          ? {
              // EH1d: Copilot's own report of the plan's premium requests, through its maker's SDK.
              onQuota: (readings) => {
                const p = planOfEngine(planGateDeps, id);
                if (p) planReporters.reported(p.id, readings);
              },
            }
          : {},
    // PV2a: a plan's terms first, and its limit on requests at once (the queue the model client shares).
    planGate: planGate(planGateDeps),
    // The engine said its plan is used up: its card says Out, and the fabric reads it again.
    onPlanOut: (id) => {
      const p = planOfEngine(planGateDeps, id);
      if (!p) return;
      planReports.set(p.id, [refusalReading(Date.now())], Date.now());
      void fabric()
        ?.refresh(true)
        .catch(() => undefined);
    },
    slots: { slotFor: (id) => fabric()?.slotForEngine(id) ?? null, queue: fabricQueue },
    agentTab: (a) => terminalsRef.current?.agentTab(a) ?? null,
    // EH1b: what an engine that takes over a thread is handed (sources by title, the HO1 summary), and the seam.
    sourcesFor: (notebookId) => notebookSources(notebookId),
    // CC5: an engine that takes over a thread starts from a handoff pack when one can be written (wiring/cc5.ts).
    summaryFor: cc5.engineSummary(async (threadId, headId) => {
      const s = await summaryFor(threadId, headId, null, 0);
      return s ? { level: s.level, text: s.text } : null;
    }),
    markHandover: cc5.markHandover,
    workspaceId: owner.workspaceId,
    userId: owner.userId,
    registry: engineRegistry,
    threads,
    runs: runStore,
    events: runEvents,
    worker: { kick: () => worker().kick() },
    bus: events,
    permissions,
    gateFor: folderGate,
    // The notebook's project folder when it has a usable one; otherwise an empty folder of Ancile's own.
    folderFor: async (t) => {
      if (t.notebook_id) {
        const f = await projectFolders()
          .requireProjectFolder({ notebookId: t.notebook_id })
          .catch(() => null);
        if (f) return f.path;
      }
      const dir = resolve(env.ANCILE_DATA_DIR, 'engines', 'work', t.id);
      await mkdir(dir, { recursive: true });
      return dir;
    },
    approvalTtlMs: env.ANCILE_APPROVAL_TTL_S * 1000,
  });
  return {
    engineRuntimes,
    engineRegistry,
    terminalsRef,
    planBook,
    planReports,
    planGateDeps,
    planReporters,
    mcpDetector,
    mcpImporter,
    acpLive,
  };
}
