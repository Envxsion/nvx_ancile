/**
 * ------------------------------------------------------------------
 *  Title    |  Sources as tools
 *  Ref      |  ROADMAP.md S1, S2, S3 · docs/sources.md (The model reads
 *           |  your sources itself)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The model can look at a notebook's sources itself: list
 *           |  them, search them with its own query, and read part of
 *           |  one. A source can also be marked "Always include", which
 *           |  puts its whole text in every request, up to a budget.
 *  How      |  A notebook chooses how sources reach the model: read up
 *           |  front, let the model look, or both. Unset follows the
 *           |  model (tool-capable models of balanced tier or better:
 *           |  both; others: up front). The three tools share one
 *           |  budget per turn, in calls and tokens. "Always include"
 *           |  is a list on the notebook; GET shows what fitted.
 *  Note     |  The numbers here are the whole agreement between the
 *           |  conductor, the tools and the Cockpit.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** How a notebook's sources reach the model. */
export const SOURCES_MODES = ['up_front', 'look', 'both'] as const;
export const SourcesMode = z.enum(SOURCES_MODES);
export type SourcesMode = z.infer<typeof SourcesMode>;

/** The words the Cockpit shows for each mode. */
export const SOURCES_MODE_LABELS: Record<SourcesMode, string> = {
  up_front: 'Read up front',
  look: 'Let the model look',
  both: 'Both',
};

/** The tool names a model sees. */
export const SOURCE_TOOLS = {
  list: 'list_sources',
  search: 'search_sources',
  read: 'read_source',
} as const;
export const SOURCE_TOOL_NAMES: readonly string[] = Object.values(SOURCE_TOOLS);

/**
 * What one turn may spend on looking at sources, all three tools together. The call that crosses the
 * line is answered and says the budget is spent; the next is refused with the same words.
 */
export const SOURCE_TOOL_LIMITS = {
  calls: 12,
  /** About four characters a token. */
  tokens: 16_000,
  /** One read: the default and the most. */
  readChars: 8_000,
  readMaxChars: 15_000,
  /** One search or list: the most characters it gives, under the size at which a tool result is stored aside. */
  resultChars: 14_000,
  /** One search: the passages asked for by default and at most. */
  searchK: 8,
  searchMaxK: 20,
} as const;

/** The most "Always include" puts in a request, in tokens (about four characters each). */
export const ALWAYS_INCLUDE_BUDGET_TOKENS = 12_000;

/** What "Always include" did for one source. */
export const AlwaysIncludeItem = z.object({
  source_id: z.string(),
  title: z.string(),
  /** Marked in this order: the newest-marked are the first left out. */
  marked_at: z.string(),
  tokens: z.number().int().nonnegative(),
  state: z.enum(['included', 'left_out', 'not_ready', 'off', 'gone']),
});
export type AlwaysIncludeItem = z.infer<typeof AlwaysIncludeItem>;

/** GET /notebooks/:id/always-include, and the answer to turning one on or off. */
export const AlwaysIncludeState = z.object({
  budget_tokens: z.number().int(),
  used_tokens: z.number().int().nonnegative(),
  items: z.array(AlwaysIncludeItem),
  /** Plain words for the person when something was left out; null when everything fitted. */
  warning: z.string().nullable(),
});
export type AlwaysIncludeState = z.infer<typeof AlwaysIncludeState>;

/** PUT /notebooks/:id/sources/:sid/always-include */
export const SetAlwaysIncludeRequest = z.object({ on: z.boolean() }).strict();
export type SetAlwaysIncludeRequest = z.infer<typeof SetAlwaysIncludeRequest>;
