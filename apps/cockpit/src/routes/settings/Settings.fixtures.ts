/**
 * ------------------------------------------------------------------
 *  Title    |  Fixtures for the Settings stories (ST1b)
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  cockpit (gallery only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  What Core says to the five groups ST1b builds and to
 *           |  Health: the values behind the held rows, and what the
 *           |  summaries in the essentials read. A story declares
 *           |  them with declareCore(); a call nobody declares fails
 *           |  the cell, so a panel can never be drawn on air.
 *  How      |  Fixtures that have a contract go through fixture(), so
 *           |  they cannot drift from what Core sends. Only
 *           |  *.stories.tsx files may import the gallery, so this
 *           |  file takes what it needs as an argument.
 * ------------------------------------------------------------------
 */

import {
  CredentialList,
  DecisionSettings,
  JobsStatus,
  PrivacySettings,
  StorageReport,
  SystemHealth,
} from '@nvx/contracts';
import { RestoreTestStatus } from '@nvx/contracts/recovery';
import type { z } from 'zod';
import { report as freeReport } from '../../free/free.fixtures';

/** A fixture checked against the contract's own schema, so it cannot drift from what Core sends. */
function fixture<T>(schema: z.ZodType<T>, value: unknown): T {
  return schema.parse(value);
}

/** What a story's context offers these fixtures (the gallery's StoryCtx has more). */
interface Declares {
  api: (method: string, path: string, reply: unknown, status?: number) => void;
}

const GB = 1024 ** 3;

/** SK1: how the five background jobs read in a story. */
export type JobsCase = 'auto' | 'evidence' | 'chosen' | 'fell_back' | 'none' | 'locked';

/** What GET /models/jobs says, checked against the contract. */
export function jobs(kind: JobsCase = 'auto') {
  const haiku = { id: 'anthropic/haiku-4-5', name: 'Haiku 4.5', tier: 'small' as const };
  const model = (m: { id: string; name: string; tier: 'small' | 'standard' | 'frontier' }) => ({
    kind: 'model' as const,
    ...m,
    ready: true,
  });
  const models = [
    model({ id: 'anthropic/opus-5-5', name: 'Opus 5.5', tier: 'frontier' }),
    model({ id: 'anthropic/sonnet-5-5', name: 'Sonnet 5.5', tier: 'standard' }),
    model(haiku),
  ];
  const none = kind === 'none';
  const use = (line: string, extra: object = {}) => ({
    id: none ? null : haiku.id,
    name: none ? null : haiku.name,
    tier: none ? null : haiku.tier,
    line: none ? 'No model is ready. Add a key in Models, then this job runs.' : line,
    evidence: null,
    fell_back: false,
    ...extra,
  });
  const aim = (what: string) => `Automatic aims at ${what}. Right now: Haiku 4.5, a small model.`;
  const evidence =
    kind === 'evidence' ? 'Chosen because it passed 94% of checks on fact checks (31 answers).' : null;
  const rows = [
    {
      id: 'search',
      value: 'auto',
      use: use(aim('a fast, cheap model that can draw cards')),
      locked_by: null,
    },
    {
      id: 'factcheck',
      value: kind === 'chosen' ? 'tier:best' : 'auto',
      use:
        kind === 'chosen'
          ? use('You chose frontier models. Right now: Opus 5.5, a frontier model.', {
              id: models[0]?.id,
              name: 'Opus 5.5',
              tier: 'frontier',
            })
          : use(aim('a standard model from another family than the writer'), { evidence }),
      locked_by: kind === 'locked' ? 'the team owner' : null,
    },
    {
      id: 'titles',
      value: 'auto',
      use: none
        ? use('')
        : {
            id: null,
            name: null,
            tier: null,
            line: 'Automatic names a thread from the first words of your message. No model is called.',
            evidence: null,
            fell_back: false,
          },
      locked_by: null,
    },
    {
      id: 'memory',
      value: kind === 'fell_back' ? 'model:anthropic/retired' : 'auto',
      use:
        kind === 'fell_back'
          ? use('Retired is not ready, so Automatic is used until it is: Haiku 4.5, a small model.', {
              fell_back: true,
            })
          : use(aim('a small model')),
      locked_by: null,
    },
    {
      id: 'triage',
      value: 'auto',
      use: {
        id: null,
        name: null,
        tier: null,
        line: 'Automatic uses free allowances first, then the cheapest route that suits each task.',
        evidence: null,
        fell_back: false,
      },
      locked_by: null,
    },
    {
      id: 'web',
      value: 'auto',
      use: {
        id: null,
        name: null,
        tier: null,
        line: 'Automatic asks your search layer first, then the cheapest ready model route.',
        evidence: null,
        fell_back: false,
      },
      locked_by: null,
    },
  ];
  const routes = (ids: [string, string][]) =>
    ids.map(([id, name]) => ({ kind: 'route' as const, id, name, tier: null, ready: true }));
  return fixture(JobsStatus, {
    jobs: rows,
    options: {
      search: none ? [] : models,
      factcheck: none ? [] : models,
      titles: none ? [] : models,
      memory: none ? [] : models,
      triage: routes([
        ['cf_clef_flash', 'Clef-flash'],
        ['jev_openrouter', 'Jev through OpenRouter'],
      ]),
      web: routes([
        ['google', 'Gemini with Google Search'],
        ['openrouter', 'OpenRouter web search'],
      ]),
    },
  });
}

export interface CoreOpts {
  /** A service is down on the Health page. */
  dark?: boolean;
  /** An Anthropic key is set. */
  keys?: boolean;
  /** SK1: what the background jobs say (default: Automatic, no evidence). */
  jobs?: JobsCase;
}

export const credentials = (keys: boolean) =>
  fixture(CredentialList, {
    items: [
      ['anthropic', keys],
      ['openai', keys],
      ['google', false],
      ['github', false],
    ].map(([id, set]) => ({
      id,
      set,
      last4: set ? '4f2c' : null,
      source: set ? 'saved' : null,
      env_var: `${String(id).toUpperCase()}_API_KEY`,
      check: 'provider',
      available: true,
      unavailable_reason: null,
    })),
  });

export const storage = () =>
  fixture(StorageReport, {
    limits: { recently_deleted_gb: 2, earlier_versions_gb: 2 },
    sections: [
      { id: 'threads', bytes: 0.4 * GB },
      { id: 'sources', bytes: 1.1 * GB },
      { id: 'earlier_versions', bytes: 0.2 * GB },
      { id: 'recently_deleted', bytes: 0.05 * GB },
      { id: 'logs', bytes: 0.1 * GB },
      { id: 'backups', bytes: 0.3 * GB },
    ].map((s) => ({ ...s, bytes: Math.round(s.bytes) })),
    recently_deleted: {
      limit_bytes: 2 * GB,
      used_bytes: Math.round(0.05 * GB),
      over_bytes: 0,
      held_bytes: 0,
      held_versions: 0,
    },
    earlier_versions: {
      limit_bytes: 2 * GB,
      used_bytes: Math.round(0.2 * GB),
      over_bytes: 0,
      held_bytes: 0,
      held_versions: 0,
    },
    knowledge: 'ok',
    retention_days: 30,
  });

export const health = (dark: boolean) =>
  fixture(SystemHealth, {
    restart_adapter: 'process',
    interval_s: 15,
    restart_after: 3,
    services: [
      ['postgres', 'ok', 4],
      ['knowledge', dark ? 'down' : 'ok', dark ? null : 38],
      ['controller', 'ok', 12],
      ['agent', 'ok', 21],
      ['disk', 'ok', 2],
    ].map(([service, status, latency]) => ({
      service,
      status,
      consecutive_failures: status === 'down' ? 4 : 0,
      last_ok_at: status === 'down' ? '2026-10-22T02:41:00.000Z' : '2026-10-22T02:59:30.000Z',
      last_error: status === 'down' ? 'Connection refused on port 7703' : null,
      needs_attention: status === 'down',
      remediation:
        status === 'down'
          ? 'Restart Knowledge. If it stays down, check the Knowledge log for a Python error.'
          : null,
      restarts: status === 'down' ? ['2026-10-22T02:50:00.000Z'] : [],
      latency_ms: latency,
      restartable: true,
    })),
  });

const PRIVACY_ROWS = [
  ['decisions_off_machine', 'Hosted helper models', 'Routing and checks may use a hosted helper.', false],
  ['passive_memory', 'Passive memory', 'Memory may learn from things said in passing.', false],
  ['verdict_cache_global', 'Shared fact-check verdicts', 'Verdicts may be reused in other notebooks.', false],
  ['factcheck_web', 'Fact-check on the web', 'A claim may be looked up on the web.', false],
  ['signals_shared', 'Share what NVX Ancile learns', 'Records learned here may count elsewhere.', false],
  ['cloud_models', 'Cloud models', 'Prompts go to a provider.', true],
  ['claude_code', 'Claude Code', 'Prompts go through Claude Code.', true],
] as const;

export const privacy = () =>
  fixture(PrivacySettings, {
    policy: {},
    rows: PRIVACY_ROWS.map(([id, label, description, locked]) => ({
      id,
      label,
      description,
      detail: description,
      allowed_in_private: false,
      locked,
      local_available: false,
    })),
  });

/**
 * The values behind the held rows and the summaries in the essentials, as Core would answer them in a
 * fresh install. A story overrides any of them by declaring the same call after this.
 */
export function declareCore(c: Declares, o: CoreOpts = {}): void {
  c.api('GET', '/memory/settings', { capture: 'auto_confident', passive: true });
  c.api('GET', '/knowledge/ocr', {
    enabled: false,
    language: 'en',
    installed: { rapidocr: true, tesseract: false },
  });
  c.api('GET', '/permissions/preset', { preset: 'balanced' });
  c.api('GET', '/telemetry', { consent: 'declined', endpoint: true, queued: 0, last_sent_at: null });
  c.api('GET', '/lab/settings', { format_on_edit: false });
  c.api('GET', '/routing/credit-first', { spend_credit_first: false, last_days: 5 });
  c.api('GET', '/models/defaults', { effort: null, thinking: false });
  c.api('GET', '/models/jobs', jobs(o.jobs));
  c.api('GET', '/system/desktop', {
    close: 'ask',
    hidden: false,
    warming: [],
    last_update: null,
    pro: false,
  });
  c.api('GET', '/system/updates', { channel: 'stable' });
  c.api('GET', '/credentials', credentials(o.keys !== false));
  c.api('GET', '/storage', storage());
  // DR1: Settings › Storage and history › Backups.
  c.api('GET', '/system/backups', { items: [], folder: 'the backups folder' });
  c.api(
    'GET',
    '/system/backup-test',
    fixture(RestoreTestStatus, {
      last: null,
      running: false,
      paused: null,
      newest_backup: null,
      next_due: null,
    }),
  );
  c.api('GET', '/tools', { items: [] });
  c.api('GET', '/automations', { items: [] });
  // The groups that read these on the way in find an install with none: no free model listed, no learned skill,
  // no code server set up, no export or import running or made.
  c.api('GET', '/free/offers', freeReport([]));
  c.api('GET', '/skills', { skills: [], cap: 30 });
  c.api('GET', '/code/servers', { servers: [] });
  c.api('GET', '/portability/jobs', { items: [] });
  c.api('GET', '/portability/exports', { folder: 'the exports folder', items: [] });
  c.api('GET', '/system/health', health(o.dark === true));
  c.api('GET', '/privacy/policy', privacy());
  const decisions = {
    settings: DecisionSettings.parse({}),
    routes: [],
    meters: [],
    recent: [],
    local_available: false,
  };
  c.api('GET', '/decisions', decisions);
  c.api('GET', '/providers', { items: [] });
  // IL1a: What NVX Ancile has learned, on a fresh install (nothing yet).
  c.api('GET', '/signals', {
    records: [],
    min_sample: 20,
    half_life_days: 30,
    daily_cap: 8,
    private_shared: false,
    explored_today: 0,
    explore_cap: 20,
  });
  // RF1a: Value by model, on a fresh install (nothing yet).
  c.api('GET', '/efficiency/value-map', {
    task: 'chat.default',
    length: 'short',
    lengths: [],
    dots: [],
    days: 90,
    min_tasks: 10,
    excluded: 0,
    private_only: false,
  });
  // The harness presses controls in the helper-models panel; saving answers with what it was sent.
  c.api('PUT', '/decisions/settings', decisions);
  c.api('GET', '/mcp/servers', { items: [] });
  c.api('GET', '/mcp/demand', {
    active: false,
    reason: null,
    cap: 30,
    budget_bytes: 24000,
    max_loaded: 40,
    default_max_loaded: 40,
    default_cap: 30,
    default_budget_bytes: 24000,
    connector_tools: 0,
    connector_bytes: 0,
    always_on_tools: 0,
    connectors: [],
  });
  c.api('GET', '/mcp/clients', { items: [] });
  c.api('GET', '/mcp/server', { url: 'http://127.0.0.1:7700/mcp', tools: [] });
  c.api('GET', '/claude-code/mcp-servers', { items: [] });
  c.api('GET', '/permissions/decisions', { items: [] });
  c.api('GET', '/grants', { items: [] });
  // What the summary of what leaves this computer reads.
  c.api('GET', '/knowledge/embeddings/config', {
    model_id: 'fastembed/bge-small-en',
    name: 'BGE small (this computer)',
    local_model_id: 'fastembed/bge-small-en',
    local_name: 'BGE small (this computer)',
    remote_unlocked: false,
    options: [
      {
        model_id: 'fastembed/bge-small-en',
        name: 'BGE small (this computer)',
        provider: 'fastembed',
        local: true,
        installed: true,
        multilingual: false,
        dim: 384,
        locked: false,
        note: null,
      },
    ],
  });
  c.api('GET', '/factcheck/web', {
    ready: false,
    via: null,
    reason: 'none',
    spent_today_usd: 0,
    cap_usd: 1,
    routes: [],
  });
  c.api('GET', '/models/watch', {
    providers: [],
    lines: [],
    models: [],
    changes: [],
    bundled_prices_date: null,
    openrouter_prices: true,
  });
  // The pieces the power views open.
  c.api('GET', '/memory/files', { items: [], head: '0000000' });
  c.api('GET', '/trash', { items: [], retention_days: 30, limit_gb: 2, unavailable: [] });
  c.api('GET', '/system/update-offer', { offer: null });
  c.api('GET', '/system/diagnostics', { items: [] });
  // SB14: the Coming up list on Automations, an empty week as in a fresh install.
  c.api('GET', '/schedule/coming-up', {
    zone: 'Australia/Melbourne',
    from: '2026-11-02T00:00:00.000Z',
    until: '2026-11-09T00:00:00.000Z',
    items: [],
    unknown: [],
  });
}
