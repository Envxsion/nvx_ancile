/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the model watch and the free catalogue
 *  Ref      |  FR1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the model watch and the free catalogue together,
 *           |  so main.ts holds one call and the
 *           |  catalogue runs on the watch's own scheduler.
 *  How      |  The catalogue reads what the app already knows: the
 *           |  model watch's rows (a provider's own list and price),
 *           |  the models on this computer (registry, the localness
 *           |  rule) and the plans the fabric lists as ready. The
 *           |  watch is built as it was; it gains one daily job.
 *  Note     |  Moved out of main.ts: the model watch's construction
 *           |  (and its drift hook) unchanged but for `daily`.
 * ------------------------------------------------------------------
 */

import type { FabricSource } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { isLocalModel } from '../engines/local';
import { FreeCatalogue } from '../free/catalogue';
import { PgFreeStore } from '../free/store';
import { sendGuardActive } from '../gateway/e2e-guard';
import type { Gateway } from '../gateway/gateway';
import type { ModelRegistry } from '../gateway/registry';
import { freeCatalogueJob } from '../models/watch/catalogue';
import type { JsonGetter } from '../models/watch/listers';
import { ModelWatch, type ModelWatchDeps } from '../models/watch/service';
import { PgWatchStore } from '../models/watch/store';
import { gatewayTestCall } from '../models/watch/testcall';
import type { SecretStore } from '../secrets';
import type { SettingsStore } from '../settings';
import type { SignalService } from '../signals/service';
import { drift as signalDrift } from '../signals/writers';
import { freeRouting } from './fr1b';

export interface WatchWithFree {
  registry: ModelRegistry;
  sql: Sql;
  settings: SettingsStore;
  secrets: SecretStore;
  gateway: Gateway;
  events: { publish: NonNullable<ModelWatchDeps['publish']> };
  /** `prices_as_of` from models.yaml. */
  config: { models?: { prices_as_of?: string | undefined } | null | undefined };
  /** Read late: the signal layer and the fabric are built after the watch. */
  signals: () => SignalService | null;
  fabric: () => { snapshot(): Promise<{ sources: readonly FabricSource[] }> } | null;
  /** Tests give the one network call and the clock; the app gives neither. */
  get?: JsonGetter;
  now?: () => number;
}

/** The ModelWatch (MD4, MD5) and the FreeCatalogue it checks once a day (FR1). */
export function watchWithFreeCatalogue(a: WatchWithFree): {
  modelWatch: ModelWatch;
  freeCatalogue: FreeCatalogue;
  /** FR1b: what routing reads of the catalogue (wiring/fr1b.ts). */
  freeRoute: ReturnType<typeof freeRouting>;
} {
  const store = new PgWatchStore(a.sql);
  const freeCatalogue = new FreeCatalogue({
    store: new PgFreeStore(a.sql),
    settings: a.settings,
    ...(a.get && { get: a.get }),
    ...(a.now && { now: a.now }),
    // A provider's own list and price decide over the registry (the watch has read it with the person's key).
    watchRows: () => store.rows(),
    localModels: async () =>
      a.registry
        .info()
        .filter(
          (m) =>
            m.local === true &&
            // The offline test model (dev stack) is not a model to count on.
            m.provider !== 'fake' &&
            !m.alias_of &&
            m.status === 'ready' &&
            !m.capabilities.includes('embeddings') &&
            !m.capabilities.includes('rerank'),
        )
        .map((m) => ({ id: m.id, name: m.display_name, context_window: m.context_window })),
    plans: async () =>
      ((await a.fabric()?.snapshot())?.sources ?? [])
        .filter((s) => s.kind === 'plan' && (s.health === 'ready' || s.health === 'degraded'))
        .map((s) => ({ id: s.id, name: s.name, provider: s.families[0] ?? s.payer ?? s.id })),
    // TODO(phase-5): TV1 gives each model a score on the person's own work; until then there is none to show.
    ownScore: () => null,
    // The test profile (pnpm start:e2e) and a live run reach no real service: the check stays quiet there too.
    blocked: sendGuardActive,
  });
  const modelWatch = new ModelWatch({
    registry: a.registry,
    store,
    settings: a.settings,
    secrets: a.secrets,
    testCall: gatewayTestCall(a.gateway),
    publish: (e) => a.events.publish(e),
    bundledPricesDate: a.config.models?.prices_as_of ?? null,
    // IL1a: a model that changed under its id (window or abilities) starts its record again.
    onChanges: (changes) => {
      const s = a.signals();
      if (s) signalDrift(s)(changes);
    },
    daily: freeCatalogueJob(freeCatalogue),
    ...(a.get && { get: a.get }),
    ...(a.now && { now: a.now }),
  });
  const freeRoute = freeRouting({
    catalogue: freeCatalogue,
    settings: a.settings,
    isLocal: isLocalModel,
    ...(a.now && { now: a.now }),
  });
  return { modelWatch, freeCatalogue, freeRoute };
}
