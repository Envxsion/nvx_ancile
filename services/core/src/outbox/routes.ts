/**
 * ------------------------------------------------------------------
 *  Title    |  Routes: Knowledge's stream, and the bus in Health
 *  Ref      |  IB1 section 6.2 · docs/api.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  /internal/v1/bus/stream  Knowledge subscribes through
 *           |    Core: an SSE stream of Core's outbox from a cursor,
 *           |    under the service token. Knowledge never reads
 *           |    Core's schema.
 *           |  GET /api/v1/system/bus  the numbers and the parked
 *           |    messages, for Health.
 *           |  POST /api/v1/system/bus/parked/:service/:id/retry|dismiss
 *           |    the person's answer to a parked message (browser
 *           |    session only).
 *  How      |  The stream reads from the cursor it was given and then
 *           |  sleeps on Core's doorbell; a look-again timer runs only
 *           |  while a row waits on an open transaction. The first
 *           |  frame says whether the outbox has let go of rows the
 *           |  consumer has not seen (`gap`), so it can reconcile.
 *           |  The heartbeat is a comment every 60 s.
 * ------------------------------------------------------------------
 */

import { AncileError, canSubscribe, expandTopics, type OutboxMessage, topicOf } from '@nvx/contracts';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { Sql } from 'postgres';
import type { AppEnv } from '../app';
import type { MemoryEventBus } from '../events/bus';
import type { KnowledgeClient } from '../knowledge/client';
import { notFound } from '../obs/errors';
import { logFor } from '../obs/logger';
import { whyFailed } from './consume';
import type { OutboxRelay } from './relay';
import { messageOf } from './relay';
import { busStatus } from './status';
import {
  before,
  formatCursor,
  getCursor,
  type OutboxRow,
  parseCursor,
  positionOf,
  readSafe,
  settleParked,
} from './store';

const log = logFor('outbox');

const CONSUMERS = ['knowledge'] as const;
const PAGE = 100;
export const STREAM_HEARTBEAT_MS = 60_000;

export interface StreamDeps {
  sql: Sql;
  relay: Pick<OutboxRelay, 'onDoorbell'>;
  /** Told when a consumer connects, and whether the outbox let go of rows it had not seen. */
  onConnect?: (consumer: string, info: { gap: boolean }) => void;
  recheckMs?: number;
  heartbeatMs?: number;
}

const wire = (row: OutboxRow): OutboxMessage => ({
  id: row.id,
  topic: row.topic,
  v: row.v,
  key: row.key,
  scope: row.scope ?? {},
  privacy: row.privacy ?? 'standard',
  principal: row.principal,
  trust: row.trust,
  trace_id: row.trace_id,
  cause: row.cause,
  correlation: row.correlation,
  at: new Date(row.at).toISOString(),
  payload: row.payload,
});

const bad = (title: string, hint: string) =>
  new AncileError({ code: 'request.invalid', title, hint, status: 400, errorClass: 'permanent' });

/** Core's outbox, from a cursor, to a service that asks with the token (mounted under /internal/v1). */
export function busStreamRoutes(deps: StreamDeps) {
  const r = new Hono<AppEnv>();
  r.get('/bus/stream', async (c) => {
    const consumer = c.req.query('consumer') ?? '';
    if (!(CONSUMERS as readonly string[]).includes(consumer))
      throw bad('That is not a bus consumer', `The stream is for: ${CONSUMERS.join(', ')}.`);
    const from = parseCursor(c.req.header('last-event-id') ?? c.req.query('after'));
    if (!from) throw bad('That cursor is not one the bus gave out', 'Start again from the beginning.');
    const names = (c.req.query('topics') ?? '').split(',').filter(Boolean);
    let topics: string[] | undefined;
    if (names.length) {
      topics = expandTopics(names);
      // A service may read any declared topic; the check keeps the rule where the others are.
      for (const t of topics)
        if (!canSubscribe(topicOf(t), 'service'))
          throw bad(`${t} is not for services`, 'Pick another topic.');
    }
    const floor = await getCursor(deps.sql, 'pruned:core');
    const gap = before(from, floor);
    deps.onConnect?.(consumer, { gap });

    return streamSSE(c, async (stream) => {
      let rung = true;
      let wake: (() => void) | null = null;
      const ring = () => {
        rung = true;
        wake?.();
      };
      const off = deps.relay.onDoorbell(ring);
      stream.onAbort(() => {
        off();
        wake?.();
      });
      let at = from;
      try {
        await stream.writeSSE({ event: 'hello', data: JSON.stringify({ gap, floor: formatCursor(floor) }) });
        while (!stream.aborted) {
          rung = false;
          const { rows, blocked } = await readSafe(deps.sql, 'core', at, PAGE, topics);
          for (const row of rows) {
            if (stream.aborted) return;
            await stream.writeSSE({
              id: formatCursor(positionOf(row)),
              event: 'message',
              data: JSON.stringify(wire(row)),
            });
            at = positionOf(row);
          }
          if (rows.length === PAGE || rung) continue;
          // Nothing more now: sleep on the doorbell (or look again soon if a row waits on a transaction).
          const ms = blocked ? (deps.recheckMs ?? 250) : (deps.heartbeatMs ?? STREAM_HEARTBEAT_MS);
          const timed = await new Promise<boolean>((resolve) => {
            const t = setTimeout(() => {
              wake = null;
              resolve(true);
            }, ms);
            t.unref?.();
            wake = () => {
              clearTimeout(t);
              wake = null;
              resolve(false);
            };
          });
          if (timed && !blocked && !stream.aborted) await stream.write(': keep-alive\n\n');
        }
      } catch (err) {
        if (!stream.aborted) log.warn({ err: whyFailed(err), consumer }, 'the stream to a service ended');
      } finally {
        off();
      }
    });
  });
  return r;
}

export interface SystemDeps {
  sql: Sql;
  relay: Pick<OutboxRelay, 'cursor'>;
  bus: Pick<MemoryEventBus, 'relay'>;
  kn?: Pick<KnowledgeClient, 'get' | 'post'>;
}

/** Health's view of the bus, and the person's answer to a parked message (/api/v1). */
export function busSystemRoutes(deps: SystemDeps) {
  const r = new Hono<AppEnv>();
  r.get('/system/bus', async (c) => c.json(await busStatus(deps)));

  const act = (verb: 'retry' | 'dismiss') => async (c: import('hono').Context<AppEnv>) => {
    const service = c.req.param('service');
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id < 1 || (service !== 'core' && service !== 'knowledge'))
      throw notFound('That set-aside message');
    if (service === 'knowledge') {
      if (!deps.kn) throw notFound('That set-aside message');
      // Built apart from the call: this is a request to Knowledge, not a route of ours.
      const there = ['/bus/parked', String(id), verb].join('/');
      return c.json(await deps.kn.post(there));
    }
    const row = await settleParked(deps.sql, id, verb === 'retry' ? 'retried' : 'dismissed');
    if (!row) throw notFound('That set-aside message');
    // Only the relay's own messages can be run again from here; another consumer's is dismissed.
    if (verb === 'retry' && row.consumer.startsWith('relay:')) {
      // Run it again now. A failure parks it afresh, with the new reason.
      const message = row.message as OutboxRow;
      const source = row.consumer.endsWith('knowledge') ? 'knowledge' : 'core';
      const tried = await deps.bus
        .relay(
          messageOf(source, message),
          source === 'core' && message.privacy === 'private' ? 'private' : 'standard',
        )
        .then(() => null)
        .catch((err: unknown) => err);
      if (tried) {
        await deps.sql`update core.bus_parked set state = 'parked', error = ${whyFailed(tried)} where id = ${id}`;
        throw new AncileError({
          code: 'bus.parked',
          title: 'That message still could not be applied',
          hint: 'It stays set aside. Dismiss it, or update NVX Ancile and try again.',
          status: 409,
          errorClass: 'permanent',
        });
      }
    }
    return c.json({ ok: true });
  };
  r.post('/system/bus/parked/:service/:id/retry', act('retry'));
  r.post('/system/bus/parked/:service/:id/dismiss', act('dismiss'));
  return r;
}
