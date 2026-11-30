/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the prefix guard on the bus
 *  Ref      |  CA6a · docs/prompt-caching.md (The prefix guard)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build the guard that checks every chat request's start
 *           |  before it is sent and tell the bus, as
 *           |  `cache.prefix_break`, when it moved.
 *  How      |  main.ts holds one call; the gateway holds the guard.
 *           |  A bus that is down never fails a send: the publish is
 *           |  awaited nowhere and its failure is only logged.
 *  Note     |  The topic carries ids, a layer, a reason from the
 *           |  closed list and counts, never a word of the request.
 * ------------------------------------------------------------------
 */

import type { CachePrefixBreak } from '@nvx/contracts';
import { PrefixGuard } from '../cache/prefix/guard';
import { logFor } from '../obs/logger';

const log = logFor('cache');

/** The part of the bus the guard needs. */
export interface BreakBus {
  publishMessage(
    topic: 'cache.prefix_break',
    payload: CachePrefixBreak,
    opts?: { trace_id?: string },
  ): Promise<void>;
}

/** The gateway's prefix guard, telling `bus` about every break. */
export function prefixGuardFor(bus: BreakBus): PrefixGuard {
  return new PrefixGuard({
    onBreak: (b) => {
      // An unexplained break is worth a log line of its own; an expected one is on the bus alone.
      if (!b.expected)
        log.warn({ thread: b.thread, layer: b.layer, reason: b.reason }, 'a request moved its cached start');
      void bus.publishMessage('cache.prefix_break', b).catch(() => undefined);
    },
  });
}
