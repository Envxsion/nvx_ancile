/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the automations runner and its event triggers
 *  Ref      |  SC3b Â· AU1 Â· RL1b Â· RL1c Â· RF1c Â· C2 Â· DK1 Â·
 *           |  moved out of main.ts unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the runner of the built-in and the person's own
 *           |  automations, with the checks that hold them back (the
 *           |  window hidden to the tray, Stop everything, a computer
 *           |  short of memory, off-peak hours), and start the triggers
 *           |  that fire on events.
 *  How      |  Each of the person's automations is checked for harm
 *           |  intent before it runs, as at save. A firing is a parent
 *           |  run in the ledger, and an automation whose notebook was
 *           |  deleted is paused and the person is told once.
 *  Note     |  The runner is started later in main(), after safe mode
 *           |  is known.
 * ------------------------------------------------------------------
 */

import { resolve } from 'node:path';
import { planRefusalWords } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { ulid } from 'ulid';
import {
  AutomationRunner,
  awaitAnswer,
  builtinOptions,
  jobSetup,
  memoryCaptureLink,
  scheduledJobs,
  userJobs,
} from '../automations';
import type { PgAutomationStore } from '../automations/runner';
import type { BuiltinSettings } from '../automations/settings';
import { automationActions, startEventTriggers } from '../automations/wiring';
import type { AncileConfig } from '../config/load';
import { MEMORY_REMOTE_SECRET } from '../credentials/routes';
import type { Owner } from '../db/bootstrap';
import { offPeakHook } from '../efficiency/offpeak';
import type { loadEnv } from '../env';
import type { PgEventBus } from '../events/bus';
import { interactiveOnlyPlanOf, type PlanGateDeps } from '../fabric/plan-gate';
import type { ModelRegistry } from '../gateway/registry';
import type { createGuard } from '../guard/wire';
import type { KnowledgeClient } from '../knowledge/client';
import type { MemoryService } from '../memory/service';
import type { FilesNotebookRepo } from '../notes/files-repo';
import type { PgObsStore } from '../obs/store';
import type { Gate } from '../permissions/gateTypes';
import type { PortabilityService } from '../portability/service';
import type { SettingsService } from '../preferences/service';
import type { PgRunLedger } from '../runs/ledger';
import type { PgRunStore } from '../runs/store';
import type { RunWorker } from '../runs/worker';
import { type AutomationHarmDeps, guardAutomations, type HarmIntent } from '../safety/harmIntent';
import type { PgScopeStore } from '../scopes/store';
import type { EnvFirstSecretStore } from '../secrets';
import type { PgSettings } from '../settings';
import type { DesktopHost } from '../system/desktop';
import { type TidyDeps, tidyStorage } from '../system/tidy';
import type { PgBranchStore } from '../threads/branches';
import type { PgThreadRepo } from '../threads/repo';
import type { CacheLedger } from '../usage/cache-ledger';

export function wireAutomations(d: {
  harmIntent: HarmIntent;
  settings: PgSettings;
  scopeStore: PgScopeStore;
  config: AncileConfig;
  sql: Sql;
  obsStore: PgObsStore;
  kn: KnowledgeClient;
  env: ReturnType<typeof loadEnv>;
  memoryRemote: string | undefined;
  secrets: EnvFirstSecretStore;
  memory: MemoryService;
  retention: { logsDays: number; spansDays: number; runEventsDays: number };
  cacheLedger: CacheLedger;
  runLedger: PgRunLedger;
  tidyDeps: TidyDeps;
  automationStore: PgAutomationStore;
  desktopHost: () => DesktopHost | null;
  hostGuard: ReturnType<typeof createGuard>;
  preferences: () => SettingsService;
  registry: ModelRegistry;
  savedRemote: () => string | undefined;
  builtinSettings: BuiltinSettings;
  events: PgEventBus;
  threads: PgThreadRepo;
  runStore: PgRunStore;
  worker: RunWorker;
  branchStore: PgBranchStore;
  owner: Owner;
  flowExists: (id: string) => Promise<boolean>;
  gate: Gate;
  notebooks: FilesNotebookRepo;
  portability: PortabilityService;
  planGateDeps: PlanGateDeps;
  safeMode: boolean;
}) {
  const {
    harmIntent,
    settings,
    scopeStore,
    config,
    sql,
    obsStore,
    kn,
    env,
    memoryRemote,
    secrets,
    memory,
    retention,
    cacheLedger,
    runLedger,
    tidyDeps,
    automationStore,
    desktopHost,
    hostGuard,
    preferences,
    registry,
    savedRemote,
    builtinSettings,
    events,
    threads,
    runStore,
    worker,
    branchStore,
    owner,
    flowExists,
    gate,
    notebooks,
    portability,
    planGateDeps,
    safeMode,
  } = d;
  // SC3b: harm_intent, on automation goals (at save and at run) and on outward bulk sends (the gate).
  const automationHarm: AutomationHarmDeps = {
    harm: harmIntent,
    settings,
    isPrivate: async (nb) => (nb ? scopeStore.isPrivate(nb) : false),
  };
  const automations = new AutomationRunner(
    config.automations?.jobs ?? {},
    scheduledJobs({
      sql,
      obs: obsStore,
      kn,
      memoryDir: resolve(env.ANCILE_DATA_DIR, 'memory'),
      // Read when the backup runs: the env or config value, else the one saved in Settings â†’ API keys.
      memoryRemote: async () => memoryRemote ?? (await secrets.get(MEMORY_REMOTE_SECRET)),
      // A private notebook's memory file stays out of what is pushed.
      memoryShareable: () => memory.shareableFiles(),
      retention,
      cacheLedger,
      runLedger,
      tidy: (o) => tidyStorage(tidyDeps, o),
    }),
    automationStore,
    undefined,
    {
      // The window is hidden to the tray and Pro's background mode is off: your own schedules wait (DK1).
      hold: () => desktopHost()?.holdsSchedules() ?? false,
      // RL1b: Stop everything holds your own automations until Resume, across a restart.
      heldStore: {
        read: async () => (await settings.get<boolean>('automations.held_by_stop')) === true,
        write: (held) => settings.set('automations.held_by_stop', held ? true : null),
      },
      // C2: a job that can wait stays due while this computer is short of memory or disk.
      wait: (job) => !hostGuard.guard.admit(job.kind, job.title).ok,
      // RF1c: your scheduled automations marked to wait run in a provider's published off-peak hours.
      offPeak: offPeakHook({
        enabled: async () => (await preferences().get('everywhere')).values['advanced.offPeak'] !== false,
        providers: () => [
          ...new Set(
            registry
              .all()
              .filter((m) => registry.status(m) === 'ready')
              .map((m) => m.provider),
          ),
        ],
      }),
      // RL1c: each firing of your own automations is a parent run in the ledger.
      firings: runLedger,
      setup: jobSetup({ memoryRemote: () => memoryRemote ?? savedRemote() }),
      options: builtinOptions(retention),
      // "Learn from corrections" is memory capture's own mode (Admin â†’ Memory).
      linked: { memory_capture: memoryCaptureLink({ memory, settings }) },
      // A switch or a setting changed here reaches the features (and the knowledge service) at once.
      onChange: () => builtinSettings.refresh(),
      // The Admin list asks again when an automation starts, finishes or is edited.
      announce: (id, what) =>
        void events.publish({ type: 'automation.changed', automation_id: id, what }).catch(() => undefined),
      // What an automation worked on was deleted: it is paused, and you are told once.
      onPaused: (a, reason) =>
        events.publish({
          type: 'notification',
          id: `ntf_${a.id}_paused`,
          level: 'warn',
          title: `${a.title} was paused`,
          body: reason,
          action: { label: 'Open automations', href: '/settings/extensions#automations' },
        }),
      // SC3b: each of your own automations is checked for harm_intent before it runs (as at save).
      userHandlers: guardAutomations(
        automationHarm,
        userJobs({
          turn: {
            repo: threads,
            runs: runStore,
            worker,
            registry,
            branches: branchStore,
            switches: builtinSettings,
          },
          workspaceId: owner.workspaceId,
          kn,
          bus: events,
          flowExists,
          actions: automationActions({ gate, owner, notebooks, portability, events }),
          // PV2a: the run refuses an interactive-only plan too (a verdict can tighten after a save).
          interactiveOnly: (m) => {
            const p = interactiveOnlyPlanOf(planGateDeps, m);
            return p ? planRefusalWords(p) : null;
          },
          notebookTitle: async (id) => {
            const nb = await notebooks.get(id);
            return nb && nb.workspace_id === owner.workspaceId ? nb.title : null;
          },
          // AU1: wait for an answer to compare it or file it, and put it in a notebook as a note.
          finish: awaitAnswer({ repo: threads, runs: runStore }),
          addNote: async (n) =>
            notebooks.createNote({
              id: `not_${ulid()}`,
              notebook_id: n.notebook_id,
              kind: 'ai',
              title: n.title,
              content_md: n.content_md,
            }),
        }),
      ),
    },
  );
  startEventTriggers({ automations, events, kn, threads, sql, safeMode, notebooks, owner });
  return { automationHarm, automations };
}
