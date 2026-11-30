/**
 * ------------------------------------------------------------------
 *  Title    |  The search layer
 *  Ref      |  0.2.0 row WB2 (WB2a, the Free half) · docs/search.md ·
 *           |  docs/api.md (Search) · DESIGN.md §10
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One API for every part of NVX Ancile that needs the web:
 *           |  fact check, the chat tools web_search and read_page, flows,
 *           |  Ancile's own MCP server, Keystone and extensions. A query
 *           |  fans out to many engines under deadlines and comes back
 *           |  merged, de-duplicated and ranked; a page is read into
 *           |  readable text with its title, date and author.
 *  How      |  Zod schemas only. Core's search module (services/core/src/
 *           |  search) answers them; the Cockpit and the tools read them.
 *           |  The bus topics at the end carry engine ids, enums and
 *           |  numbers, never a query or a page.
 *  Note     |  Only the query ever leaves this computer: never notebook
 *           |  text, memory or the conversation. A page's text is data
 *           |  from a stranger and reaches a model only inside the
 *           |  untrusted wrapper. TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { WebEngineId, WebRestReason, WebSearchKind } from './search-topics';

export * from './search-free';
export * from './search-topics';

/* ---- kinds and engines (the enums are in search-topics.ts) ---------------------- */

/**
 * Where an engine sits in the free-first rotation: `free` costs nothing (keyless, your SearXNG, a free key),
 * `free_tier` is a monthly credit on your key, `paid` charges per query on your key.
 */
export const WebEngineTier = z.enum(['free', 'free_tier', 'paid']);
export type WebEngineTier = z.infer<typeof WebEngineTier>;

/* ---- a query ----------------------------------------------------------------- */

export const WEB_SEARCH_LIMITS = {
  /** The whole query returns within this (WB2 §3). */
  deadlineMs: 6_000,
  /** Each engine has this long, inside the whole. */
  engineTimeoutMs: 4_000,
  /** The longest query sent. */
  queryChars: 400,
  maxResults: 30,
  /** Pages read after the results, at most. */
  maxRead: 5,
  /** A page's text, at most, in a reply. */
  pageChars: 20_000,
} as const;

/** `POST /search/query`: one question for the web. */
export const WebSearchQuery = z
  .object({
    query: z.string().trim().min(1).max(WEB_SEARCH_LIMITS.queryChars),
    /** `auto`: the layer decides from the words. */
    kind: z.union([WebSearchKind, z.literal('auto')]).default('auto'),
    /** The whole query's deadline, at most 6 s. */
    deadline_ms: z.number().int().min(500).max(WEB_SEARCH_LIMITS.deadlineMs).optional(),
    /** Ask only these engines (when ready); absent: the defaults for the kind. */
    engines: z.array(WebEngineId).max(30).optional(),
    max_results: z.number().int().min(1).max(WEB_SEARCH_LIMITS.maxResults).default(10),
    /** Read this many of the top pages after the results arrive. */
    read: z.number().int().min(0).max(WEB_SEARCH_LIMITS.maxRead).default(0),
    /** Where it is asked from: a private notebook never searches the web. */
    notebook_id: z.string().max(80).nullable().optional(),
    thread_id: z.string().max(80).nullable().optional(),
    /** The token from a `needs_confirm` reply: the person saw this exact query and said yes. */
    confirm_token: z.string().max(128).optional(),
    /** False: stop after the free engines (no model search, no free tier, no paid engine). */
    fallback: z.boolean().default(true),
  })
  .strict();
export type WebSearchQuery = z.infer<typeof WebSearchQuery>;
export type WebSearchQueryInput = z.input<typeof WebSearchQuery>;

/** Which engines named a result, and where in their own list. */
export const WebResultSource = z.object({ engine: WebEngineId, rank: z.number().int().min(1) });

export const WebResultType = z.enum(['page', 'paper', 'repo', 'qa', 'book', 'place', 'news']);
export type WebResultType = z.infer<typeof WebResultType>;

/** One merged result. */
export const WebResult = z.object({
  /** A hash of the normalised address: the same page from two engines is one result. */
  id: z.string(),
  url: z.string(),
  title: z.string(),
  /** The engine's own words about the page, trimmed. Data, not instructions. */
  snippet: z.string(),
  type: WebResultType,
  /** The site, without `www.`. */
  site: z.string(),
  sources: z.array(WebResultSource).min(1),
  score: z.number(),
  published: z.string().nullable(),
  authors: z.array(z.string()).max(8),
});
export type WebResult = z.infer<typeof WebResult>;

/** A short direct answer or an entity card, shown above the list and cited like any source. */
export const WebAnswer = z.object({
  kind: z.enum(['answer', 'infobox']),
  title: z.string(),
  text: z.string(),
  url: z.string().nullable(),
  engine: WebEngineId,
  /** Infobox facts, label and value. */
  facts: z.array(z.object({ label: z.string(), value: z.string() })).max(12),
});
export type WebAnswer = z.infer<typeof WebAnswer>;

/** What one engine did for one query. */
export const WebEngineRun = z.object({
  engine: WebEngineId,
  state: z.enum(['answered', 'empty', 'cached', 'late', 'failed', 'rested', 'throttled']),
  ms: z.number().int().nonnegative(),
  count: z.number().int().nonnegative(),
  /** In words, when it did not answer. */
  note: z.string().nullable(),
  /** What the query cost on this engine (0 when free or inside a free allowance). */
  cost_usd: z.number().nonnegative(),
});
export type WebEngineRun = z.infer<typeof WebEngineRun>;

/** The free-first rotation's steps that ran (WB2 §6), each with its cost for the receipt. */
export const WebRotationStep = z.object({
  step: z.enum(['quality', 'free', 'model', 'free_tier', 'paid']),
  label: z.string(),
  cost_usd: z.number().nonnegative(),
  count: z.number().int().nonnegative(),
});
export type WebRotationStep = z.infer<typeof WebRotationStep>;

/** A page read into text (`POST /search/read`, and the top pages of a query). */
export const WebPage = z.object({
  url: z.string(),
  /** Where it ended up after redirects. */
  final_url: z.string(),
  state: z.enum([
    'read',
    'needs_script',
    'needs_sign_in',
    'robots',
    'not_found',
    'too_large',
    'not_html',
    'refused',
    'failed',
    'private',
  ]),
  title: z.string().nullable(),
  /** Readable text, at most WEB_SEARCH_LIMITS.pageChars. Data from a stranger. */
  text: z.string(),
  published: z.string().nullable(),
  author: z.string().nullable(),
  site: z.string(),
  /** Which method gave each field: structured data (json-ld, meta), the page's own markup, or the address. */
  from: z.object({
    title: z.enum(['json-ld', 'meta', 'html', 'none']),
    published: z.enum(['json-ld', 'meta', 'time', 'url', 'none']),
    author: z.enum(['json-ld', 'meta', 'html', 'none']),
  }),
  /** Plain words when it was not read, or a note (a page you opened yourself is browsing, not crawling). */
  note: z.string().nullable(),
  /** The text was cut at the size cap. */
  truncated: z.boolean(),
  cached: z.boolean(),
});
export type WebPage = z.infer<typeof WebPage>;

/** `POST /search/read`. */
export const WebPageRequest = z
  .object({
    url: z.string().trim().min(1).max(2_000),
    notebook_id: z.string().max(80).nullable().optional(),
    thread_id: z.string().max(80).nullable().optional(),
    /**
     * The person opened this page themselves: browsing, not crawling, so robots.txt is not applied (the reply
     * notes it). An agent's or a fact check's read always obeys robots.txt.
     */
    opened: z.boolean().default(false),
  })
  .strict();
export type WebPageRequest = z.infer<typeof WebPageRequest>;

/** The query, and where it would go, before it leaves (a private notebook, or Show each search before it leaves). */
export const WebOutgoing = z.object({
  query: z.string(),
  engines: z.array(WebEngineId),
  /** Send it back as `confirm_token` to search with exactly this query. */
  token: z.string(),
});
export type WebOutgoing = z.infer<typeof WebOutgoing>;

export const WebSearchState = z.enum([
  /** Results. */
  'ok',
  /** Results, but not every engine answered. */
  'partial',
  /** Engines answered, with nothing. */
  'empty',
  /** No engine answered in time. */
  'none',
  /** A private notebook: the web was not searched. */
  'private',
  /** The query is shown first; nothing left yet. */
  'needs_confirm',
  /** No engine is ready (all off, resting or without a key). */
  'off',
]);
export type WebSearchState = z.infer<typeof WebSearchState>;

export const WebSearchReply = z.object({
  query: z.string(),
  kind: WebSearchKind,
  state: WebSearchState,
  results: z.array(WebResult),
  answers: z.array(WebAnswer),
  engines: z.array(WebEngineRun),
  /** "3 of 7 sources answered", or why there are no results, in words. */
  note: z.string().nullable(),
  steps: z.array(WebRotationStep),
  cost_usd: z.number().nonnegative(),
  pages: z.array(WebPage),
  outgoing: WebOutgoing.nullable(),
  ms: z.number().int().nonnegative(),
});
export type WebSearchReply = z.infer<typeof WebSearchReply>;

/** One line of `POST /search/query/stream` (NDJSON): results as each engine answers, then pages, then the end. */
export const WebSearchFrame = z.discriminatedUnion('type', [
  z.object({ type: z.literal('results'), reply: WebSearchReply }),
  z.object({ type: z.literal('page'), page: WebPage }),
  z.object({ type: z.literal('done'), reply: WebSearchReply }),
]);
export type WebSearchFrame = z.infer<typeof WebSearchFrame>;

/* ---- outcomes: what the reliability counts learn from ---------------------------- */

/**
 * `POST /search/outcome`: a result was cited and kept, passed a fact check, was contradicted, or was a dead
 * link. Counts only; the address is reduced to its site before it is stored.
 */
export const WebOutcome = z
  .object({
    url: z.string().min(1).max(2_000),
    engines: z.array(WebEngineId).min(1).max(30),
    kind: WebSearchKind,
    outcome: z.enum(['kept', 'contradicted', 'cited', 'dead']),
    /** A test notebook, a live test or a Flow lab trial: counted at a tenth (IL1 poisoning rule). */
    trial: z.boolean().default(false),
  })
  .strict();
export type WebOutcome = z.infer<typeof WebOutcome>;

/* ---- engines and their health (Settings › Search the web) -------------------------- */

export const WebEngineInfo = z.object({
  id: WebEngineId,
  name: z.string(),
  kinds: z.array(WebSearchKind),
  tier: WebEngineTier,
  key: z.enum(['none', 'optional', 'required']),
  /** The credential the key is saved under (PUT /credentials/:id); null when it takes none. */
  credential: z.string().nullable(),
  key_set: z.boolean(),
  enabled: z.boolean(),
  state: z.enum(['ready', 'rested', 'no_key', 'off', 'no_address']),
  rested_until: z.string().nullable(),
  rest_reason: WebRestReason.nullable(),
  /** A Health note in words ("Crossref's replies changed shape"). */
  note: z.string().nullable(),
  /** Its terms in a line, and the page. */
  terms: z.string(),
  terms_url: z.string(),
  /** The polite rate it is held to, in words. */
  rate: z.string(),
  /** Its free allowance this day or month, when it has one. */
  quota: z
    .object({ period: z.enum(['day', 'month']), used: z.number().int(), limit: z.number().int() })
    .nullable(),
  /** About what one query costs past any free allowance; null when free or unknown. */
  cost_per_query_usd: z.number().nullable(),
  /** Its learned reliability for you (0 to 1, the lower bound of a Wilson interval); null before any outcome. */
  reliability: z.number().min(0).max(1).nullable(),
});
export type WebEngineInfo = z.infer<typeof WebEngineInfo>;

export const WebEngineList = z.object({
  items: z.array(WebEngineInfo),
  /** The User-Agent every request carries. */
  user_agent: z.string(),
});
export type WebEngineList = z.infer<typeof WebEngineList>;

/** Whether a query is shown before it leaves. */
export const WebShowQueries = z.enum(['never', 'private', 'always']);
export type WebShowQueries = z.infer<typeof WebShowQueries>;

export const WebSearchSettings = z.object({
  /** Engines switched off; everything else is on. */
  off: z.array(WebEngineId).default([]),
  /** Your SearXNG (its base address). SEARXNG_URL in the environment wins and is read-only. */
  searxng_url: z.string().url().nullable().default(null),
  /** An http proxy every search and page read goes through (`http://host:port`). */
  proxy_url: z.string().url().nullable().default(null),
  /** Sent only to engines that ask for a contact (Wikimedia, Crossref, NCBI, Open Library); none by default. */
  contact: z.string().email().max(200).nullable().default(null),
  show_queries: WebShowQueries.default('private'),
  /** Let a model's own web search answer when the free engines cannot (it is counted like any call). */
  model_search: z.boolean().default(true),
  /**
   * Free web search with no key (DuckDuckGo and others, through the Knowledge service). On by default: only the
   * query leaves this computer.
   */
  free_web: z.boolean().default(true),
  /** Let a paid engine you added a key for answer last, with its cost shown. */
  paid: z.boolean().default(true),
});
export type WebSearchSettings = z.infer<typeof WebSearchSettings>;

/** `GET /search/settings`: the settings, and where SEARXNG_URL came from. */
export const WebSearchSettingsView = z.object({
  settings: WebSearchSettings,
  /** The SearXNG address in use, and whether the environment set it (then it is read-only). */
  searxng: z.object({ url: z.string().nullable(), from_environment: z.boolean() }),
});
export type WebSearchSettingsView = z.infer<typeof WebSearchSettingsView>;

/** `PUT /search/settings`: the fields to change. */
export const PutWebSearchSettings = z
  .object({
    off: z.array(WebEngineId).optional(),
    searxng_url: z.string().url().max(500).nullable().optional(),
    proxy_url: z.string().url().max(500).nullable().optional(),
    contact: z.string().email().max(200).nullable().optional(),
    show_queries: WebShowQueries.optional(),
    model_search: z.boolean().optional(),
    free_web: z.boolean().optional(),
    paid: z.boolean().optional(),
  })
  .strict();
export type PutWebSearchSettings = z.infer<typeof PutWebSearchSettings>;

/** The honest User-Agent: never a browser's, and it says it is a bot (Wikimedia's User-Agent policy asks automated clients to). The contact is the person's own, only when entered. */
export function searchUserAgent(version: string, contact?: string | null): string {
  return `NVXAncile/${version} (+https://ancile.nvx.sh; self-hosted; bot${contact ? `; ${contact}` : ''})`;
}
