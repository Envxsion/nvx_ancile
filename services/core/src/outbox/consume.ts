/**
 * ------------------------------------------------------------------
 *  Title    |  Consuming a message once, and parking a poison one
 *  Ref      |  IB1 section 6.2, invariant 4 (applied once)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The two rules every durable consumer follows: it
 *           |  applies a message id once, and it never lets one bad
 *           |  message jam the stream.
 *  How      |  applyOnce writes an inbox row (unique on consumer and
 *           |  message id) in the same transaction as the effect, so a
 *           |  replay finds the row and does nothing, and a failed
 *           |  effect leaves no row. consume tries a message three
 *           |  times with backoff; a third failure parks it (a Health
 *           |  entry) and returns, so the caller moves on.
 *  Note     |  A parked message keeps the error's words, never the
 *           |  message's content, in Health.
 * ------------------------------------------------------------------
 */

import { AncileError, OUTBOX_MAX_ATTEMPTS } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { logFor } from '../obs/logger';
import { park } from './store';

const log = logFor('outbox');

/** The wait before the next try, by the number of tries so far. */
export const BACKOFF_MS: readonly number[] = [250, 1_000];

export interface RetryOptions {
  attempts?: number;
  delaysMs?: readonly number[];
  sleep?: (ms: number) => Promise<void>;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What a person may read about a failure: an AncileError's title, or the error's own first words. */
export function whyFailed(err: unknown): string {
  if (err instanceof AncileError) return `${err.code}: ${err.title}`.slice(0, 300);
  return (err instanceof Error ? err.message : String(err)).slice(0, 300);
}

export type Tried<T> = { ok: true; value: T } | { ok: false; error: unknown; attempts: number };

/** Run `fn` up to `attempts` times with backoff. Never throws. */
export async function withRetries<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<Tried<T>> {
  const attempts = opts.attempts ?? OUTBOX_MAX_ATTEMPTS;
  const delays = opts.delaysMs ?? BACKOFF_MS;
  const sleep = opts.sleep ?? wait;
  let last: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      return { ok: true, value: await fn() };
    } catch (err) {
      last = err;
      if (i < attempts) await sleep(delays[Math.min(i - 1, delays.length - 1)] ?? 0);
    }
  }
  return { ok: false, error: last, attempts };
}

/** Run `effect` once for this consumer and message id, in one transaction with the inbox row. */
export async function applyOnce<T>(
  sql: Sql,
  consumer: string,
  messageId: string,
  effect: (tx: Sql) => Promise<T>,
): Promise<{ applied: true; value: T } | { applied: false }> {
  const out = await sql.begin(async (tx) => {
    const mark = await tx`
      insert into core.bus_inbox (consumer, message_id) values (${consumer}, ${messageId})
      on conflict do nothing returning 1 as one`;
    if (mark.length === 0) return { applied: false } as const;
    return { applied: true, value: await effect(tx as unknown as Sql) } as const;
  });
  return out as { applied: true; value: T } | { applied: false };
}

export interface ConsumedMessage {
  id: string;
  topic: string;
}

/**
 * Apply a message for a durable consumer: once, with three tries, and parked after that. Resolves
 * `applied`, `duplicate` (already applied) or `parked`; it does not throw for a failing message.
 */
export async function consume<T = void>(
  sql: Sql,
  consumer: string,
  message: ConsumedMessage & Record<string, unknown>,
  effect: (tx: Sql) => Promise<T>,
  opts: RetryOptions = {},
): Promise<'applied' | 'duplicate' | 'parked'> {
  const tried = await withRetries(() => applyOnce(sql, consumer, message.id, effect), opts);
  if (tried.ok) return tried.value.applied ? 'applied' : 'duplicate';
  await park(sql, {
    consumer,
    message_id: message.id,
    topic: message.topic,
    error: whyFailed(tried.error),
    attempts: tried.attempts,
    message,
  });
  log.warn(
    { consumer, topic: message.topic, message_id: message.id, attempts: tried.attempts },
    'a message could not be applied and was set aside',
  );
  return 'parked';
}
