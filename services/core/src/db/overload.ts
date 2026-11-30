/**
 * ------------------------------------------------------------------
 *  Title    |  When the database is overloaded
 *  Ref      |  0.2.0 row HD1 · DESIGN.md §7.6 · docs/self-healing.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  "Too many connections" is the database asking to be
 *           |  left alone for a moment. Asking again at once, from
 *           |  every loop that wants it, makes it worse and ends with
 *           |  a process that crashes and restarts into the same wall.
 *           |  Core backs off instead: the worker stops claiming, says
 *           |  so once, and tries again after a growing, jittered wait.
 *  How      |  isOverload() reads the SQLSTATE (53300 too many
 *           |  connections, 53200 out of memory, 53400 limit exceeded,
 *           |  57P03 cannot connect now) or the server's words.
 *           |  OverloadBackoff keeps the failures in a row and the
 *           |  moment before which nothing asks again, with full
 *           |  jitter from packages/resilience (backoffDelay).
 *  Note     |  A run that was working when this happened is not failed
 *           |  for it: the database could not take its writes, so its
 *           |  lease lapses and the sweeper decides what it was.
 * ------------------------------------------------------------------
 */

import { backoffDelay, type RetryPolicy } from '@nvx/resilience';

const OVERLOAD_CODES = new Set(['53300', '53200', '53400', '57P03']);
const OVERLOAD_WORDS =
  /too many (clients|connections)|remaining connection slots|connection limit|cannot connect now|the database system is (starting up|shutting down)/i;

/** Did the database say it has too much to do (as opposed to a query that is wrong)? */
export function isOverload(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown; cause?: unknown };
  if (typeof e.code === 'string' && OVERLOAD_CODES.has(e.code)) return true;
  if (typeof e.message === 'string' && OVERLOAD_WORDS.test(e.message)) return true;
  return e.cause !== undefined && e.cause !== err ? isOverload(e.cause) : false;
}

export const OVERLOAD_RETRY: RetryPolicy = {
  baseMs: 250,
  factor: 2,
  capMs: 30_000,
  maxAttempts: Number.MAX_SAFE_INTEGER,
};

export class OverloadBackoff {
  private failures = 0;
  private until = 0;

  constructor(
    private readonly now: () => number = Date.now,
    private readonly random: () => number = Math.random,
    private readonly policy: RetryPolicy = OVERLOAD_RETRY,
  ) {}

  /** The database said no: nothing asks again until the wait this returns (ms) has passed. */
  hit(): number {
    this.failures += 1;
    const wait = Math.max(1, backoffDelay(this.failures, this.policy, this.random));
    this.until = this.now() + wait;
    return wait;
  }

  /** The database answered: forget the failures. True when it had been failing, so the recovery is said once. */
  ok(): boolean {
    const was = this.failures > 0;
    this.failures = 0;
    this.until = 0;
    return was;
  }

  /** Milliseconds until it is polite to ask again; 0 when it is now. */
  remaining(): number {
    return Math.max(0, this.until - this.now());
  }

  /** Failures in a row (0 when well). */
  get streak(): number {
    return this.failures;
  }
}
