/**
 * ------------------------------------------------------------------
 *  Title    |  The outbox tables: reading, cursors, parked messages
 *  Ref      |  IB1 section 6.2 · migration 0070_bus_outbox.sql
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The SQL under the relay, the stream to Knowledge and
 *           |  Health: read an outbox in order, keep a cursor, park a
 *           |  message, prune what is old, count what is there.
 *  How      |  A position is (txid, seq): the transaction that wrote
 *           |  the row and its number. Rows are read in that order and
 *           |  only below the oldest open transaction, so a row whose
 *           |  transaction commits late is never stepped over; when the
 *           |  next row is not yet safe, `blocked` says so and the
 *           |  caller looks again shortly (the only time anything waits
 *           |  on a timer). Core's outbox is written by Core; Knowledge's
 *           |  is only read here.
 *  Note     |  Positions travel as strings (bigint columns), and as
 *           |  "txid.seq" in the stream to Knowledge.
 * ------------------------------------------------------------------
 */

import { OUTBOX_CAP, type OutboxService, TOPICS } from '@nvx/contracts';
import type { Sql } from 'postgres';

export interface Position {
  txid: string;
  seq: string;
}
export const ORIGIN: Position = { txid: '0', seq: '0' };

export const TABLE: Record<OutboxService, string> = {
  core: 'core.bus_outbox',
  knowledge: 'knowledge.bus_outbox',
};

export interface OutboxRow {
  seq: string;
  txid: string;
  id: string;
  topic: string;
  v: number;
  key: string | null;
  scope: { notebook?: string; project?: string; thread?: string };
  privacy: 'private' | 'standard' | null;
  principal: string;
  trust: string;
  trace_id: string | null;
  cause: string | null;
  correlation: string | null;
  payload: unknown;
  at: string | Date;
  safe: boolean;
}

export const positionOf = (r: Pick<OutboxRow, 'txid' | 'seq'>): Position => ({ txid: r.txid, seq: r.seq });

export const formatCursor = (p: Position): string => `${p.txid}.${p.seq}`;
export function parseCursor(raw: string | undefined | null): Position | null {
  if (raw === undefined || raw === null || raw === '') return ORIGIN;
  const m = /^(\d{1,19})\.(\d{1,19})$/.exec(raw);
  return m ? { txid: m[1] as string, seq: m[2] as string } : null;
}
export const before = (a: Position, b: Position): boolean =>
  BigInt(a.txid) < BigInt(b.txid) || (a.txid === b.txid && BigInt(a.seq) < BigInt(b.seq));

/** The table or schema is not there (Knowledge has not migrated yet): nothing to read. */
export const isAbsent = (err: unknown): boolean => {
  const code = (err as { code?: string } | null)?.code;
  return code === '42P01' || code === '3F000';
};

const COLUMNS = `seq::text as seq, txid::text as txid, id, topic, v, key, scope, privacy, principal, trust,
  trace_id, cause, correlation, payload, at,
  (txid < (pg_snapshot_xmin(pg_current_snapshot())::text::bigint)) as safe`;

/**
 * Rows after `after`, in order, up to the first one that is not safe to pass yet. `blocked` means such a
 * row exists: its transaction (or an older one) is still open.
 */
export async function readSafe(
  sql: Sql,
  service: OutboxService,
  after: Position,
  limit: number,
  topics?: readonly string[],
): Promise<{ rows: OutboxRow[]; blocked: boolean }> {
  let rows: OutboxRow[];
  try {
    const filter = topics?.length ? 'and topic = any($4::text[])' : '';
    const args: (string | number | string[])[] = [after.txid, after.seq, limit];
    if (topics?.length) args.push([...topics]);
    rows = await sql.unsafe<OutboxRow[]>(
      // `o.` matters: ORDER BY txid would sort the text column of the same name in the select list.
      `select ${COLUMNS} from ${TABLE[service]} as o
       where (o.txid, o.seq) > ($1::bigint, $2::bigint) ${filter}
       order by o.txid, o.seq limit $3`,
      args as never,
    );
  } catch (err) {
    if (isAbsent(err)) return { rows: [], blocked: false };
    throw err;
  }
  const cut = rows.findIndex((r) => !r.safe);
  return cut < 0 ? { rows, blocked: false } : { rows: rows.slice(0, cut), blocked: true };
}

/* ---- cursors ------------------------------------------------------------------ */

export async function getCursor(sql: Sql, name: string): Promise<Position> {
  const r = await sql<{ txid: string; seq: string }[]>`
    select txid::text as txid, seq::text as seq from core.bus_cursors where name = ${name}`;
  return r[0] ? { txid: r[0].txid, seq: r[0].seq } : ORIGIN;
}

export async function setCursor(sql: Sql, name: string, p: Position): Promise<void> {
  await sql`
    insert into core.bus_cursors (name, txid, seq) values (${name}, ${p.txid}, ${p.seq})
    on conflict (name) do update set txid = excluded.txid, seq = excluded.seq, updated_at = now()`;
}

/** The highest position the database has ever handed out, as far as a reader can tell: the oldest open transaction. */
export async function horizon(sql: Sql): Promise<string> {
  const r = await sql<
    { h: string }[]
  >`select (pg_snapshot_xmin(pg_current_snapshot())::text::bigint)::text as h`;
  return (r[0] as { h: string }).h;
}

/* ---- counters ------------------------------------------------------------------ */

export async function bump(sql: Sql, name: string, by = 1): Promise<void> {
  await sql`
    insert into core.bus_counters (name, n) values (${name}, ${by})
    on conflict (name) do update set n = core.bus_counters.n + ${by}`;
}

export async function counter(sql: Sql, name: string): Promise<number> {
  const r = await sql<{ n: string }[]>`select n::text as n from core.bus_counters where name = ${name}`;
  return Number(r[0]?.n ?? 0);
}

/* ---- parked messages -------------------------------------------------------------- */

export interface ParkInput {
  consumer: string;
  message_id: string;
  topic: string;
  error: string;
  attempts: number;
  /** The message as the consumer saw it, so a retry can run it again. */
  message: unknown;
}

export async function park(sql: Sql, p: ParkInput): Promise<void> {
  await sql`
    insert into core.bus_parked (consumer, message_id, topic, error, attempts, message)
    values (${p.consumer}, ${p.message_id}, ${p.topic}, ${p.error.slice(0, 400)}, ${p.attempts}, ${sql.json(p.message as never)})
    on conflict (consumer, message_id) do update
      set error = excluded.error, attempts = excluded.attempts, state = 'parked', parked_at = now()`;
}

export interface ParkedRow {
  id: string;
  consumer: string;
  message_id: string;
  topic: string;
  error: string;
  attempts: number;
  message: unknown;
  parked_at: Date;
}

export async function listParked(sql: Sql, limit = 50): Promise<ParkedRow[]> {
  return sql<ParkedRow[]>`
    select id::text as id, consumer, message_id, topic, error, attempts, message, parked_at
    from core.bus_parked where state = 'parked' order by parked_at desc limit ${limit}`;
}

export async function parkedCount(sql: Sql): Promise<number> {
  const r = await sql<
    { n: string }[]
  >`select count(*)::text as n from core.bus_parked where state = 'parked'`;
  return Number(r[0]?.n ?? 0);
}

export async function settleParked(
  sql: Sql,
  id: number,
  state: 'retried' | 'dismissed',
): Promise<ParkedRow | null> {
  const r = await sql<ParkedRow[]>`
    update core.bus_parked set state = ${state} where id = ${id} and state = 'parked'
    returning id::text as id, consumer, message_id, topic, error, attempts, message, parked_at`;
  return r[0] ?? null;
}

/* ---- numbers ---------------------------------------------------------------------- */

export interface OutboxCount {
  rows: number;
  waiting: number;
}

/** Rows in an outbox, and how many are past the relay's cursor. Zero for a table that is not there. */
export async function countOutbox(sql: Sql, service: OutboxService, cursor: Position): Promise<OutboxCount> {
  try {
    const r = await sql.unsafe<{ rows: string; waiting: string }[]>(
      `select count(*)::text as rows,
              count(*) filter (where (txid, seq) > ($1::bigint, $2::bigint))::text as waiting
       from ${TABLE[service]}`,
      [cursor.txid, cursor.seq] as never,
    );
    return { rows: Number(r[0]?.rows ?? 0), waiting: Number(r[0]?.waiting ?? 0) };
  } catch (err) {
    if (isAbsent(err)) return { rows: 0, waiting: 0 };
    throw err;
  }
}

export const isFull = (rows: number, cap = OUTBOX_CAP): boolean => rows >= cap;

/* ---- pruning ------------------------------------------------------------------------ */

const DAY_MS = 86_400_000;

/**
 * Remove what the relay has passed and the topic's retention has outlived, from Core's own outbox; the ids
 * consumers applied (kept as long as the outbox keeps the message); and settled parked messages after a
 * month. Returns the rows removed from the outbox.
 */
export async function pruneCore(sql: Sql, cursor: Position, now = Date.now()): Promise<number> {
  const byDays = new Map<number, string[]>();
  for (const t of Object.values(TOPICS)) {
    const list = byDays.get(t.retention_days) ?? [];
    list.push(t.name);
    byDays.set(t.retention_days, list);
  }
  const known = Object.keys(TOPICS);
  let removed = 0;
  let top: Position | null = null;
  const take = (rows: { txid: string; seq: string }[]) => {
    removed += rows.length;
    for (const r of rows) {
      const p = positionOf(r);
      if (!top || before(top, p)) top = p;
    }
  };
  for (const [days, names] of byDays) {
    const cutoff = new Date(now - days * DAY_MS);
    take(
      await sql<{ txid: string; seq: string }[]>`
        delete from core.bus_outbox
        where topic = any(${names}) and (txid, seq) <= (${cursor.txid}::bigint, ${cursor.seq}::bigint)
          and at < ${cutoff}
        returning txid::text as txid, seq::text as seq`,
    );
  }
  // A topic this build no longer declares: kept for the default week, then let go.
  take(
    await sql<{ txid: string; seq: string }[]>`
      delete from core.bus_outbox
      where topic <> all(${known}) and (txid, seq) <= (${cursor.txid}::bigint, ${cursor.seq}::bigint)
        and at < ${new Date(now - 7 * DAY_MS)}
      returning txid::text as txid, seq::text as seq`,
  );
  if (top) {
    const floor = await getCursor(sql, 'pruned:core');
    if (before(floor, top)) await setCursor(sql, 'pruned:core', top);
  }
  await sql`delete from core.bus_inbox where applied_at < ${new Date(now - 7 * DAY_MS)}`;
  await sql`delete from core.bus_parked where state <> 'parked' and parked_at < ${new Date(now - 30 * DAY_MS)}`;
  return removed;
}
