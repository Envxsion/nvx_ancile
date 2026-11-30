/**
 * ------------------------------------------------------------------
 *  Title    |  The guard's ledger
 *  Ref      |  0.2.0 row C2 · migration 0076 (core.guard_events)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One line for every change of level, every wait and
 *           |  resume, every idle session closed early and every
 *           |  stray stopped, so "why did my backup wait?" has an
 *           |  answer the next day.
 *  How      |  Ids, enums, counts and a short label. Writes never
 *           |  throw into the work they describe.
 * ------------------------------------------------------------------
 */

import type { GuardEvent } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { ulid } from 'ulid';
import { logFor } from '../obs/logger';

const log = logFor('guard');

export type GuardEventInput = Omit<GuardEvent, 'id' | 'at'> & { at?: string };

export interface GuardLedger {
  add(e: GuardEventInput): void;
  recent(limit?: number): Promise<GuardEvent[]>;
}

export class MemoryGuardLedger implements GuardLedger {
  readonly events: GuardEvent[] = [];
  add(e: GuardEventInput): void {
    this.events.push({ id: `gev_${ulid()}`, at: e.at ?? new Date().toISOString(), ...e });
  }
  async recent(limit = 20): Promise<GuardEvent[]> {
    return this.events.slice(-limit).reverse();
  }
}

export class PgGuardLedger implements GuardLedger {
  constructor(private readonly sql: Sql) {}

  add(e: GuardEventInput): void {
    const label = e.label ? e.label.slice(0, 120) : null;
    void this.sql`
      insert into core.guard_events (id, resource, kind, level, label, count)
      values (${`gev_${ulid()}`}, ${e.resource}, ${e.kind}, ${e.level}, ${label}, ${e.count})`.catch((err) =>
      log.debug({ err }, 'could not write a guard event'),
    );
  }

  async recent(limit = 20): Promise<GuardEvent[]> {
    const rows = await this.sql<
      {
        id: string;
        at: Date;
        resource: GuardEvent['resource'];
        kind: GuardEvent['kind'];
        level: string | null;
        label: string | null;
        count: number | null;
      }[]
    >`select id, at, resource, kind, level, label, count from core.guard_events order by at desc limit ${limit}`;
    return rows.map((r) => ({ ...r, at: r.at.toISOString() }));
  }
}
