/**
 * ------------------------------------------------------------------
 *  Title    |  Fixtures: the free catalogue
 *  Ref      |  FR1 · contracts/free.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Plain data for the stories and the tests: a report with
 *           |  the usual offers, and builders for each state (paused,
 *           |  quarantined, a cloaked model, waiting for a second
 *           |  source, no longer listed).
 *  Note     |  Hand-made from the contract. Nothing was fetched.
 * ------------------------------------------------------------------
 */

import {
  type FreeCatalogueReport,
  type FreeOfferView,
  type FreeSettings,
  NO_END,
  NO_LIMITS,
} from '@nvx/contracts';

/** The day the fixtures are "now" (dates read against it, so they never drift). */
export const NOW = Date.parse('2026-11-22T00:30:00.000Z');
export const AT = '2026-11-22T00:30:00.000Z';

export const offer = (over: Partial<FreeOfferView> = {}): FreeOfferView => ({
  id: 'openrouter/meta-llama/llama-3.3-70b-instruct:free',
  kind: 'model',
  provider: 'openrouter',
  provider_name: 'OpenRouter',
  model: 'meta-llama/llama-3.3-70b-instruct:free',
  name: 'Meta: Llama 3.3 70B Instruct (free)',
  limits: { ...NO_LIMITS, requests_per_minute: 20, requests_per_day: 50, note: '1,000 a day after $10.' },
  context_window: 65_536,
  data_terms: 'unknown',
  terms_source: 'https://openrouter.ai/docs/features/privacy-and-logging',
  terms_read: '2026-10-20',
  terms_note: 'Each serving provider has its own policy.',
  source_url: 'https://openrouter.ai/meta-llama/llama-3.3-70b-instruct:free',
  source_read: '2026-11-22',
  first_seen: '2026-11-08T00:30:00.000Z',
  last_seen: AT,
  end: NO_END,
  stealth: false,
  claims: [
    { source: 'openrouter', own: true, seen_at: AT },
    { source: 'models_dev', own: false, seen_at: AT },
  ],
  status: 'usable',
  status_reason: 'The provider’s own answer says it is free.',
  paused_since: null,
  looked_terms: 'unknown',
  looked_limits: null,
  own_score: null,
  here: null,
  ...over,
});

export const groq = (over: Partial<FreeOfferView> = {}) =>
  offer({
    id: 'groq/tier:free-plan',
    kind: 'tier',
    provider: 'groq',
    provider_name: 'Groq',
    model: null,
    name: 'Groq free plan',
    limits: {
      ...NO_LIMITS,
      note: 'Limits are per organisation and per model; the figures are on Groq’s page.',
    },
    context_window: null,
    data_terms: 'kept_30_days',
    terms_source: 'https://console.groq.com/docs/your-data',
    terms_note: 'Logs may be kept up to 30 days for troubleshooting or abuse.',
    source_url: 'https://console.groq.com/docs/rate-limits',
    source_read: '2026-10-20',
    claims: [{ source: 'provider_table', own: true, seen_at: AT }],
    ...over,
  });

export const cloudflare = (over: Partial<FreeOfferView> = {}) =>
  offer({
    id: 'cloudflare/tier:free-plan',
    kind: 'tier',
    provider: 'cloudflare',
    provider_name: 'Cloudflare Workers AI',
    model: null,
    name: 'Workers AI free allocation',
    limits: { ...NO_LIMITS, note: '10,000 neurons a day, resetting at 00:00 UTC.' },
    context_window: null,
    data_terms: 'zero_retention',
    terms_source: 'https://developers.cloudflare.com/workers-ai/platform/data-usage/',
    terms_note: null,
    source_url: 'https://developers.cloudflare.com/workers-ai/platform/pricing/',
    source_read: '2026-10-20',
    claims: [{ source: 'provider_table', own: true, seen_at: AT }],
    ...over,
  });

export const mistral = (over: Partial<FreeOfferView> = {}) =>
  offer({
    id: 'mistral/tier:free-plan',
    kind: 'tier',
    provider: 'mistral',
    provider_name: 'Mistral',
    model: null,
    name: 'Mistral Studio free plan (Experiment)',
    limits: NO_LIMITS,
    context_window: null,
    data_terms: 'may_train',
    terms_source:
      'https://help.mistral.ai/en/articles/347617-do-you-use-my-user-data-to-train-your-artificial-intelligence-models',
    terms_note: 'Studio Free data may be used for model improvement unless you opt out in the console.',
    source_url:
      'https://help.mistral.ai/en/articles/455206-how-can-i-try-the-api-for-free-with-the-experiment-plan',
    source_read: '2026-10-20',
    claims: [{ source: 'provider_table', own: true, seen_at: AT }],
    ...over,
  });

export const local = (over: Partial<FreeOfferView> = {}) =>
  offer({
    id: 'local/ollama/llama3.2',
    kind: 'local',
    provider: 'local',
    provider_name: 'This computer',
    model: 'ollama/llama3.2',
    name: 'Llama 3.2 (this computer)',
    limits: { ...NO_LIMITS, note: 'No limit but this computer’s hardware.' },
    context_window: 131_072,
    data_terms: 'zero_retention',
    terms_source: null,
    terms_read: null,
    terms_note: 'Runs on this computer. Nothing is sent out.',
    source_url: null,
    source_read: null,
    claims: [{ source: 'local', own: true, seen_at: AT }],
    status_reason: 'Runs on this computer.',
    ...over,
  });

export const plan = (over: Partial<FreeOfferView> = {}) =>
  offer({
    id: 'plan/claude.plan',
    kind: 'plan',
    provider: 'anthropic',
    provider_name: 'Claude subscription',
    model: null,
    name: 'Claude subscription',
    limits: { ...NO_LIMITS, note: 'Within your plan’s limits; no extra charge.' },
    context_window: null,
    data_terms: 'unknown',
    terms_source: null,
    terms_read: null,
    terms_note: 'Depends on the plan’s own privacy settings.',
    source_url: null,
    source_read: null,
    claims: [{ source: 'plan', own: true, seen_at: AT }],
    status_reason: 'Included in a plan you already pay for.',
    ...over,
  });

export const paused = () =>
  groq({
    status: 'paused',
    paused_since: AT,
    data_terms: 'may_train',
    looked_terms: 'kept_30_days',
    status_reason:
      'Terms changed from “Kept up to 30 days” to “May train on it”. It stays paused until you look.',
  });

/** FR1b: a usable offer that answered "out of quota" in the middle of a request; it waits for the next check. */
export const marked = () =>
  offer({
    id: 'openrouter/qwen/qwen3-coder:free',
    model: 'qwen/qwen3-coder:free',
    name: 'Qwen: Qwen3 Coder (free)',
    marked: {
      why: 'out_of_quota',
      at: AT,
      until: '2026-11-22T02:30:00.000Z',
      detail: 'The provider answered 429 and said the free quota is used.',
    },
  });

export const quarantined = () =>
  offer({
    id: 'openrouter/shady/claude-sonnet-5-free:free',
    model: 'shady/claude-sonnet-5-free:free',
    name: 'Claude Sonnet 5 (free)',
    status: 'quarantined',
    status_reason:
      'The name looks like Anthropic’s model, but this provider is not Anthropic. It stays out of use.',
  });

export const stealth = () =>
  offer({
    id: 'openrouter/openrouter/horizon-beta',
    model: 'openrouter/horizon-beta',
    name: 'Horizon Beta',
    stealth: true,
    data_terms: 'unknown',
    terms_source: null,
    terms_note: 'A model with no named owner: nothing says who keeps what you send.',
  });

export const endsSoon = () =>
  offer({
    id: 'openrouter/qwen/qwen3-coder:free',
    model: 'qwen/qwen3-coder:free',
    name: 'Qwen: Qwen3 Coder (free)',
    end: { kind: 'known', at: '2026-12-15', note: null },
  });

export const waiting = (over: Partial<FreeOfferView> = {}) =>
  offer({
    id: 'aihubmix/coding-glm-5.1-free',
    provider: 'aihubmix',
    provider_name: 'AiHubMix',
    model: 'coding-glm-5.1-free',
    name: 'Coding GLM 5.1 (free)',
    limits: NO_LIMITS,
    claims: [{ source: 'models_dev', own: false, seen_at: AT }],
    status: 'unconfirmed',
    status_reason:
      'Only models.dev lists this as free. It waits for the provider’s own page or a second source.',
    ...over,
  });

export const gone = () =>
  offer({
    id: 'openrouter/old/retired-model:free',
    model: 'old/retired-model:free',
    name: 'Retired model (free)',
    status: 'gone',
    last_seen: '2026-11-15T00:30:00.000Z',
    status_reason: 'No longer listed. Last seen 2026-11-15.',
  });

export const report = (
  offers: FreeOfferView[],
  over: Partial<FreeCatalogueReport> = {},
): FreeCatalogueReport => {
  const counts = { usable: 0, unconfirmed: 0, paused: 0, quarantined: 0, gone: 0 };
  for (const o of offers) counts[o.status]++;
  const settings: FreeSettings = { check: true };
  return {
    offers,
    check: {
      checked_at: AT,
      attempt_at: AT,
      ok: true,
      failures: 0,
      next_at: '2026-11-23T00:30:00.000Z',
      sources: [
        { source: 'openrouter', ok: true, count: 4, error_code: null, error_title: null },
        { source: 'models_dev', ok: true, count: 9, error_code: null, error_title: null },
      ],
      skipped: [],
    },
    settings,
    counts,
    credits: [
      { name: 'OpenRouter’s public model list', url: 'https://openrouter.ai/models' },
      { name: 'models.dev (MIT)', url: 'https://models.dev' },
    ],
    ...over,
  };
};

export const usual = () => report([offer(), endsSoon(), cloudflare(), groq(), mistral(), local(), plan()]);
