/**
 * ------------------------------------------------------------------
 *  Title    |  The prompt cache's bus topic: the start of a request moved
 *  Ref      |  ROADMAP.md CA6 (CA6a) · cache-ledger.ts · bus.ts (IB1a)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One topic, `cache.prefix_break`: before a chat request
 *           |  was sent, an earlier part of it was not the bytes the
 *           |  last request on that conversation sent. It names the
 *           |  layer and a reason from the closed miss list, never a
 *           |  word of the text.
 *  How      |  Kept apart from bus.ts, which is in the Cockpit's first
 *           |  download. Core's prefix guard (cache/prefix/guard.ts)
 *           |  publishes it; the same break is kept on that call's row
 *           |  in the cache ledger and counted in its report.
 *  Note     |  `expected` is true when a new epoch started or another
 *           |  model answered since the last request: the cache was
 *           |  going to be lost anyway and something else says why. A
 *           |  break that is not expected is a fault to look for.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import type { Topic } from './bus';
import { CacheMissReason } from './cache-ledger';

/** The layers of a request's start, top to bottom. `memory` is the frozen snapshot (pinned memory, instructions). */
export const PREFIX_LAYERS = ['tools', 'system', 'memory', 'history'] as const;
export const PrefixLayer = z.enum(PREFIX_LAYERS);
export type PrefixLayer = z.infer<typeof PrefixLayer>;

/** What the cache ledger keeps on the call's row, and what the event says beside the ids. */
export const PrefixBreakDetail = z.object({
  layer: PrefixLayer,
  /** From the closed list in cache-ledger.ts: tools_changed, system_changed, snapshot_changed, window_moved, history_rewritten. */
  reason: CacheMissReason,
  /** Where in the layer: always 0 for tools, system and memory; the message's place in the history otherwise. */
  index: z.number().int().nonnegative(),
  /** A new epoch started, or another model answered, since the last request. */
  expected: z.boolean(),
});
export type PrefixBreakDetail = z.infer<typeof PrefixBreakDetail>;

export const CachePrefixBreak = PrefixBreakDetail.extend({
  thread: z.string(),
  notebook: z.string().nullable(),
  /** The cache ledger's line for this conversation (thread, branch, purpose): ties the event to its rows. */
  line: z.string(),
  model: z.string(),
  /** How many chunks of the last request (tools, rules, snapshot, each message) were compared. */
  compared: z.number().int().positive(),
});
export type CachePrefixBreak = z.infer<typeof CachePrefixBreak>;

const cachePrefixBreak: Topic<CachePrefixBreak> = {
  name: 'cache.prefix_break',
  kind: 'event',
  v: 1,
  schema: CachePrefixBreak,
  versions: [
    {
      v: 1,
      schema: CachePrefixBreak,
      fixtures: [
        {
          thread: 'thr_1',
          notebook: 'nbk_1',
          line: 't:0123456789abcdef',
          model: 'anthropic/claude-sonnet',
          layer: 'history',
          reason: 'history_rewritten',
          index: 4,
          expected: false,
          compared: 9,
        },
      ],
    },
  ],
  durability: 'durable',
  merge: 'none',
  content: [],
  publishers: ['core'],
  subscribers: 'session',
  retention_days: 7,
  trust: 'own',
  key: (p) => p.thread,
  scope: (p) => ({ thread: p.thread, ...(p.notebook ? { notebook: p.notebook } : {}) }),
};

/** CA6a's topic, registered in bus.ts's TOPICS. */
export const CACHE_TOPICS = { 'cache.prefix_break': cachePrefixBreak } as const;
