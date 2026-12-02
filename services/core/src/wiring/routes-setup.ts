/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the routes for set-up, settings, notifications,
 *           |  money and keys
 *  Ref      |  LF1 Â· moved out of main.ts unchanged Â· docs/api.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Mount the routes for first-run set-up, UI state,
 *           |  settings, notifications, compute, credit, the payment
 *           |  sources, spend caps, plans and the API keys.
 *  How      |  Saving a provider key reads its model list at once, and
 *           |  a saved memory remote is read again so the backup's Not
 *           |  set up follows it.
 *  Note     |  The order is the order they have always been mounted in.
 * ------------------------------------------------------------------
 */

import type { Hono } from 'hono';
import type { EngineRegistry } from '../acp/registry';
import type { AppEnv } from '../app';
import type { ControllerClient } from '../compute/controller';
import { computeRoutes, connectRunPod, disconnectRunPod, type providerSync } from '../compute/routes';
import { CREDENTIALS, credentialRoutes } from '../credentials/routes';
import type { DecisionRouter } from '../decisions/router';
import type { loadEnv } from '../env';
import type { Budget } from '../fabric/budget';
import { budgetRoutes } from '../fabric/budget-routes';
import type { Fabric } from '../fabric/fabric';
import { planRoutes } from '../fabric/plan-routes';
import { fabricRoutes } from '../fabric/routes';
import type { PlanBook } from '../fabric/verdicts';
import type { Allowances } from '../free/allowances';
import type { CreditLedger } from '../gateway/credit';
import { creditRoutes } from '../gateway/credit-routes';
import { languageModelFor } from '../gateway/providers';
import type { ModelRegistry } from '../gateway/registry';
import type { hasFeature } from '../license/verify';
import type { ModelWatch } from '../models/watch/service';
import type { PlanReporters } from '../native/reporters';
import { notificationRoutes, type PgNotificationStore } from '../notifications/routes';
import { settingsRoutes } from '../preferences/routes';
import type { SettingsService } from '../preferences/service';
import type { GitHubAccessor } from '../repos/github';
import type { PgRunLedger } from '../runs/ledger';
import type { ScopeResolver } from '../scopes';
import { keepsLocal } from '../scopes/combine';
import type { EnvFirstSecretStore, PgSecretStore } from '../secrets';
import type { PgSettings } from '../settings';
import { liveTester, setupRoutes } from '../setup/routes';
import { type PgStateStore, stateRoutes } from '../state/routes';

export function wireSetupRoutes(d: {
  registry: ModelRegistry;
  secrets: EnvFirstSecretStore;
  settings: PgSettings;
  env: ReturnType<typeof loadEnv>;
  endpoints: {
    controllerUrl: string | undefined;
    controllerToken: string | undefined;
    ollamaUrl: string | undefined;
    onRawUsage: (provider: string, usage: Record<string, number>) => void;
  };
  applyPreset: (raw: string) => Promise<void>;
  modelWatch: ModelWatch;
  stateStore: PgStateStore;
  preferences: SettingsService;
  notifications: PgNotificationStore;
  compute: ControllerClient;
  hasProFeature: (f: Parameters<typeof hasFeature>[1]) => boolean;
  syncProvider: ReturnType<typeof providerSync>;
  scopes: ScopeResolver;
  runLedger: PgRunLedger;
  creditLedger: CreditLedger;
  fabric: Fabric;
  budget: Budget;
  freeAllowances: Allowances;
  decisions: DecisionRouter;
  planBook: PlanBook;
  engineRegistry: EngineRegistry;
  planReporters: PlanReporters;
  envSecrets: Record<string, string | undefined>;
  savedSecrets: PgSecretStore;
  github: GitHubAccessor;
  readSavedRemote: () => Promise<void>;
}): Hono<AppEnv>[] {
  const {
    registry,
    secrets,
    settings,
    env,
    endpoints,
    applyPreset,
    modelWatch,
    stateStore,
    preferences,
    notifications,
    compute,
    hasProFeature,
    syncProvider,
    scopes,
    runLedger,
    creditLedger,
    fabric,
    budget,
    freeAllowances,
    decisions,
    planBook,
    engineRegistry,
    planReporters,
    envSecrets,
    savedSecrets,
    github,
    readSavedRemote,
  } = d;
  return [
    setupRoutes({
      registry,
      secrets,
      settings,
      ollamaUrl: env.OLLAMA_BASE_URL,
      tester: liveTester((m, keys) => languageModelFor(m, keys, endpoints)),
      onPreset: applyPreset,
      onKeySaved: (provider) => modelWatch.keySaved(provider),
    }),
    stateRoutes(stateStore),
    settingsRoutes(preferences),
    notificationRoutes(notifications),
    computeRoutes({
      client: compute,
      secrets,
      hasFeature: hasProFeature,
      sync: syncProvider,
      privateThread: async (id) => keepsLocal(await scopes.effective({ threadId: id })),
      effects: runLedger,
    }),
    creditRoutes({ ledger: creditLedger, registry }),
    fabricRoutes({ fabric }),
    budgetRoutes({
      budget,
      allowances: freeAllowances,
      decisionCaps: async () =>
        (await decisions.settings()).caps.map((c) => ({
          scope: c.scope,
          key: c.key,
          usd_per_day: c.usd_per_day,
        })),
      refresh: async () => {
        await fabric?.refresh(true);
      },
    }),
    planRoutes({
      book: planBook,
      fabric,
      engines: () => engineRegistry.cards(false, { usage: true }),
      acceptEngineTerms: (id) => engineRegistry.acceptTerms(id),
      refreshReports: () => planReporters.refresh(),
      reportNote: (id) => planReporters.note(id),
    }),
    credentialRoutes({
      secrets,
      env: envSecrets,
      registry,
      planCredit: () => creditLedger.current(),
      tester: liveTester((m, keys) => languageModelFor(m, keys, endpoints)),
      ...(compute.configured && {
        runpod: {
          connect: (key: string, owner) => connectRunPod(compute, savedSecrets, key, owner),
          disconnect: (owner) => disconnectRunPod(compute, savedSecrets, owner),
        },
      }),
      onChange: async (id) => {
        // A provider's key saved: read its model list now rather than at the next daily check (F3a).
        if (CREDENTIALS[id].check === 'provider') modelWatch.keySaved(id);
        if (id === 'github') github.forget?.();
        // The backup's "Not set up" follows a remote saved or removed here at once.
        if (id === 'memory_remote') await readSavedRemote();
      },
    }),
  ];
}
