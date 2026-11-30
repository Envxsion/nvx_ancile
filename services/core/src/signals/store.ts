/**
 * ------------------------------------------------------------------
 *  Title    |  The signal store
 *  Ref      |  IL1a · DESIGN.md §11.7 · 0073_signals.sql
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep the aggregates the signal layer learns, and when a
 *           |  subject's record last started again. Nothing else: no
 *           |  message, no prompt, no address, no query.
 *  How      |  One row per (scope, subject kind, subject, task kind,
 *           |  signal) in core.signals, written in batches by the
 *           |  service's flush (putMany in one statement). Resets in
 *           |  core.signal_resets. MemorySignalStore is the same
 *           |  contract in memory, for tests and for a Core with no
 *           |  database.
 *  Note     |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import type { SignalKind, SignalSubjectKind } from '@nvx/contracts';
import type { Sql } from 'postgres';

export interface SignalRow {
  scope: string;
  subject_kind: SignalSubjectKind;
  subject: string;
  task: string;
  signal: SignalKind;
  /** Decayed count, or decayed sum for latency and cost, as of `updated_at`. */
  value: number;
  /** Decayed number of measurements behind a sum (equals `value` for a count). */
  n: number;
  updated_at: number;
  /** UTC day (YYYY-MM-DD) of `day_count`. */
  day: string;
  day_count: number;
}

export interface SignalReset {
  scope: string;
  subject_kind: SignalSubjectKind;
  subject: string;
  reason: 'person' | 'drift';
  at: number;
}

export interface SignalStore {
  all(): Promise<SignalRow[]>;
  putMany(rows: readonly SignalRow[]): Promise<void>;
  /** Remove a subject's rows (every task and signal) in one scope, or in every scope; returns how many. */
  clear(subjectKind: SignalSubjectKind, subject: string, scope?: string): Promise<number>;
  resets(): Promise<SignalReset[]>;
  putReset(r: SignalReset): Promise<void>;
}

export const rowKey = (r: Pick<SignalRow, 'scope' | 'subject_kind' | 'subject' | 'task' | 'signal'>) =>
  `${r.scope}|${r.subject_kind}|${r.subject}|${r.task}|${r.signal}`;
export const resetKey = (r: Pick<SignalReset, 'scope' | 'subject_kind' | 'subject'>) =>
  `${r.scope}|${r.subject_kind}|${r.subject}`;

export class MemorySignalStore implements SignalStore {
  readonly rows = new Map<string, SignalRow>();
  readonly resetRows = new Map<string, SignalReset>();
  writes = 0;
  async all() {
    return [...this.rows.values()].map((r) => ({ ...r }));
  }
  async putMany(rows: readonly SignalRow[]) {
    this.writes++;
    for (const r of rows) this.rows.set(rowKey(r), { ...r });
  }
  async clear(kind: SignalSubjectKind, subject: string, scope?: string) {
    let n = 0;
    for (const [k, r] of this.rows)
      if (r.subject_kind === kind && r.subject === subject && (!scope || r.scope === scope)) {
        this.rows.delete(k);
        n++;
      }
    return n;
  }
  async resets() {
    return [...this.resetRows.values()];
  }
  async putReset(r: SignalReset) {
    this.resetRows.set(resetKey(r), { ...r });
  }
}

export class PgSignalStore implements SignalStore {
  constructor(private readonly sql: Sql) {}

  async all(): Promise<SignalRow[]> {
    const rows = await this.sql<
      {
        scope: string;
        subject_kind: SignalSubjectKind;
        subject: string;
        task: string;
        signal: SignalKind;
        value: number;
        n: number;
        updated_at: Date;
        day: string | Date;
        day_count: number;
      }[]
    >`select scope, subject_kind, subject, task, signal, value, n, updated_at, day::text as day, day_count
      from core.signals`;
    return rows.map((r) => ({
      scope: r.scope,
      subject_kind: r.subject_kind,
      subject: r.subject,
      task: r.task,
      signal: r.signal,
      value: Number(r.value),
      n: Number(r.n),
      updated_at: new Date(r.updated_at).getTime(),
      day: String(r.day).slice(0, 10),
      day_count: Number(r.day_count),
    }));
  }

  async putMany(rows: readonly SignalRow[]): Promise<void> {
    if (rows.length === 0) return;
    const values = rows.map((r) => ({
      scope: r.scope,
      subject_kind: r.subject_kind,
      subject: r.subject,
      task: r.task,
      signal: r.signal,
      value: r.value,
      n: r.n,
      updated_at: new Date(r.updated_at),
      day: r.day,
      day_count: r.day_count,
    }));
    await this.sql`
      insert into core.signals ${this.sql(values, 'scope', 'subject_kind', 'subject', 'task', 'signal', 'value', 'n', 'updated_at', 'day', 'day_count')}
      on conflict (scope, subject_kind, subject, task, signal) do update set
        value = excluded.value, n = excluded.n, updated_at = excluded.updated_at,
        day = excluded.day, day_count = excluded.day_count`;
  }

  async clear(kind: SignalSubjectKind, subject: string, scope?: string): Promise<number> {
    const r = scope
      ? await this
          .sql`delete from core.signals where subject_kind = ${kind} and subject = ${subject} and scope = ${scope}`
      : await this.sql`delete from core.signals where subject_kind = ${kind} and subject = ${subject}`;
    return r.count;
  }

  async resets(): Promise<SignalReset[]> {
    const rows = await this.sql<
      {
        scope: string;
        subject_kind: SignalSubjectKind;
        subject: string;
        reason: 'person' | 'drift';
        at: Date;
      }[]
    >`select scope, subject_kind, subject, reason, at from core.signal_resets`;
    return rows.map((r) => ({ ...r, at: new Date(r.at).getTime() }));
  }

  async putReset(r: SignalReset): Promise<void> {
    await this.sql`
      insert into core.signal_resets (scope, subject_kind, subject, reason, at)
      values (${r.scope}, ${r.subject_kind}, ${r.subject}, ${r.reason}, ${new Date(r.at)})
      on conflict (scope, subject_kind, subject) do update set reason = excluded.reason, at = excluded.at`;
  }
}
