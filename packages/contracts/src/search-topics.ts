/**
 * ------------------------------------------------------------------
 *  Title    |  The search layer's bus topics
 *  Ref      |  0.2.0 row WB2 (WB2a) · search.ts · bus.ts (IB1a)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The three topics the search layer publishes, and the
 *           |  few enums they carry, apart from the rest of the search
 *           |  contract: bus.ts is in the Cockpit's first download, so
 *           |  only these come with it.
 *  How      |  search.ts re-exports everything here; import either.
 *  Note     |  Payloads are engine ids, enums and numbers, never a
 *           |  query or a page.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import type { Topic } from './bus';

/** What a question is about, which decides the engines asked first. */
export const WebSearchKind = z.enum(['general', 'academic', 'code', 'news', 'reference']);
export type WebSearchKind = z.infer<typeof WebSearchKind>;

/** Every engine the layer knows. An engine is data plus a small adapter in Core (search/engines). */
export const WebEngineId = z.enum([
  // Reference, keyless.
  'wikipedia',
  'wikidata',
  'openlibrary',
  'nominatim',
  // Academic, keyless.
  'openalex',
  'crossref',
  'arxiv',
  'semantic_scholar',
  'pubmed',
  // Code: GitHub with your token or without, Stack Exchange with a free key or without, Hacker News.
  'github',
  'stackexchange',
  'hackernews',
  // Small web, your own free key (non-commercial terms).
  'marginalia',
  // Free web search, no key: the DDGS library in the Knowledge service (DuckDuckGo, Bing, Google, Brave, Mojeek...).
  'ddgs',
  // Your own SearXNG.
  'searxng',
  // Keys you bring.
  'brave',
  'mojeek',
  'kagi',
  'guardian',
  'exa',
  'tavily',
  'parallel',
  // Not an engine: a model's own web search, the rotation's second step (its results name it).
  'model',
]);
export type WebEngineId = z.infer<typeof WebEngineId>;

/** Why an engine is resting. */
export const WebRestReason = z.enum(['rate', 'captcha', 'timeout', 'misses', 'parse', 'quota', 'key']);
export type WebRestReason = z.infer<typeof WebRestReason>;

/* ---- bus topics (IB1a) ---------------------------------------------------------- */

export const SearchEngineRested = z.object({
  engine: WebEngineId,
  until: z.string(),
  reason: WebRestReason,
});
export type SearchEngineRested = z.infer<typeof SearchEngineRested>;

export const SearchEngineBack = z.object({ engine: WebEngineId });
export type SearchEngineBack = z.infer<typeof SearchEngineBack>;

/** An engine's learned record for one kind of question moved. Counts and a score only (IL1 reads it). */
export const SearchReliabilityChanged = z.object({
  engine: WebEngineId,
  kind: WebSearchKind,
  kept: z.number().nonnegative(),
  contradicted: z.number().nonnegative(),
  score: z.number().min(0).max(1),
});
export type SearchReliabilityChanged = z.infer<typeof SearchReliabilityChanged>;

function searchTopic<P>(
  name: string,
  schema: z.ZodType<P>,
  fixture: P,
  o: { key: (p: P) => string; subscribers: 'open' | 'session'; merge: 'latest' | 'none' },
): Topic<P> {
  return {
    name,
    kind: 'event',
    v: 1,
    schema,
    versions: [{ v: 1, schema, fixtures: [fixture] }],
    durability: 'durable',
    merge: o.merge,
    content: [],
    publishers: ['core'],
    subscribers: o.subscribers,
    retention_days: 7,
    trust: 'own',
    key: o.key,
  };
}

/** WB2's topics, registered in bus.ts's TOPICS. */
export const SEARCH_TOPICS = {
  'search.engine.rested': searchTopic(
    'search.engine.rested',
    SearchEngineRested,
    { engine: 'crossref', until: '2026-11-07T10:00:00.000Z', reason: 'rate' },
    { key: (p) => p.engine, subscribers: 'open', merge: 'latest' },
  ),
  'search.engine.back': searchTopic(
    'search.engine.back',
    SearchEngineBack,
    { engine: 'crossref' },
    { key: (p) => p.engine, subscribers: 'open', merge: 'latest' },
  ),
  'search.reliability.changed': searchTopic(
    'search.reliability.changed',
    SearchReliabilityChanged,
    { engine: 'wikipedia', kind: 'reference', kept: 4, contradicted: 1, score: 0.38 },
    { key: (p) => `${p.engine}:${p.kind}`, subscribers: 'session', merge: 'latest' },
  ),
} as const;
