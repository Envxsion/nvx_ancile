/**
 * ------------------------------------------------------------------
 *  Title    |  The relay: Core is the only broker
 *  Ref      |  IB1 section 6.2 and 10 · events/bus.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read both outboxes in order and hand each message to
 *           |  the in-process bus, which fans it out to the windows
 *           |  and Core's own parts. Knowledge writes its outbox,
 *           |  Core only reads it.
 *  How      |  The loop, per outbox:
 *           |    1. read from the cursor, in (txid, seq) order, up to
 *           |       the first row an open transaction could still
 *           |       precede (store.ts readSafe);
 *           |    2. hand each row to bus.relay, which checks it
 *           |       against its topic again and stamps privacy from
 *           |       the scope (a row can become private since it was
 *           |       written, never less so); a row that fails three
 *           |       times, with backoff, is parked and the loop moves
 *           |       on;
 *           |    3. save the cursor after each batch, and go again
 *           |       until the outbox is empty;
 *           |    4. sleep. The doorbell (NOTIFY with no payload) wakes
 *           |       it, and so does a (re)connect of its listener, so
 *           |       a doorbell missed while disconnected is made up
 *           |       from the cursor. Nothing polls at rest.
 *           |  The only timer is a short look-again while a row is
 *           |  waiting on an open transaction, or after a database
 *           |  error; it ends when the wait does.
 *  Note     |  Delivery to the in-process bus is at least once: a
 *           |  crash between a batch and its cursor replays that
 *           |  batch, and the relay drops an id it has just sent.
 *           |  Per-key order holds (one writer per key at a time);
 *           |  there is no global order. A cursor that is ahead of
 *           |  the database (restored into a new cluster) is reset.
 * ------------------------------------------------------------------
 */

import { AncileError, OUTBOX_BATCH, OUTBOX_DOORBELL, type OutboxService, topicOf } from '@nvx/contracts';
import type { Sql } from 'postgres';
import type { MemoryEventBus, RelayedMessage } from '../events/bus';
import { logFor } from '../obs/logger';
import { type RetryOptions, whyFailed, withRetries } from './consume';
import {
  before,
  getCursor,
  horizon,
  ORIGIN,
  type OutboxRow,
  type Position,
  park,
  positionOf,
  pruneCore,
  readSafe,
  setCursor,
} from './store';

const log = logFor('outbox');

const ORDER: readonly OutboxService[] = ['core', 'knowledge'];
const SEEN = 4_096;

export interface RelayOptions {
  sql: Sql;
  bus: Pick<MemoryEventBus, 'relay' | 'stampOf'>;
  sources?: readonly OutboxService[];
  batch?: number;
  retry?: RetryOptions;
  /** How soon to look again while a row waits on an open transaction. Default 250 ms. */
  recheckMs?: number;
  /** The most that wait grows to after a database error. Default 15 s. */
  errorMaxMs?: number;
  /** Prune after a delivery at most this often. Default an hour. */
  pruneEveryMs?: number;
  now?: () => number;
}

export interface RelayStats {
  relayed: number;
  parked: number;
  /** Rows replayed that the relay had just sent. */
  duplicates: number;
  /** Times a row waited on an open transaction. */
  waited: number;
  errors: number;
  lastError: string | null;
}

export class OutboxRelay {
  private readonly sql: Sql;
  private readonly bus: Pick<MemoryEventBus, 'relay' | 'stampOf'>;
  private readonly sources: readonly OutboxService[];
  private readonly batch: number;
  private readonly retry: RetryOptions;
  private readonly recheckMs: number;
  private readonly errorMaxMs: number;
  private readonly pruneEveryMs: number;
  private readonly now: () => number;
  private readonly seen = new Set<string>();
  private readonly bells = new Set<() => void>();
  private cursors = new Map<OutboxService, Position>();
  private pumping: Promise<void> | null = null;
  private dirty = false;
  private stopped = true;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private errorStreak = 0;
  private unlisten: (() => Promise<void>)[] = [];
  private lastPrune = 0;
  readonly counts: RelayStats = {
    relayed: 0,
    parked: 0,
    duplicates: 0,
    waited: 0,
    errors: 0,
    lastError: null,
  };

  constructor(opts: RelayOptions) {
    this.sql = opts.sql;
    this.bus = opts.bus;
    this.sources = opts.sources ?? ORDER;
    this.batch = opts.batch ?? OUTBOX_BATCH;
    this.retry = opts.retry ?? {};
    this.recheckMs = opts.recheckMs ?? 250;
    this.errorMaxMs = opts.errorMaxMs ?? 15_000;
    this.pruneEveryMs = opts.pruneEveryMs ?? 3_600_000;
    this.now = opts.now ?? Date.now;
  }

  /** Listen for the doorbells, read what is already there, and keep going. */
  async start(): Promise<void> {
    if (!this.stopped) return;
    this.stopped = false;
    await this.load();
    for (const service of this.sources) {
      const meta = await this.sql.listen(
        OUTBOX_DOORBELL[service],
        () => {
          if (service === 'core') for (const bell of this.bells) bell();
          this.ring();
        },
        // Called when the listener is up, and again after every reconnect: whatever rang while it was
        // away is found from the cursor.
        () => this.ring(),
      );
      this.unlisten.push(() => meta.unlisten());
    }
    this.ring();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const off = this.unlisten;
    this.unlisten = [];
    await Promise.all(off.map((f) => f().catch(() => undefined)));
    await this.pumping?.catch(() => undefined);
  }

  /** Something may have been written. Cheap to call as often as you like. */
  ring(): void {
    if (this.stopped) return;
    this.dirty = true;
    if (this.pumping) return;
    this.pumping = this.loop().finally(() => {
      this.pumping = null;
    });
  }

  /** Resolves when the relay has caught up with everything it can pass on now. */
  async idle(): Promise<void> {
    while (this.pumping) await this.pumping;
  }

  /** Called when Core's own outbox rings (the stream to Knowledge wakes on it). */
  onDoorbell(fn: () => void): () => void {
    this.bells.add(fn);
    return () => this.bells.delete(fn);
  }

  /** Whether a look-again timer is armed (it is not, at rest). */
  get waiting(): boolean {
    return this.timer !== null;
  }

  cursor(service: OutboxService): Position {
    return this.cursors.get(service) ?? ORIGIN;
  }

  /* ---- the loop ---- */

  private async load(): Promise<void> {
    const top = BigInt(await horizon(this.sql));
    for (const service of this.sources) {
      let at = await getCursor(this.sql, `relay:${service}`);
      if (BigInt(at.txid) > top) {
        // The rows came from another cluster (a restore): their transaction numbers mean nothing here.
        log.warn(
          { source: service, cursor: at.txid, database: top.toString() },
          'the bus cursor is ahead of the database; starting from the beginning',
        );
        at = ORIGIN;
        await setCursor(this.sql, `relay:${service}`, at);
      }
      this.cursors.set(service, at);
    }
  }

  private async loop(): Promise<void> {
    while (this.dirty && !this.stopped) {
      this.dirty = false;
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      let again: number | null = null;
      try {
        for (const service of this.sources) {
          const wait = await this.drain(service);
          if (wait) again = this.recheckMs;
        }
        this.errorStreak = 0;
        await this.maybePrune();
      } catch (err) {
        // The database went away, or a query failed: look again, backing off. A reconnect rings too.
        this.errorStreak += 1;
        this.counts.errors += 1;
        this.counts.lastError = whyFailed(err);
        log.warn(
          { err: this.counts.lastError, streak: this.errorStreak },
          'the relay could not read an outbox',
        );
        again = Math.min(this.errorMaxMs, 500 * 2 ** Math.min(this.errorStreak, 6));
      }
      if (again !== null && !this.stopped) {
        this.timer = setTimeout(() => {
          this.timer = null;
          this.ring();
        }, again);
        this.timer.unref?.();
      }
    }
  }

  /** Pass on everything safe in one outbox. True when a row is waiting on an open transaction. */
  private async drain(service: OutboxService): Promise<boolean> {
    let at = this.cursors.get(service) ?? ORIGIN;
    for (;;) {
      if (this.stopped) return false;
      const { rows, blocked } = await readSafe(this.sql, service, at, this.batch);
      for (const row of rows) {
        if (this.stopped) return false;
        await this.deliver(service, row);
        at = positionOf(row);
      }
      if (rows.length) {
        this.cursors.set(service, at);
        await setCursor(this.sql, `relay:${service}`, at);
      }
      if (blocked) {
        this.counts.waited += 1;
        return true;
      }
      if (rows.length < this.batch) return false;
    }
  }

  private async deliver(service: OutboxService, row: OutboxRow): Promise<void> {
    if (this.seen.has(row.id)) {
      this.counts.duplicates += 1;
      return;
    }
    const tried = await withRetries(async () => {
      const floor = await this.floorOf(service, row);
      await this.bus.relay(messageOf(service, row), floor);
    }, this.retry);
    if (tried.ok) {
      this.counts.relayed += 1;
      this.seen.add(row.id);
      if (this.seen.size > SEEN) this.seen.delete(this.seen.values().next().value as string);
      return;
    }
    this.counts.parked += 1;
    await park(this.sql, {
      consumer: `relay:${service}`,
      message_id: row.id,
      topic: row.topic,
      error: whyFailed(tried.error),
      attempts: tried.attempts,
      message: { ...row, payload: row.payload },
    });
    log.warn(
      { source: service, topic: row.topic, message_id: row.id, attempts: tried.attempts },
      'a message could not be passed on and was set aside',
    );
  }

  /**
   * The least private a row may be treated as. Core stamped its own rows when it wrote them. A source in
   * Knowledge can be in several notebooks, so Knowledge lists them (`scope.notebooks`) and the row is
   * private if any one is; a list it had to cut short, or that cannot be read, counts as private.
   */
  private async floorOf(service: OutboxService, row: OutboxRow): Promise<'private' | 'standard'> {
    if (service === 'core') return row.privacy === 'private' ? 'private' : 'standard';
    const scope = (row.scope ?? {}) as { notebooks?: unknown; notebooks_truncated?: unknown };
    if (scope.notebooks_truncated === true) return 'private';
    if (scope.notebooks === undefined) return 'standard';
    if (!Array.isArray(scope.notebooks) || scope.notebooks.some((n) => typeof n !== 'string'))
      return 'private';
    for (const notebook of scope.notebooks as string[])
      if ((await this.bus.stampOf({ notebook })) === 'private') return 'private';
    return 'standard';
  }

  private async maybePrune(): Promise<void> {
    const t = this.now();
    if (t - this.lastPrune < this.pruneEveryMs) return;
    this.lastPrune = t;
    const cursor = this.cursors.get('core') ?? ORIGIN;
    if (before(ORIGIN, cursor)) await pruneCore(this.sql, cursor, t);
  }
}

/** An outbox row as the bus takes it. A row from Knowledge is held to what Knowledge may say. */
export function messageOf(service: OutboxService, row: OutboxRow): RelayedMessage {
  const def = topicOf(row.topic);
  if (service === 'knowledge' && !def.publishers.includes('knowledge'))
    throw new AncileError({
      code: 'bus.publisher_not_allowed',
      title: `Knowledge may not publish ${row.topic}`,
      hint: 'Only the service a topic names as its publisher may write it to its outbox.',
      status: 403,
      errorClass: 'permanent',
      context: { topic: row.topic },
    });
  return {
    id: row.id,
    topic: row.topic,
    v: row.v,
    key: row.key,
    scope: scopeOf(service, row),
    // Whoever wrote the row, a service's messages carry that service's name and the topic's own trust.
    principal: service === 'knowledge' ? 'service:knowledge' : row.principal,
    trust: service === 'knowledge' ? def.trust : row.trust,
    trace_id: row.trace_id,
    cause: row.cause,
    correlation: row.correlation,
    payload: row.payload,
    at: new Date(row.at).toISOString(),
  };
}

/** The envelope's scope: Knowledge's list of notebooks stands for the first of them (privacy is decided from all). */
function scopeOf(service: OutboxService, row: OutboxRow): RelayedMessage['scope'] {
  const scope = (row.scope ?? {}) as Record<string, unknown>;
  if (service !== 'knowledge') return scope as RelayedMessage['scope'];
  const first = Array.isArray(scope.notebooks) ? scope.notebooks[0] : undefined;
  return typeof first === 'string' ? { notebook: first } : {};
}
