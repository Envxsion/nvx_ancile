/**
 * ------------------------------------------------------------------
 *  Title    |  Ask a store within its deadline, and stop when told
 *  Ref      |  RX1 · packages/resilience (withTimeout)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Ask one store, or every store a plan names, giving each
 *           |  its own deadline, and hand back what came with a line
 *           |  for every store saying how it went.
 *  How      |  `askOne` is the whole of asking one store: a store that
 *           |  is slow (its deadline) or that throws is left out and
 *           |  the answer comes from the rest; the line names the store
 *           |  and why, in an AncileError's words. When the person
 *           |  stops the turn the ask is given up at once (the store's
 *           |  own work may run on, its answer is not waited for) and
 *           |  the line says `stopped`. What a store returns is held to
 *           |  its count and token caps, best first, so one store
 *           |  cannot crowd the others (the token side of the budget).
 *           |  All the stores together answer to one parent deadline.
 *           |  `askStores` runs a finished plan over all five stores:
 *           |  one a scope keeps out, or the plan left out, or this
 *           |  turn has nothing to ask, says so. (`cross.ts` starts the
 *           |  stores that stay home before the plan is made, and calls
 *           |  `askOne` itself.)
 *  Note     |  Logs name the store, the reason and the time, never a
 *           |  question or a passage. Never throws.
 * ------------------------------------------------------------------
 */

import {
  RETRIEVAL_STORES,
  type RetrievalCandidate,
  type RetrievalPlan,
  type RetrievalStore,
  type StoreOutcome,
  type StoreSkip,
} from '@nvx/contracts';
import { type Clock, Deadline, DeadlineExceededError, withTimeout } from '@nvx/resilience';
import { logFor } from '../obs/logger';
import { asSkipError, storeDown, storeSlow } from './errors';
import { STORE_DEADLINE_MS, STORE_LIMIT, STORE_TOKENS, TOTAL_DEADLINE_MS } from './table';
import type { AskContext, StoreAdapter } from './types';

const log = logFor('retrieval.ask');

/** What every ask of this turn shares. */
export interface AskBase {
  ctx: Omit<AskContext, 'signal' | 'limit'>;
  deadlines?: Partial<Record<RetrievalStore, number>> | undefined;
  /** All the stores together answer to this one. */
  parent: Deadline;
  clock?: Clock | undefined;
  /** The person stopped the turn: open asks are given up. */
  signal?: AbortSignal | undefined;
}

export interface AskInput {
  plan: RetrievalPlan;
  adapters: ReadonlyMap<RetrievalStore, StoreAdapter>;
  /** Stores the thread's scope keeps out (memory switched off): never asked, and the receipt says `scope`. */
  denied?: ReadonlySet<RetrievalStore>;
  ctx: Omit<AskContext, 'signal' | 'limit'>;
  deadlines?: Partial<Record<RetrievalStore, number>>;
  totalMs?: number;
  clock?: Clock;
  signal?: AbortSignal;
}

export interface Asked {
  /** Every store's candidates in the contract's store order, each store's best first. */
  candidates: RetrievalCandidate[];
  /** One line for each of the five stores, in the contract's order. */
  outcomes: StoreOutcome[];
}

export interface StoreResult {
  out: StoreOutcome;
  list: RetrievalCandidate[];
}

/** Best first, at most `limit` of them and `tokens` tokens: the cap a store gives, held here as well. */
export function capStore(list: RetrievalCandidate[], limit: number, tokens: number) {
  const out: RetrievalCandidate[] = [];
  let used = 0;
  for (const c of [...list].sort((a, b) => b.score - a.score)) {
    if (out.length >= limit) break;
    // The best one always goes in; a later one that would pass the cap does not.
    if (out.length > 0 && used + c.tokens > tokens) break;
    used += c.tokens;
    out.push(c);
  }
  return out;
}

export const skipped = (
  store: RetrievalStore,
  skip: StoreSkip,
  ms = 0,
  error: StoreOutcome['error'] = null,
) => ({ store, asked: false, found: 0, ms, skip, error }) satisfies StoreOutcome;

/** The promise, or its rejection the moment the signal fires: a store that ignores the signal is not waited for. */
function giveUpWhenStopped<T>(p: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return p;
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason ?? new DOMException('Stopped', 'AbortError'));
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** Ask one store within its deadline. Never throws. */
export async function askOne(store: RetrievalStore, adapter: StoreAdapter, b: AskBase): Promise<StoreResult> {
  if (b.signal?.aborted) return { out: skipped(store, 'stopped'), list: [] };
  const ms = b.deadlines?.[store] ?? STORE_DEADLINE_MS[store];
  const t0 = Date.now();
  try {
    const got = await giveUpWhenStopped(
      withTimeout((signal) => adapter.ask({ ...b.ctx, limit: STORE_LIMIT[store], signal }), {
        ms,
        deadline: b.parent,
        ...(b.clock && { clock: b.clock }),
        ...(b.signal && { signal: b.signal }),
      }),
      b.signal,
    );
    const list = capStore(got, STORE_LIMIT[store], STORE_TOKENS[store]);
    return {
      out: { store, asked: true, found: list.length, ms: Date.now() - t0, skip: null, error: null },
      list,
    };
  } catch (err) {
    if (b.signal?.aborted) {
      log.info({ store, ms: Date.now() - t0 }, 'a store was given up on: the turn was stopped');
      return { out: skipped(store, 'stopped', Date.now() - t0), list: [] };
    }
    const slow = err instanceof DeadlineExceededError;
    log.warn(
      { store, reason: slow ? 'deadline' : 'unavailable', ms: Date.now() - t0, deadline_ms: ms },
      'a store was left out of this answer',
    );
    const words = slow ? storeSlow(store, ms) : storeDown(store);
    return {
      out: skipped(store, slow ? 'deadline' : 'unavailable', Date.now() - t0, asSkipError(words)),
      list: [],
    };
  }
}

export async function askStores(a: AskInput): Promise<Asked> {
  const base: AskBase = {
    ctx: a.ctx,
    deadlines: a.deadlines,
    parent: Deadline.after(a.totalMs ?? TOTAL_DEADLINE_MS, a.clock),
    clock: a.clock,
    signal: a.signal,
  };
  const planned = new Set(a.plan.stores);
  const one = async (store: RetrievalStore): Promise<StoreResult> => {
    const adapter = a.adapters.get(store);
    if (!adapter) return { out: skipped(store, 'not_applicable'), list: [] };
    if (a.denied?.has(store)) return { out: skipped(store, 'scope'), list: [] };
    if (!planned.has(store)) return { out: skipped(store, 'not_planned'), list: [] };
    return askOne(store, adapter, base);
  };
  const done = await Promise.all(RETRIEVAL_STORES.map(one));
  return { candidates: done.flatMap((d) => d.list), outcomes: done.map((d) => d.out) };
}
