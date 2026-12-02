/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the routes for operations, updates and
 *           |  automations
 *  Ref      |  LF1 Â· moved out of main.ts unchanged Â· docs/api.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Mount the routes that run the app: stop everything,
 *           |  search, the terminal, model watch, updates, the desktop
 *           |  host, start-up and recovery, tidy storage, logs, traces,
 *           |  health, diagnostics, themes, schedules, automations, MCP
 *           |  clients, the licence, Pro's data and telemetry.
 *  How      |  The order is the order the app has always mounted them
 *           |  in: Stop everything first, so GET /runs/stop-all is not
 *           |  read as a run called stop-all, and the model routes
 *           |  before the general /models/:id routes.
 *  Note     |  The same objects main() holds are handed in; nothing is
 *           |  built here.
 * ------------------------------------------------------------------
 */

import { resolve } from 'node:path';
import { planRefusalWords } from '@nvx/contracts';
import type { Hono } from 'hono';
import type { Sql } from 'postgres';
import type { AppEnv } from '../app';
import { testMemoryPush } from '../automations';
import { scheduleRoutes } from '../automations/comingUp';
import { automationRoutes } from '../automations/routes';
import type { AutomationRunner } from '../automations/runner';
import type { BuiltinSettings } from '../automations/settings';
import type { ControllerClient } from '../compute/controller';
import { GIT_REMOTE, MEMORY_REMOTE_SECRET } from '../credentials/routes';
import type { Owner } from '../db/bootstrap';
import type { RestoreTester } from '../db/restoreTest';
import { clientErrorRoutes } from '../diagnostics/client-errors';
import { diagnosticRoutes } from '../diagnostics/routes';
import type { DiagnosticRunner } from '../diagnostics/runner';
import { type WebRecorder, webRecordRoutes } from '../diagnostics/web-record';
import type { loadEnv } from '../env';
import type { PgEventBus } from '../events/bus';
import { interactiveOnly, interactiveOnlyPlanOf, type PlanGateDeps } from '../fabric/plan-gate';
import type { ModelRegistry } from '../gateway/registry';
import { healthRoutes } from '../health/routes';
import type { Supervisor } from '../health/supervisor';
import type { KnowledgeClient } from '../knowledge/client';
import { licenseRoutes } from '../license/routes';
import { logRoutes } from '../logs/routes';
import { mcpClientRoutes } from '../mcp/clients';
import type { PgMcpClientStore } from '../mcp/server';
import { type ModelDefaultsStore, modelDefaultsRoutes } from '../models/defaults';
import { modelWatchRoutes } from '../models/watch/routes';
import type { ModelWatch } from '../models/watch/service';
import type { FilesNotebookRepo } from '../notes/files-repo';
import { traceRoutes } from '../obs/routes';
import type { ObsPipeline, PgObsStore } from '../obs/store';
import type { OutboxRelay } from '../outbox/relay';
import { busSystemRoutes } from '../outbox/routes';
import type { PolicyEvaluator } from '../permissions/decide';
import type { PgPermissionStore } from '../permissions/store';
import { proDataRoutes } from '../pro/data';
import type { ProLicense, ProModule } from '../pro/types';
import type { RunEventLog } from '../runs/events';
import type { StopAll } from '../runs/stop-all';
import { stopAllRoutes } from '../runs/stop-all-routes';
import type { PgRunStore } from '../runs/store';
import type { RunWorker } from '../runs/worker';
import type { AutomationHarmDeps } from '../safety/harmIntent';
import type { SearchLayer } from '../search/layer';
import { searchRoutes } from '../search/routes';
import type { SearchSettingsStore } from '../search/settings';
import type { EnvFirstSecretStore } from '../secrets';
import type { PgSettings } from '../settings';
import { type DesktopHost, desktopRoutes } from '../system/desktop';
import { recoveryRoutes, type Session } from '../system/recovery';
import { startupRoutes } from '../system/startup';
import { themeRoutes } from '../system/theme';
import { type TidyDeps, tidyRoutes } from '../system/tidy';
import { type UpdateOfferBox, updateRoutes } from '../system/updates';
import { telemetryRoutes } from '../telemetry/routes';
import type { Telemetry } from '../telemetry/service';
import type { TerminalManager } from '../terminal/manager';
import { terminalRoutes } from '../terminal/routes';
import type { PgBranchStore } from '../threads/branches';
import type { PgThreadRepo } from '../threads/repo';
import type { Workspace } from '../tools/builtin/fs';
import { testRunPreview } from '../wiring/qf15';

export function wireOpsRoutes(d: {
  stopAll: StopAll;
  searchLayer: SearchLayer;
  searchSettings: SearchSettingsStore;
  terminals: TerminalManager;
  modelWatch: ModelWatch;
  modelDefaults: ModelDefaultsStore;
  settings: PgSettings;
  updateOffer: UpdateOfferBox;
  canBeta: () => boolean;
  onChannel: () => undefined;
  desktop: DesktopHost;
  dataDir: string;
  env: ReturnType<typeof loadEnv>;
  startupDeps: Parameters<typeof startupRoutes>[0];
  sql: Sql;
  recoverySession: Session;
  restoreTester: RestoreTester;
  tidyDeps: TidyDeps;
  obs: ObsPipeline;
  obsStore: PgObsStore;
  runStore: PgRunStore;
  runEvents: RunEventLog;
  threads: PgThreadRepo;
  worker: RunWorker;
  registry: ModelRegistry;
  branchStore: PgBranchStore;
  builtinSettings: BuiltinSettings;
  supervisor: Supervisor;
  relay: OutboxRelay;
  events: PgEventBus;
  kn: KnowledgeClient;
  diagnostics: DiagnosticRunner;
  webRecorder: WebRecorder;
  automations: AutomationRunner;
  compute: ControllerClient;
  automationHarm: AutomationHarmDeps;
  notebookInWorkspace: (id: string) => Promise<boolean>;
  flowExists: (id: string) => Promise<boolean>;
  owner: Owner;
  policyRef: PolicyEvaluator;
  permissions: PgPermissionStore;
  workspace: Workspace;
  notebooks: FilesNotebookRepo;
  planGateDeps: PlanGateDeps;
  memoryRemote: string | undefined;
  secrets: EnvFirstSecretStore;
  mcpClients: PgMcpClientStore;
  licence: ProLicense;
  pro: ProModule | { build: 'free'; license: ProLicense };
  telemetry: Telemetry;
}): Hono<AppEnv>[] {
  const {
    stopAll,
    searchLayer,
    searchSettings,
    terminals,
    modelWatch,
    modelDefaults,
    settings,
    updateOffer,
    canBeta,
    onChannel,
    desktop,
    dataDir,
    env,
    startupDeps,
    sql,
    recoverySession,
    restoreTester,
    tidyDeps,
    obs,
    obsStore,
    runStore,
    runEvents,
    threads,
    worker,
    registry,
    branchStore,
    builtinSettings,
    supervisor,
    relay,
    events,
    kn,
    diagnostics,
    webRecorder,
    automations,
    compute,
    automationHarm,
    notebookInWorkspace,
    flowExists,
    owner,
    policyRef,
    permissions,
    workspace,
    notebooks,
    planGateDeps,
    memoryRemote,
    secrets,
    mcpClients,
    licence,
    pro,
    telemetry,
  } = d;
  return [
    // First: GET /runs/stop-all must not be read as the run called "stop-all".
    stopAllRoutes({ stopAll }),
    // WB2a: the search layer's routes (search/routes.ts).
    searchRoutes({ layer: searchLayer, settings: searchSettings }),
    terminalRoutes({ terminals }),
    // Before the general /models/:id routes, which would take PUT /models/lines/... (MD4, MD5).
    modelWatchRoutes(modelWatch),
    // Also before them: PUT /models/defaults would otherwise be read as a model called "defaults".
    modelDefaultsRoutes(modelDefaults),
    updateRoutes({ settings, offer: updateOffer, canBeta, onChannel }),
    desktopRoutes(desktop, { dataDir, desktop: env.ANCILE_RUNTIME === 'desktop' }),
    // Start-up status and database backups (docs/desktop.md, Updates and your data).
    startupRoutes(startupDeps),
    // DR1: what was recovered, safe mode, the weekly test restore, the durability check.
    recoveryRoutes({
      sql,
      dataDir,
      session: recoverySession,
      managed: env.ANCILE_RUNTIME === 'desktop',
      tester: restoreTester,
    }),
    // Tidy storage: dedupe chunks and old versions, vacuum, with a backup first (MT1).
    tidyRoutes(tidyDeps),
    // Phase 5: operations
    logRoutes({ pipeline: obs }),
    traceRoutes({
      store: obsStore,
      runs: runStore,
      runEvents,
      turn: {
        repo: threads,
        runs: runStore,
        worker,
        registry,
        branches: branchStore,
        switches: builtinSettings,
      },
    }),
    healthRoutes({ supervisor: () => supervisor }),
    busSystemRoutes({ sql, relay, bus: events, kn }),
    diagnosticRoutes({ runner: diagnostics }),
    webRecordRoutes({ recorder: webRecorder }),
    clientErrorRoutes(),
    themeRoutes(dataDir),
    // SD1: what runs in the next 24 hours, from every scheduler.
    scheduleRoutes({ runner: automations, controller: compute }),
    automationRoutes({
      runner: automations,
      harm: automationHarm,
      notebookExists: notebookInWorkspace,
      testRun: {
        flowExists,
        // QF15b: Test run asks permissions/decide the question the real run will ask, read only (no grant
        // is used, nothing is recorded, nobody is asked).
        preview: testRunPreview(owner.workspaceId, {
          policy: policyRef,
          grants: permissions,
          workspaceRoot: workspace.root,
          fs: workspace.probe(),
        }),
        notebookTitle: async (id) => {
          const nb = await notebooks.get(id);
          return nb && nb.workspace_id === owner.workspaceId ? nb.title : null;
        },
        interactiveOnly: (m) => {
          const p = interactiveOnlyPlanOf(planGateDeps, m);
          return p ? planRefusalWords(p) : null;
        },
      },
      flowExists,
      threadExists: async (id) => !!(await threads.getThread(id)),
      registry,
      // PV2a: an automation never uses a plan whose terms allow only interactive use.
      interactiveOnly: (m) => {
        const p = interactiveOnlyPlanOf(planGateDeps, m);
        return p ? interactiveOnly(p) : null;
      },
      tests: {
        // Test push: the remote typed in the dialog, else the one in use. Nothing is changed there.
        memory_backup: async (req) => {
          const typed = typeof req.remote === 'string' ? req.remote.trim() : '';
          if (typed && !GIT_REMOTE.test(typed))
            return { ok: false, detail: "That doesn't look like a git remote." };
          const remote = typed || memoryRemote || (await secrets.get(MEMORY_REMOTE_SECRET));
          if (!remote) return { ok: false, detail: 'No remote is set yet. Type one to test it.' };
          return testMemoryPush(resolve(env.ANCILE_DATA_DIR, 'memory'), remote);
        },
      },
    }),
    mcpClientRoutes({
      clients: mcpClients,
      permissions,
      userId: owner.userId,
      publicUrl: env.ANCILE_PUBLIC_URL,
    }),
    licenseRoutes({
      license: licence,
      onChange: (what) => void events.publish({ type: 'license.changed', what }).catch(() => undefined),
    }),
    // Pro's data stays readable and exportable when the licence lapses or the build goes free.
    proDataRoutes({ sql, edition: () => pro.build }),
    telemetryRoutes({ telemetry }),
  ];
}
