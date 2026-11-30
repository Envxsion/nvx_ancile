/**
 * ------------------------------------------------------------------
 *  Title    |  Free web search and the search rotation
 *  Ref      |  ROADMAP WB3 · docs/search.md (Free web search, The
 *           |  rotation) · spec NW1
 *           |  items 4, 4a, 4b
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The two shapes the free search rotator adds to the search
 *           |  contract: what Core asks the Knowledge service for (the
 *           |  DDGS metasearch library, no key) and what comes back, and
 *           |  the view Settings draws of the rotation (the order the
 *           |  next general question asks, and which engine answered
 *           |  last).
 *  How      |  Zod schemas only. search.ts re-exports everything here.
 *           |  A robot check is never solved: a backend that shows one
 *           |  is listed under `skipped` and Core rests the engine.
 *  Note     |  Only the query leaves this computer, and it is never
 *           |  stored in the rotation's state: that holds engine ids,
 *           |  times and counts.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { WebEngineId, WebSearchKind } from './search-topics';

/* ---- DDGS, through the Knowledge service ------------------------------------------- */

/** `POST /kn/v1/websearch`. */
export const DdgsRequest = z
  .object({
    query: z.string().trim().min(1).max(400),
    kind: z.enum(['general', 'news']).default('general'),
    max_results: z.number().int().min(1).max(30).default(10),
    /** Core's http proxy setting, when the person set one. */
    proxy: z.string().url().max(500).nullable().default(null),
    timeout_s: z.number().min(1).max(10).default(4),
  })
  .strict();
export type DdgsRequest = z.infer<typeof DdgsRequest>;
export type DdgsRequestInput = z.input<typeof DdgsRequest>;

/** Why one DDGS backend (DuckDuckGo, Bing, Google, Brave, Mojeek...) was skipped. */
export const DdgsSkipReason = z.enum(['rate_limit', 'bot_check', 'timeout', 'error']);
export type DdgsSkipReason = z.infer<typeof DdgsSkipReason>;

export const DdgsReply = z.object({
  /**
   * `ok`: results. `empty`: nothing found. `throttled`: every backend asked us to slow down. `blocked`: a
   * backend showed a robot check and none answered. `unavailable`: it did not answer in time or broke.
   */
  state: z.enum(['ok', 'empty', 'throttled', 'blocked', 'unavailable']),
  results: z.array(
    z.object({
      url: z.string(),
      title: z.string(),
      snippet: z.string(),
      published: z.string().nullable(),
      source: z.string().nullable(),
    }),
  ),
  skipped: z.array(z.object({ backend: z.string(), reason: DdgsSkipReason, note: z.string() })),
  note: z.string().nullable(),
  ms: z.number().int().nonnegative(),
});
export type DdgsReply = z.infer<typeof DdgsReply>;

/* ---- the rotation, as Settings shows it -------------------------------------------- */

/**
 * Where an engine sits for a general question: `quality` engines run on your key (a free allowance first, a
 * paid one only when you allow it); `free` engines need no key or your own address (DuckDuckGo and others,
 * your SearXNG, Marginalia); `niche` engines are kept for the kinds they suit and join a general question
 * only last.
 */
export const WebRotationLane = z.enum(['quality', 'free', 'niche']);
export type WebRotationLane = z.infer<typeof WebRotationLane>;

export const WebRotationEntry = z.object({
  engine: WebEngineId,
  name: z.string(),
  lane: WebRotationLane,
  /** 1 is asked first by the next general question, among the engines that are ready. */
  position: z.number().int().min(1).nullable(),
  state: z.enum(['ready', 'rested', 'no_key', 'off', 'no_address']),
  rested_until: z.string().nullable(),
  /** Used and allowed, when it has a free allowance. */
  quota: z
    .object({ period: z.enum(['day', 'month']), used: z.number().int(), limit: z.number().int() })
    .nullable(),
  last_asked_at: z.string().nullable(),
  last_answered_at: z.string().nullable(),
  /** Answers since this was first kept, counted, never the words searched. */
  answered: z.number().int().nonnegative(),
});
export type WebRotationEntry = z.infer<typeof WebRotationEntry>;

export const WebRotationView = z.object({
  free_web: z.boolean(),
  /** The engine that answered a question last, when one has. */
  last: z.object({ engine: WebEngineId, name: z.string(), at: z.string(), kind: WebSearchKind }).nullable(),
  entries: z.array(WebRotationEntry),
  /** What the person can add to join the rotation. */
  add: z.array(
    z.object({
      engine: z.enum(['tavily', 'searxng']),
      name: z.string(),
      done: z.boolean(),
      how: z.string(),
    }),
  ),
});
export type WebRotationView = z.infer<typeof WebRotationView>;
