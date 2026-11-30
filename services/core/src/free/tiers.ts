/**
 * ------------------------------------------------------------------
 *  Title    |  Providers' official free tiers (the table)
 *  Ref      |  FR1 · PV3 provider profiles · spec FR1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What each provider says about its own free offer, as
 *           |  data: limits, how it treats what you send, when it
 *           |  ends, and the public page each fact was read from with
 *           |  the day it was read.
 *  How      |  One entry per provider. `confirmed` is true only when
 *           |  the figures come from the provider's own page; an entry
 *           |  taken from a secondary summary cannot make an offer
 *           |  usable alone. A figure our material does not give is
 *           |  null and `data_terms` is `unknown`: nothing here is
 *           |  filled in from memory. When a provider changes, change
 *           |  the entry and its date; the next check pauses every
 *           |  offer whose terms got worse until the person looks.
 *  Note     |  Read 2026-10-20 from the same pages the Help article
 *           |  "Free tiers and your data" and docs/decisions.md cite
 *           |  (apps/cockpit/src/help/providersGuide.ts, PROVIDERS_
 *           |  CHECKED). Nothing was fetched when this table was
 *           |  written. Not listed, because nothing in our material
 *           |  confirms a free tier: Ollama cloud, Hugging Face,
 *           |  SambaNova, Together (no free trial offered).
 * ------------------------------------------------------------------
 */

import { type DataTerms, type FreeEnd, type FreeLimits, NO_END, NO_LIMITS } from '@nvx/contracts';

/** The day the pages below were read. */
export const TIERS_READ = '2026-10-20';

export interface TierEntry {
  /** Our provider id (gateway/profiles.ts). */
  provider: string;
  provider_name: string;
  /** The ids models.dev uses for the same provider. */
  registry_ids: readonly string[];
  /** The tier's own name. */
  name: string;
  /**
   * tier: the provider's free plan is an offer of its own. figures: it only supplies the limits and terms
   * to the models that other sources list as free (OpenRouter's :free models).
   */
  emits: 'tier' | 'figures';
  /** Models the provider's page names as free, matched loosely against listed ids. */
  models?: readonly string[];
  limits: FreeLimits;
  data_terms: DataTerms;
  terms_source: string | null;
  terms_read: string | null;
  terms_note: string | null;
  /** The public page that states the offer. */
  source_url: string;
  source_read: string;
  /** Read from the provider's own page. False: a secondary summary; never usable by itself. */
  confirmed: boolean;
  end: FreeEnd;
}

const lim = (over: Partial<FreeLimits>): FreeLimits => ({ ...NO_LIMITS, ...over });

export const TIERS: readonly TierEntry[] = [
  {
    provider: 'openrouter',
    provider_name: 'OpenRouter',
    registry_ids: ['openrouter'],
    name: 'OpenRouter free models',
    emits: 'figures',
    limits: lim({
      requests_per_minute: 20,
      requests_per_day: 50,
      note: '1,000 requests a day once you have ever bought $10 of credits. The limit counts purchases, not your balance. A balance below zero blocks free models too.',
    }),
    data_terms: 'unknown',
    terms_source: 'https://openrouter.ai/docs/features/privacy-and-logging',
    terms_read: TIERS_READ,
    terms_note:
      'OpenRouter does not log prompts unless you opt in, and each serving provider has its own policy, so no single reading fits every free model.',
    source_url: 'https://openrouter.ai/docs/api-reference/limits',
    source_read: TIERS_READ,
    confirmed: true,
    end: NO_END,
  },
  {
    provider: 'cloudflare',
    provider_name: 'Cloudflare Workers AI',
    registry_ids: ['cloudflare-workers-ai', 'cloudflare'],
    name: 'Workers AI free allocation',
    emits: 'tier',
    limits: lim({
      note: '10,000 neurons a day, resetting at 00:00 UTC. A neuron is Cloudflare’s own unit, not a token.',
    }),
    data_terms: 'zero_retention',
    terms_source: 'https://developers.cloudflare.com/workers-ai/platform/data-usage/',
    terms_read: TIERS_READ,
    terms_note:
      'Cloudflare says it does not use Customer Content processed by Workers AI to train models, and standard inference does not keep inputs or outputs after delivery.',
    source_url: 'https://developers.cloudflare.com/workers-ai/platform/pricing/',
    source_read: TIERS_READ,
    confirmed: true,
    end: NO_END,
  },
  {
    provider: 'google',
    provider_name: 'Google Gemini API',
    registry_ids: ['google'],
    name: 'Gemini API free tier',
    emits: 'tier',
    limits: lim({
      note: 'Limits are per project: requests a minute, input tokens a minute and requests a day. Daily quotas reset at midnight Pacific time. The newest model is not on the free tier; older Flash models are.',
    }),
    data_terms: 'human_review',
    terms_source: 'https://ai.google.dev/gemini-api/terms',
    terms_read: TIERS_READ,
    terms_note:
      'For free services Google uses what you send to improve its products, and people may read it. Both tiers log prompts for a limited time to detect misuse.',
    source_url: 'https://ai.google.dev/gemini-api/docs/pricing',
    source_read: TIERS_READ,
    confirmed: true,
    end: NO_END,
  },
  {
    provider: 'mistral',
    provider_name: 'Mistral',
    registry_ids: ['mistral'],
    name: 'Mistral Studio free plan (Experiment)',
    emits: 'tier',
    limits: lim({
      note: 'Usage and rate limits apply. Secondary sources say about 1 request a second and 500,000 tokens a minute; Mistral’s own page did not confirm it.',
    }),
    data_terms: 'may_train',
    terms_source:
      'https://help.mistral.ai/en/articles/347617-do-you-use-my-user-data-to-train-your-artificial-intelligence-models',
    terms_read: TIERS_READ,
    terms_note: 'Studio Free data may be used for model improvement unless you opt out in the console.',
    source_url:
      'https://help.mistral.ai/en/articles/455206-how-can-i-try-the-api-for-free-with-the-experiment-plan',
    source_read: TIERS_READ,
    confirmed: true,
    end: NO_END,
  },
  {
    provider: 'groq',
    provider_name: 'Groq',
    registry_ids: ['groq'],
    name: 'Groq free plan',
    emits: 'tier',
    limits: lim({
      note: 'Limits are per organisation and per model, in requests and tokens a minute and a day. Free and Developer plans differ; the figures are on Groq’s page.',
    }),
    data_terms: 'kept_30_days',
    terms_source: 'https://console.groq.com/docs/your-data',
    terms_read: TIERS_READ,
    terms_note:
      'Groq does not keep customer inference data by default. Logs may be kept up to 30 days for troubleshooting or abuse, and you can switch on zero retention. The page does not state a training policy.',
    source_url: 'https://console.groq.com/docs/rate-limits',
    source_read: TIERS_READ,
    confirmed: true,
    end: NO_END,
  },
  {
    provider: 'cerebras',
    provider_name: 'Cerebras',
    registry_ids: ['cerebras'],
    name: 'Cerebras free trial',
    emits: 'tier',
    limits: lim({
      requests_per_minute: 5,
      tokens_per_minute: 90_000,
      tokens_per_day: 1_000_000,
      note: 'For gpt-oss-120b: 30,000 uncached tokens a minute and 1 million tokens an hour. Other models differ.',
    }),
    data_terms: 'unknown',
    terms_source:
      'https://cerebras-inference.help.usepylon.com/articles/1811589793-does-cerebras-retain-my-data',
    terms_read: TIERS_READ,
    terms_note:
      'Cerebras says it keeps no prompts or logs, but we read that from search results, not the page itself.',
    source_url: 'https://inference-docs.cerebras.ai/support/rate-limits',
    source_read: TIERS_READ,
    confirmed: true,
    end: NO_END,
  },
  {
    provider: 'cohere',
    provider_name: 'Cohere',
    registry_ids: ['cohere'],
    name: 'Cohere trial key',
    emits: 'tier',
    limits: lim({
      requests_per_minute: 20,
      requests_per_month: 1_000,
      note: 'Chat 20 a minute on trial, Rerank 10, Embed 2,000 inputs a minute. Trial keys are limited to 1,000 API calls a month and are not for production or commercial use.',
    }),
    data_terms: 'unknown',
    terms_source: 'https://cohere.com/data-usage-policy',
    terms_read: TIERS_READ,
    terms_note:
      'Training use is a Data Controls setting, and secondary sources say it is on by default. Logged prompts are deleted after 30 days.',
    source_url: 'https://docs.cohere.com/docs/rate-limits',
    source_read: TIERS_READ,
    confirmed: true,
    end: NO_END,
  },
  {
    provider: 'qwen',
    provider_name: 'Alibaba Model Studio',
    registry_ids: ['alibaba'],
    name: 'Alibaba new-user free quota',
    emits: 'tier',
    limits: lim({
      note: 'Per model, and only in the Singapore region with international deployment. A third-party source puts it at 1 million tokens per proprietary Qwen model; it varies.',
    }),
    data_terms: 'unknown',
    terms_source: 'https://help.aliyun.com/en/model-studio/what-is-model-studio',
    terms_read: TIERS_READ,
    terms_note:
      'Alibaba says it will never use your data for model training; how long it keeps it is not stated.',
    source_url: 'https://www.alibabacloud.com/help/en/model-studio/new-free-quota.md',
    source_read: TIERS_READ,
    confirmed: true,
    end: {
      kind: 'expected',
      at: null,
      note: 'Valid for 90 days from activation. Expired quota is not reissued.',
    },
  },
  {
    provider: 'zai',
    provider_name: 'Z.ai',
    registry_ids: ['zai', 'zhipuai'],
    name: 'Z.ai free Flash models',
    emits: 'tier',
    models: ['GLM-4.7-Flash', 'GLM-4.5-Flash'],
    limits: lim({
      note: 'GLM-4.7-Flash and GLM-4.5-Flash are priced "Free". Free models carry concurrency limits that vary by account; the docs publish no numbers.',
    }),
    data_terms: 'unknown',
    terms_source: 'https://docs.z.ai/legal-agreement/privacy-policy.md',
    terms_read: TIERS_READ,
    terms_note:
      'Z.ai’s data addendum says it stores no customer content; we could not confirm that it covers the free models.',
    source_url: 'https://docs.z.ai/guides/overview/pricing',
    source_read: TIERS_READ,
    confirmed: true,
    end: NO_END,
  },
];

/**
 * An offer that only works inside another company's own app: never used. The registry lists such free
 * models under the app's name (OpenCode Zen's "Big Pickle"); a gateway that reaches them by posing as the
 * app breaks that company's terms, so none is ever offered.
 */
export interface AppOnly {
  /** Matched against the registry's provider id. */
  match: RegExp;
  app: string;
  source: string;
  read: string;
}

export const APP_ONLY: readonly AppOnly[] = [
  {
    match: /^opencode/i,
    app: 'OpenCode',
    source: 'https://opencode.ai/docs/zen/',
    read: TIERS_READ,
  },
  {
    // GitLab Duo's models are reached through a GitLab account inside GitLab's own tools. models.dev lists them
    // with no api address of their own (seen 22 Nov); the docs link is GitLab's public page for the product and
    // was not read when this entry was written.
    match: /^gitlab/i,
    app: 'GitLab Duo',
    source: 'https://docs.gitlab.com/user/gitlab_duo/',
    read: '2026-11-22',
  },
];
