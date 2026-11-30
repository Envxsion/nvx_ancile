/**
 * ------------------------------------------------------------------
 *  Title    |  Writing to Core's outbox
 *  Ref      |  IB1 section 6.2 · migration 0070_bus_outbox.sql
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A change and the message that tells everyone about it
 *           |  commit together or not at all: the caller passes the
 *           |  transaction its change runs in, and the message is a
 *           |  row in the same one.
 *  How      |  The message is built and checked by the bus (declared
 *           |  topic, valid payload, 8 KB), stamped with the privacy
 *           |  of its scope, and inserted. A topic that keeps only
 *           |  the latest per key (merge = latest) has one row per
 *           |  key: a burst updates the row instead of adding to it.
 *           |  The doorbell (NOTIFY, no payload) rings when the
 *           |  transaction commits. Over the cap, the change still
 *           |  commits: the message is dropped and counted, and
 *           |  Health says the bus is full (the tables are the truth,
 *           |  the bus only says something changed).
 * ------------------------------------------------------------------
 */

import { OUTBOX_CAP, OUTBOX_DOORBELL, type PayloadOf, type TopicName, topicOf } from '@nvx/contracts';
import type { Sql } from 'postgres';
import type { MemoryEventBus, PublishOptions } from '../events/bus';
import { logFor } from '../obs/logger';
import { bump } from './store';

const log = logFor('outbox');

export interface OutboxWriterOptions {
  bus: Pick<MemoryEventBus, 'prepare' | 'stampOf'>;
  cap?: number;
  now?: () => number;
}

export class CoreOutbox {
  private readonly cap: number;
  private readonly now: () => number;
  /** A soft count, looked at again once a second: the cap does not need to be exact. */
  private rows = 0;
  private checkedAt = Number.NEGATIVE_INFINITY;
  private warned = false;

  constructor(private readonly opts: OutboxWriterOptions) {
    this.cap = opts.cap ?? OUTBOX_CAP;
    this.now = opts.now ?? Date.now;
  }

  /**
   * Add a message in the caller's transaction. Resolves `queued`, or `dropped` when the outbox is full.
   * An invalid message throws (a bug in the caller), and the caller's transaction goes with it.
   */
  async enqueue<N extends TopicName>(
    tx: Sql,
    topic: N,
    payload: PayloadOf<N>,
    opts: PublishOptions = {},
  ): Promise<'queued' | 'dropped'> {
    const m = this.opts.bus.prepare(topic, payload, opts);
    const def = topicOf(topic);
    const collapsing = def.merge === 'latest' && m.key !== null;
    if (!collapsing && (await this.full(tx))) {
      await bump(tx, 'dropped:core');
      if (!this.warned) {
        this.warned = true;
        log.error({ topic, cap: this.cap }, 'the message bus is full; new messages are being dropped');
      }
      return 'dropped';
    }
    const privacy = await this.opts.bus.stampOf(m.scope);
    const at = m.at ? new Date(m.at) : new Date();
    const row = {
      id: m.id,
      topic: m.topic,
      v: m.v,
      key: m.key,
      collapsing,
      scope: tx.json(m.scope as never),
      privacy,
      principal: m.principal,
      trust: m.trust,
      trace_id: m.trace_id,
      cause: m.cause,
      correlation: m.correlation,
      payload: tx.json(m.payload as never),
      at,
    };
    await tx`
      insert into core.bus_outbox (id, topic, v, key, collapsing, scope, privacy, principal, trust,
                                   trace_id, cause, correlation, payload, at)
      values (${row.id}, ${row.topic}, ${row.v}, ${row.key}, ${row.collapsing}, ${row.scope}, ${row.privacy},
              ${row.principal}, ${row.trust}, ${row.trace_id}, ${row.cause}, ${row.correlation}, ${row.payload}, ${row.at})
      on conflict (topic, key) where collapsing do update set
        seq = nextval('core.bus_outbox_seq'), txid = (pg_current_xact_id()::text::bigint),
        id = excluded.id, v = excluded.v, scope = excluded.scope, privacy = excluded.privacy,
        principal = excluded.principal, trust = excluded.trust, trace_id = excluded.trace_id,
        cause = excluded.cause, correlation = excluded.correlation, payload = excluded.payload,
        at = excluded.at`;
    // Rung at commit, not now: NOTIFY inside a transaction waits for it.
    await tx`select pg_notify(${OUTBOX_DOORBELL.core}, '')`;
    this.rows += 1;
    return 'queued';
  }

  private async full(tx: Sql): Promise<boolean> {
    const t = this.now();
    if (t - this.checkedAt >= 1_000) {
      this.checkedAt = t;
      const r = await tx<{ n: string }[]>`select count(*)::text as n from core.bus_outbox`;
      this.rows = Number(r[0]?.n ?? 0);
      if (this.rows < this.cap) this.warned = false;
    }
    return this.rows >= this.cap;
  }
}
