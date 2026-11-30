/**
 * ------------------------------------------------------------------
 *  Title    |  What each source has spent, from Ancile's receipts
 *  Ref      |  roadmap PS1 · migration 0071 · usage/ledger.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A dollar limit ("up to $20 a month") needs what the
 *           |  source has spent in the period. This sums the receipts
 *           |  attributed to it: chat answers by their recorded billing
 *           |  (messages.usage.billing), every other call by the call
 *           |  ledger's source (model_calls.source_id).
 *  How      |  A billing written before the fabric has no source: the
 *           |  SQL reads it from kind and payer, the same rule as
 *           |  sourceOfBilling in contracts. billed_usd wins over the
 *           |  list price, as on the receipt.
 *  Note     |  Ancile's own count: use of the same key elsewhere is not
 *           |  seen, which is why a dollar meter says "may be lower".
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';

export interface SpendReader {
  spentUsd(source: string, from: Date, to: Date): Promise<number>;
}

export class PgSourceSpend implements SpendReader {
  constructor(
    private readonly sql: Sql,
    private readonly workspaceId: string,
  ) {}

  async spentUsd(source: string, from: Date, to: Date): Promise<number> {
    const rows = await this.sql<{ spent: string | number | null }[]>`
      with msg as (
        select coalesce((m.usage->>'billed_usd')::numeric, (m.usage->>'cost_usd')::numeric, 0) as usd,
          coalesce(m.usage->'billing'->>'source',
            case m.usage->'billing'->>'kind'
              when 'plan' then 'claude.plan'
              when 'credit' then 'claude.credit'
              when 'key' then case when m.usage->'billing'->>'payer' = 'openrouter' then 'openrouter'
                                   else 'key.' || lower(coalesce(m.usage->'billing'->>'payer', 'unknown')) end
              when 'local' then 'local'
              when 'rented' then 'node'
              when 'none' then 'offline'
            end) as source
        from core.messages m
        join core.threads t on t.id = m.thread_id
        where t.workspace_id = ${this.workspaceId}
          and m.created_at >= ${from} and m.created_at < ${to}
          and m.usage ? 'billing'
      )
      select
        (select coalesce(sum(usd), 0) from msg where source = ${source})
        + (select coalesce(sum(cost_usd), 0) from core.model_calls
            where workspace_id = ${this.workspaceId} and source_id = ${source}
              and at >= ${from} and at < ${to}) as spent`;
    return Number(rows[0]?.spent ?? 0);
  }
}

/** In memory, for tests: receipts by source and time. */
export class MemorySpend implements SpendReader {
  readonly rows: { source: string; usd: number; at: number }[] = [];

  add(source: string, usd: number, at: number): this {
    this.rows.push({ source, usd, at });
    return this;
  }

  async spentUsd(source: string, from: Date, to: Date): Promise<number> {
    return this.rows
      .filter((r) => r.source === source && r.at >= from.getTime() && r.at < to.getTime())
      .reduce((n, r) => n + r.usd, 0);
  }
}
