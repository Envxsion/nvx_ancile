/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: fact-check judges, web search and the tools that
 *           |  use it
 *  Ref      |  FC4 Â· WB2a Â· WB3 Â· FW3 Â· TR3 Â· SI1 Â· moved out of
 *           |  main.ts unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the one search layer that fact-check, chat, flows,
 *           |  MCP and the Cockpit share, register its tools and the
 *           |  flow nodes' tools, say whether a fact-check may use the
 *           |  web, and set the triage that sorts claims.
 *  How      |  A private notebook never searches, except a fact-check
 *           |  lookup Settings allows; a scope can refuse web.search
 *           |  too. Model web routes keep their daily cap and SearXNG
 *           |  is tried by the layer first.
 *  Note     |  Whether the web is stricter is read from the current
 *           |  permission preset each time, never copied.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import type { ClaudeCodeAssembly } from '../claudecode';
import type { AncileConfig } from '../config/load';
import { CREDENTIALS } from '../credentials/routes';
import { decisionTriage } from '../decisions/ask';
import type { DecisionRouter } from '../decisions/router';
import { WebRecorder } from '../diagnostics/web-record';
import type { loadEnv } from '../env';
import type { PgEventBus } from '../events/bus';
import { PgVerdictCacheStore, VerdictCache } from '../factcheck/cache';
import type { startFactcheck } from '../factcheck/handler';
import { canonicalFamily, familyFromModelId, JudgeSlots } from '../factcheck/steps';
import { DECISION_TRIAGE_TIERS, fromDecisions, setTriageProvider } from '../factcheck/triage';
import { webAvailability, webPolicy } from '../factcheck/web';
import { webSearchChain } from '../factcheck/web-models';
import { flowTools } from '../flows/tools';
import type { FlowsService } from '../flows/turn';
import { flowToolDeps } from '../flows/wire';
import type { Counters } from '../free/allowances';
import type { ModelRegistry } from '../gateway/registry';
import type { JobModels } from '../jobs/store';
import type { KnowledgeClient } from '../knowledge/client';
import type { MemoryService } from '../memory/service';
import type { FilesNotebookRepo } from '../notes/files-repo';
import type { PrivacyPolicies } from '../privacy/policy';
import { checkToolCall, type ScopeResolver } from '../scopes';
import { keepsLocal } from '../scopes/combine';
import { layerFactcheckWeb } from '../search/factcheck';
import { EngineHealth } from '../search/health';
import { SearchLayer, searchFreeDeps } from '../search/layer';
import { Quotas } from '../search/quota';
import { PgReliabilityStore, Reliability } from '../search/reliability';
import { SearchSettingsStore } from '../search/settings';
import { searchTools } from '../search/tools';
import type { EnvFirstSecretStore } from '../secrets';
import type { PgSettings } from '../settings';
import { overrideFor, type ToolRegistry } from '../tools/registry';
import type { PgCallLedger } from '../usage/ledger';

export async function wireFactcheckAndSearch(d: {
  registry: ModelRegistry;
  claudeCode: ClaudeCodeAssembly;
  dataDir: string;
  secrets: EnvFirstSecretStore;
  settings: PgSettings;
  config: AncileConfig;
  callLedger: PgCallLedger;
  jobModels: JobModels;
  env: ReturnType<typeof loadEnv>;
  VERSION: string;
  scopes: ScopeResolver;
  privacy: PrivacyPolicies;
  events: PgEventBus;
  sql: Sql;
  freeCounters: Counters;
  kn: KnowledgeClient;
  tools: ToolRegistry;
  memory: MemoryService;
  notebooks: FilesNotebookRepo;
  flows: FlowsService;
  presetNow: () => string;
  decisions: DecisionRouter;
}) {
  const {
    registry,
    claudeCode,
    dataDir,
    secrets,
    settings,
    config,
    callLedger,
    jobModels,
    env,
    VERSION,
    scopes,
    privacy,
    events,
    sql,
    freeCounters,
    kn,
    tools,
    memory,
    notebooks,
    flows,
    presetNow,
    decisions,
  } = d;
  // One name per family (Claude Code's `claude` is the Anthropic API's `anthropic`), so a judge is told apart from the writer's family whatever the spelling.
  const familyOf = (id: string | null) =>
    id ? (canonicalFamily(registry.get(id)?.family) ?? familyFromModelId(id)) : null;
  // Every fact-check shares these: at most "fact-check judges at once" Claude Code sessions (Settings â†’ Claude Code).
  const factcheckJudges = new JudgeSlots(async () => (await claudeCode.service.settings()).factcheck_judges);
  // Fact-checks on the web (FC4): the notebook's setting, this check's allow, and the scope's keep-local rules.
  // SearXNG when SEARXNG_URL is set; else a small web search through a key you already have, within a daily cap.
  const webRecorder = new WebRecorder(dataDir);
  // WB2a: the model routes keep their daily cap; SearXNG (SEARXNG_URL, or Settings) is the search layer's now.
  const modelWebSearch = webSearchChain({
    recorder: webRecorder,
    models: () => registry.readyChat(),
    secret: (name) => secrets.get(name),
    settings,
    capUsd: () => config.factcheck?.web_daily_cap_usd ?? 0.25,
    ledger: callLedger,
    searxng: null,
    // SK1: the model route the person chose to try first for web lookups.
    pinned: () => jobModels.route('web'),
  });
  // WB2a: Ancile's own search layer (search/layer.ts), one for fact check, chat, flows, MCP and the Cockpit.
  const searchSettings = new SearchSettingsStore(settings, env.SEARXNG_URL);
  await searchSettings.load();
  const searchLayer = new SearchLayer({
    version: VERSION,
    settings: searchSettings,
    keyOf: (id) => secrets.get(CREDENTIALS[id].secret),
    // A private notebook never searches, except a fact-check lookup Settings â€º Private notebooks allowed
    // (the gate's own leaveOk rule, decided before the layer is asked); a scope can refuse web.search too.
    privacy: async ({ notebookId, threadId }, leaveOk) => {
      if (!notebookId && !threadId) return { private: false, allowed: true };
      const scope = await scopes.effective({ threadId, notebookId }).catch(() => null);
      if (!scope)
        return {
          private: true,
          allowed: false,
          reason: 'Its notebook could not be read, so the web was not searched.',
        };
      if (scope.private) {
        const ok = leaveOk === true && (await privacy.allows('factcheck_web', { notebookId, threadId }));
        return { private: true, allowed: ok };
      }
      if (keepsLocal(scope)) return { private: true, allowed: false };
      const check = checkToolCall(scope, { action: 'web.search', resource: 'web:search/query' });
      return check.ok
        ? { private: false, allowed: true }
        : { private: false, allowed: false, reason: `The web was not searched: ${check.reason}.` };
    },
    health: new EngineHealth({
      settings,
      publish: (topic, p) => void events.publishMessage(topic, p as never).catch(() => undefined),
    }),
    reliability: new Reliability(new PgReliabilityStore(sql), {
      publish: (p) => void events.publishMessage('search.reliability.changed', p).catch(() => undefined),
    }),
    quotas: new Quotas(freeCounters, settings),
    ...searchFreeDeps(kn, settings), // WB3: free web search (DDGS in Knowledge) and the rotation's memory
    // The rotation's second step: a model's own web search, within fact check's daily web cap.
    modelSearch: async (query, signal) => {
      const hits = await modelWebSearch.search(query, signal).catch(() => null);
      const via = hits?.[0]?.via;
      if (!hits?.length) return null;
      return {
        results: hits.map((h) => ({ url: h.url, title: h.title, snippet: h.snippet, type: 'page' as const })),
        costUsd: via?.cost_usd ?? 0,
        label: `Searched with ${via?.label ?? 'a model'}`,
      };
    },
    // A paid engine's query, in Usage as `web` with its cost (a model's search is recorded by its route).
    spent: (engine, usd) =>
      void callLedger
        .record({
          purpose: 'web',
          engine: 'gateway',
          modelId: `search:${engine}`,
          provider: engine,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          costUsd: usd,
          at: new Date(),
        })
        .catch(() => undefined),
  });
  for (const t of searchTools(searchLayer)) tools.register(t, overrideFor(config.tools?.tools, t.action));
  // FW3: the tools the new flow nodes call (http_request, notify_send, memory_propose, memory_search, notebook_search, sql_query).
  for (const t of flowTools(
    flowToolDeps({
      userAgent: () => searchLayer.userAgent(),
      proxy: () => searchSettings.now().proxy_url,
      publish: (e) => events.publish(e),
      effectiveScope: (s) =>
        s?.notebookId || s?.threadId
          ? scopes.effective({ notebookId: s?.notebookId ?? null, threadId: s?.threadId ?? null })
          : Promise.resolve(null),
      keepsLocal,
      consider: (c, o) => memory.consider(c, o),
      notebook: async (id) => {
        const n = await notebooks.get(id);
        return n ? { id: n.id, slug: n.slug, title: n.title } : null;
      },
      searchMemory: async (q, limit) => (await memory.search(q, limit)).items,
      passages: (q) => flows.retrievePassages({ ...q, strict: true }),
      secret: (name) => secrets.get(name),
    }),
  ))
    tools.register(t, overrideFor(config.tools?.tools, t.action));
  const factcheckWeb = layerFactcheckWeb({ layer: searchLayer, models: modelWebSearch });
  const webFor: NonNullable<Parameters<typeof startFactcheck>[0]['webFor']> = async (a) =>
    webPolicy({
      ...(await webAvailability(factcheckWeb)),
      scope: await scopes.effective({ threadId: a.threadId }).catch(() => null),
      // On unless the notebook switched it off (config/factcheck.yaml web_search is the default).
      notebookWeb: a.notebookId
        ? ((await notebooks.get(a.notebookId))?.check_on_web ?? true)
        : config.factcheck?.web_search !== false,
      requested: a.requested,
      strict: presetNow() === 'careful',
      privateWeb: await privacy.allows('factcheck_web', { notebookId: a.notebookId, threadId: a.threadId }),
    });
  // The decision layer sorts claims into obvious, ordinary and careful; a miss is `rules`, so the rules decide and nothing blocks.
  setTriageProvider(
    fromDecisions((ctx) =>
      decisionTriage(decisions, {
        tiers: DECISION_TRIAGE_TIERS,
        fallbackTier: 'rules',
        ctx: { notebookId: ctx.notebookId ?? null, threadId: ctx.threadId ?? null },
      }),
    ),
  );
  // Mission-critical and verdict sharing are notebook settings (TR3, SI1).
  const verdictCache = new VerdictCache(new PgVerdictCacheStore(sql), privacy);
  const notebookFlags = async (id: string | null) => {
    const nb = id ? await notebooks.get(id) : undefined;
    return { critical: nb?.critical === true, sharing: nb?.share_checks === true };
  };
  return {
    familyOf,
    factcheckJudges,
    webRecorder,
    modelWebSearch,
    searchSettings,
    searchLayer,
    factcheckWeb,
    webFor,
    verdictCache,
    notebookFlags,
  };
}
