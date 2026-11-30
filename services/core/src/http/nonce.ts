/**
 * ------------------------------------------------------------------
 *  Title    |  A repeat does nothing twice
 *  Ref      |  0.2.0 row HD1 · docs/api.md (Nonces) · DESIGN.md §7.5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A click that lands twice, a retry after a dropped
 *           |  connection, a second window with the same intent: a
 *           |  request that starts something (a send, a regenerate, an
 *           |  edit, a lab run, a rerun, a backup) names itself with a
 *           |  client nonce. The first request with that nonce does the
 *           |  work; every repeat gets the first answer back and does
 *           |  nothing.
 *  How      |  nonceGuard() is middleware for the routes in NONCE_ROUTES.
 *           |  A request with the x-ancile-nonce header writes its row
 *           |  (core.request_nonces, keyed by a hash of the person, the
 *           |  route and the nonce) before the handler runs. When the
 *           |  handler answers 2xx the answer is stored with the row; any
 *           |  other answer releases the nonce, because nothing was
 *           |  done and a retry should try again. A repeat that arrives
 *           |  while the first is still being handled waits for it; a
 *           |  repeat that finds a row with no answer and nobody handling
 *           |  it (Core restarted in the middle) is told so, once, in
 *           |  plain words, and nothing runs.
 *  Note     |  A request without the header works as it always did, and
 *           |  a nonce on a route that does not take one is ignored.
 *           |  Rows are pruned a day after they are made, when the next
 *           |  nonce is written: no timer runs at rest. The stored answer
 *           |  is a response the caller could already read; the nonce
 *           |  grants nothing and is no credential.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { AncileError, NONCE_HEADER, NONCE_PATTERN, REPLAYED_HEADER } from '@nvx/contracts';
import type { MiddlewareHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Sql } from 'postgres';
import type { AppEnv } from '../app';
import { sessionOf } from '../events/window';
import { logFor } from '../obs/logger';

const log = logFor('http');

/** The routes that take a nonce (paths under /api/v1). Starting something, never reading it. */
export const NONCE_ROUTES: readonly RegExp[] = [
  /^\/threads\/[^/]+\/messages$/,
  /^\/messages\/[^/]+\/(regenerate|edit|lab)$/,
  /^\/runs\/[^/]+\/rerun$/,
  /^\/repos\/[^/]+\/runs\/[^/]+\/rerun$/,
  /^\/system\/backups$/,
];

/** How long a nonce is remembered. */
export const NONCE_TTL_MS = 24 * 60 * 60_000;
/** The most of an answer that is kept to hand back. */
const KEEP_BYTES = 1024 * 1024;

/** The first answer, as it was sent. */
export interface StoredAnswer {
  status: number;
  contentType: string | null;
  body: string;
}

export type NonceClaim =
  | { state: 'new' }
  | { state: 'done'; answer: StoredAnswer }
  /** Written, with no answer: being handled now, or cut off by a restart. */
  | { state: 'pending' };

export interface NonceStore {
  /** Take the nonce for this route, or say what became of it. */
  claim(key: string, route: string): Promise<NonceClaim>;
  /** The handler answered: keep the answer for repeats. */
  finish(key: string, answer: StoredAnswer): Promise<void>;
  /** The handler did not do it: let the nonce go, so a retry tries again. */
  release(key: string): Promise<void>;
}

export class PgNonceStore implements NonceStore {
  constructor(private readonly sql: Sql) {}

  async claim(key: string, route: string): Promise<NonceClaim> {
    for (let tries = 0; tries < 3; tries++) {
      const made = await this.sql`
        insert into core.request_nonces (key, route) values (${key}, ${route})
        on conflict (key) do nothing returning key`;
      if (made.length) {
        void this.prune();
        return { state: 'new' };
      }
      const [row] = await this.sql<
        { status: number | null; content_type: string | null; body: string | null }[]
      >`
        select status, content_type, body from core.request_nonces where key = ${key}`;
      // Pruned between the two statements: try again from the top.
      if (!row) continue;
      if (row.status === null) return { state: 'pending' };
      return {
        state: 'done',
        answer: { status: row.status, contentType: row.content_type, body: row.body ?? '' },
      };
    }
    return { state: 'pending' };
  }

  async finish(key: string, a: StoredAnswer): Promise<void> {
    await this.sql`
      update core.request_nonces set status = ${a.status}, content_type = ${a.contentType}, body = ${a.body}, done_at = now()
      where key = ${key}`;
  }

  async release(key: string): Promise<void> {
    await this.sql`delete from core.request_nonces where key = ${key}`;
  }

  private async prune(): Promise<void> {
    await this
      .sql`delete from core.request_nonces where created_at < now() - ${NONCE_TTL_MS} * interval '1 millisecond'`.catch(
      (err: unknown) => log.warn({ err: (err as Error).message }, 'could not prune old nonces'),
    );
  }
}

/** The same semantics in memory, for unit tests. */
export class MemoryNonceStore implements NonceStore {
  readonly rows = new Map<string, { route: string; answer: StoredAnswer | null; at: number }>();
  now = () => Date.now();

  async claim(key: string, route: string): Promise<NonceClaim> {
    for (const [k, v] of this.rows) if (this.now() - v.at > NONCE_TTL_MS) this.rows.delete(k);
    const row = this.rows.get(key);
    if (!row) {
      this.rows.set(key, { route, answer: null, at: this.now() });
      return { state: 'new' };
    }
    return row.answer ? { state: 'done', answer: row.answer } : { state: 'pending' };
  }

  async finish(key: string, answer: StoredAnswer): Promise<void> {
    const row = this.rows.get(key);
    if (row) row.answer = answer;
  }

  async release(key: string): Promise<void> {
    this.rows.delete(key);
  }
}

export const nonceInvalid = () =>
  new AncileError({
    code: 'request.nonce_invalid',
    title: 'That request carries a malformed nonce',
    hint: 'A nonce is 16 to 64 letters, digits, "-" or "_". Make a new one for each thing you start.',
    status: 400,
    errorClass: 'permanent',
  });

export const nonceInterrupted = () =>
  new AncileError({
    code: 'request.nonce_interrupted',
    title: 'The first try was cut off, so this was not done again',
    hint: 'NVX Ancile restarted while it was handling that request. Check the thread, then send it again if it is not there.',
    status: 409,
    errorClass: 'permanent',
  });

const hashKey = (session: string, path: string, nonce: string) =>
  createHash('sha256').update(`${session}\u0000POST ${path}\u0000${nonce}`).digest('hex');

/** Middleware for /api/v1: gives the routes in NONCE_ROUTES their exactly-once behaviour. */
export function nonceGuard(
  store: NonceStore,
  routes: readonly RegExp[] = NONCE_ROUTES,
): MiddlewareHandler<AppEnv> {
  /** Nonces this process is handling now, so a repeat waits for the first instead of guessing. */
  const inflight = new Map<string, Promise<void>>();

  return async (c, next) => {
    if (c.req.method !== 'POST') return next();
    const nonce = c.req.header(NONCE_HEADER);
    if (nonce === undefined) return next();
    const path = c.req.path.replace(/^\/api\/v1/, '');
    if (!routes.some((r) => r.test(path))) return next();
    if (!NONCE_PATTERN.test(nonce)) throw nonceInvalid();
    const key = hashKey(sessionOf(c), path, nonce);

    for (let waits = 0; waits < 3; waits++) {
      const claim = await store.claim(key, path);
      if (claim.state === 'done') {
        c.header(REPLAYED_HEADER, '1');
        log.info({ route: path }, 'a repeated request was answered with the first result');
        return c.body(claim.answer.body, claim.answer.status as ContentfulStatusCode, {
          ...(claim.answer.contentType && { 'content-type': claim.answer.contentType }),
          [REPLAYED_HEADER]: '1',
        });
      }
      if (claim.state === 'pending') {
        const first = inflight.get(key);
        if (!first) throw nonceInterrupted();
        // The first is still being handled: wait for it, then look again (it either answered or let go).
        await first;
        continue;
      }
      let finished!: () => void;
      inflight.set(
        key,
        new Promise<void>((resolve) => {
          finished = resolve;
        }),
      );
      try {
        await next();
        const res = c.res;
        if (res.status >= 200 && res.status < 300) {
          const text = await res.clone().text();
          await store.finish(key, {
            status: res.status,
            contentType: res.headers.get('content-type'),
            // Far bigger than any answer to these routes; a repeat then still learns that it was done.
            body: text.length <= KEEP_BYTES ? text : '{"replayed":true}',
          });
        } else await store.release(key);
      } catch (err) {
        await store.release(key).catch(() => undefined);
        throw err;
      } finally {
        inflight.delete(key);
        finished();
      }
      return;
    }
    throw nonceInterrupted();
  };
}
