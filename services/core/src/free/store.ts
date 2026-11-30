/**
 * ------------------------------------------------------------------
 *  Title    |  Free catalogue storage
 *  Ref      |  FR1 · migration 0088
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep every offer the daily check has seen (core.free_
 *           |  offers), so first seen, last seen, the terms the person
 *           |  last looked at and a pause survive a restart.
 *  How      |  PgFreeStore in Postgres, MemoryFreeStore for tests. One
 *           |  row per offer id; the offer itself is one JSON value,
 *           |  and the two dates are columns so a trim is a query.
 *           |  An offer that is gone is kept for 30 days, then dropped.
 *  Note     |  No prompt, key or content is ever stored here: only
 *           |  public facts about public offers.
 * ------------------------------------------------------------------
 */

import { FreeOffer } from '@nvx/contracts';
import type { Sql } from 'postgres';

/** How long an offer that is no longer listed stays in the list. */
export const KEEP_GONE_DAYS = 30;

export interface FreeStore {
  all(): Promise<FreeOffer[]>;
  put(offers: FreeOffer[]): Promise<void>;
  remove(ids: string[]): Promise<void>;
}

export class MemoryFreeStore implements FreeStore {
  private readonly rows = new Map<string, FreeOffer>();

  async all() {
    return [...this.rows.values()].map((o) => structuredClone(o));
  }
  async put(offers: FreeOffer[]) {
    for (const o of offers) this.rows.set(o.id, structuredClone(o));
  }
  async remove(ids: string[]) {
    for (const id of ids) this.rows.delete(id);
  }
}

interface Row {
  data: unknown;
}

export class PgFreeStore implements FreeStore {
  constructor(private readonly sql: Sql) {}

  async all(): Promise<FreeOffer[]> {
    const rows = await this.sql<Row[]>`select data from core.free_offers order by id`;
    const out: FreeOffer[] = [];
    for (const r of rows) {
      // A row that no longer fits the contract (an older build wrote it) is skipped, not fatal:
      // the next check writes it again.
      const parsed = FreeOffer.safeParse(r.data);
      if (parsed.success) out.push(parsed.data);
    }
    return out;
  }

  async put(offers: FreeOffer[]): Promise<void> {
    for (const o of offers) {
      await this.sql`
        insert into core.free_offers (id, provider, data, first_seen, last_seen)
        values (${o.id}, ${o.provider}, ${this.sql.json(o as never)}, ${o.first_seen}, ${o.last_seen})
        on conflict (id) do update set
          provider = excluded.provider, data = excluded.data, last_seen = excluded.last_seen`;
    }
  }

  async remove(ids: string[]): Promise<void> {
    if (!ids.length) return;
    await this.sql`delete from core.free_offers where id in ${this.sql(ids)}`;
  }
}
