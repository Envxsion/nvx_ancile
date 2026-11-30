/**
 * ------------------------------------------------------------------
 *  Title    |  Settings store
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Typed key/value settings that belong to the install, not
 *           |  to a YAML file a person edits: onboarding state, the
 *           |  permission preset, models switched on by a key test.
 *  How      |  core.settings in Postgres; MemorySettings for tests.
 *  Note     |  Setting null or undefined clears the key: the column is
 *           |  NOT NULL, and every caller that writes null means "unset".
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';

export interface SettingsStore {
  get<T>(key: string): Promise<T | undefined>;
  /** null or undefined removes the key, so get() answers undefined. */
  set(key: string, value: unknown): Promise<void>;
}

export class MemorySettings implements SettingsStore {
  private m = new Map<string, unknown>();
  async get<T>(key: string) {
    return this.m.get(key) as T | undefined;
  }
  async set(key: string, value: unknown) {
    if (value === null || value === undefined) this.m.delete(key);
    else this.m.set(key, structuredClone(value));
  }
}

export class PgSettings implements SettingsStore {
  constructor(private readonly sql: Sql) {}

  async get<T>(key: string): Promise<T | undefined> {
    const rows = await this.sql<{ value: T }[]>`select value from core.settings where key = ${key}`;
    return rows[0]?.value;
  }

  async set(key: string, value: unknown): Promise<void> {
    await this.setIn(this.sql, key, value);
  }

  /** The same write inside a transaction the caller owns (a change and its bus message commit together). */
  async setIn(tx: Sql, key: string, value: unknown): Promise<void> {
    if (value === null || value === undefined) {
      await tx`delete from core.settings where key = ${key}`;
      return;
    }
    const json = tx.json(value as never);
    await tx`
      insert into core.settings (key, value) values (${key}, ${json})
      on conflict (key) do update set value = excluded.value, updated_at = now()`;
  }
}

export const SETTING = {
  setupComplete: 'setup.complete',
  /** true: the coding lab formats the files a run edited (lab/format.ts). Off when absent. */
  labFormat: 'lab.format',
  preset: 'permissions.preset',
  /** { [modelId]: boolean } overrides on top of config/models.yaml */
  modelEnabled: 'models.enabled',
  /** { [modelId]: boolean }: models of a keyed provider you chose to show or hide beyond its starter three (MD2). */
  modelShown: 'models.shown',
  /** { [modelId]: hue } chip colours chosen for config models (added models keep theirs inline). */
  modelHue: 'models.hue',
  /** { [modelId]: tier } tiers chosen in Admin → Models; the rest are worked out (TR2). */
  modelTier: 'models.tier',
  /**
   * { [family]: false } keeps what varies (date, ranked memory, notes, answer instructions) in the
   * system prompt for that model family, as before CA2. Absent or true: it goes at the end of the
   * request. Read per turn; the Flow lab's evals set it (docs/prompt-caching.md).
   */
  endContext: 'cache.end_context',
  /** auto_confident | propose_all | off; read by memory capture (Phase 4). */
  memoryCapture: 'memory.capture',
  /** The mode memory capture goes back to when it is switched on again (Admin → Automations). */
  memoryCaptureLastOn: 'memory.capture.last_on',
  /** true (or absent): memory learns from things said in passing. false: only what is asked or corrected. */
  memoryPassive: 'memory.passive',
  memoryBatch: 'memory.batch',
  /** The mention ledger for passive memory (memory/passive.ts): what was said, how often, where. */
  memoryPassiveLedger: 'memory.passive.ledger',
  /** Free text from onboarding, written into memory when Phase 4 lands. */
  memoryAbout: 'memory.about',
  /** Models you added in Settings → Models: ModelConfig[] (DESIGN §16.7). */
  customModels: 'models.custom',
  /** PV5: { [canonicalModel]: modelId }: the route you pinned for a model (setup/model-lists.ts). */
  routePins: 'models.route_pins',
  /** { [taskClass]: modelId[] } chains saved in Admin → Routing; they win over config/routing.yaml. */
  routingChains: 'routing.chains',
  /** { [lineId]: LineState }: follow, current, previous and pending per model line (models/watch/linebook.ts). */
  modelLines: 'models.lines',
  /** Ids of models added from the model watch (they are stored with the added models). */
  watchAdded: 'models.watch_added',
  /** { [modelId]: { reason, at } }: models a provider refused for good on a test call (F3c). */
  modelUnavailable: 'models.unavailable',
  /** { [modelId]: iso }: models tried with one token, whatever the answer, so none is tried twice (F3c, lineup upgrade). */
  modelTested: 'models.tested',
  /** The lineup version the upgrade step last ran for (models/watch/service.ts upgradeLineup). */
  lineupVersion: 'models.lineup_version',
  /** { [provider]: ProviderCheckState }: how the last check of each provider went. */
  watchChecks: 'models.watch.checks',
  /** { openrouter_prices: boolean }: the model watch's own settings. */
  watchSettings: 'models.watch.settings',
  /** ModelDefaults: the effort and thinking a thread gets when it chose none (Models › Defaults and routing). */
  modelDefaults: 'models.defaults',
  /** ClaudeCodeSettings: Settings → Claude Code (docs/claude-code.md). */
  claudeCode: 'claude_code',
  /** { tokens, at }: the input of the latest Claude Code first turn that loaded the whole setup (lean comparison). */
  claudeCodeFullFirstTurn: 'claude_code.full_first_turn',
  /** { model_id, local_model_id }: the embedding model for meaning search, and the one private notebooks use (SR4). */
  embeddingConfig: 'embedding.config',
  /** iso: when this version of Recently deleted first ran. Items deleted before it count from here (trash/service.ts). */
  trashSince: 'trash.since',
  /** StorageLimits: how many GB Recently deleted and earlier source versions may keep (Settings → Storage). */
  storageLimits: 'storage.limits',
  /** HistoryLimits: the one history limit and the per-kind ones (HI1). Absent: derived from storageLimits. */
  historyLimits: 'history.limits',
  /** string[]: `kind|object|version` of versions kept forever (HI1). */
  historyKeeps: 'history.keeps',
  /** string[]: versions found lost (content gone, entry kept) (HI1). */
  historyLost: 'history.lost',
  /** The tidy-up in progress, written before anything is removed (HI1). */
  historyPurge: 'history.purge',
  /** { at, bytes }[]: daily size samples for the forecast (HI1). */
  historySamples: 'history.samples',
  /** FreeCheckState: how the last check of the free catalogue went (free/catalogue.ts, FR1). */
  freeCheck: 'free.catalogue.check',
  /** FreeSettings: the person's switch for the free catalogue's daily check (FR1). */
  freeSettings: 'free.catalogue.settings',
  /** The last hundred answers a free offer wrote, with the terms it read then: the Why panel's line (free/answers.ts, FR1b). */
  freeAnswers: 'free.answers',
} as const;
