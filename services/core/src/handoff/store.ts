/**
 * ------------------------------------------------------------------
 *  Title    |  Handoff packs: where they are kept
 *  Ref      |  ROADMAP.md CC5 · services/core/src/db/migrations/0096_handoff_packs.sql
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep the packs a thread wrote: read one by id, list a
 *           |  thread's packs newest first, find the latest, drop one,
 *           |  and trim the quiet checkpoint ones to the newest few.
 *  How      |  `HandoffStore` is the one interface; `MemoryHandoffStore`
 *           |  is the test double and `PgHandoffStore` is
 *           |  `core.handoff_packs` (one row per pack, the whole pack
 *           |  as JSON, the columns only for finding it).
 *  Note     |  A pack holds words from the thread, already masked by
 *           |  the secret check. It is deleted with its thread (the
 *           |  purge plan), never kept apart from it.
 * ------------------------------------------------------------------
 */

import type { HandoffPack, PackTrigger } from '@nvx/contracts';
import type { Sql } from 'postgres';

export interface HandoffStore {
  put(p: HandoffPack, workspaceId: string): Promise<void>;
  get(id: string, workspaceId: string): Promise<HandoffPack | null>;
  /** Newest first. */
  forThread(threadId: string, workspaceId: string, limit?: number): Promise<HandoffPack[]>;
  remove(id: string, workspaceId: string): Promise<boolean>;
  /** Keep the newest `keep` packs a thread has with this trigger; return how many were dropped. */
  prune(threadId: string, trigger: PackTrigger, keep: number): Promise<number>;
}

const newest = (a: HandoffPack, b: HandoffPack) =>
  a.written_at < b.written_at ? 1 : a.written_at > b.written_at ? -1 : a.id < b.id ? 1 : -1;

export class MemoryHandoffStore implements HandoffStore {
  private readonly rows = new Map<string, { workspaceId: string; pack: HandoffPack }>();
  async put(p: HandoffPack, workspaceId: string) {
    this.rows.set(p.id, { workspaceId, pack: structuredClone(p) });
  }
  async get(id: string, workspaceId?: string) {
    const r = this.rows.get(id);
    return r && (workspaceId === undefined || r.workspaceId === workspaceId) ? structuredClone(r.pack) : null;
  }
  async forThread(threadId: string, workspaceId: string, limit = 50) {
    return [...this.rows.values()]
      .filter((r) => r.workspaceId === workspaceId && r.pack.thread_id === threadId)
      .map((r) => structuredClone(r.pack))
      .sort(newest)
      .slice(0, limit);
  }
  async remove(id: string, workspaceId: string) {
    const r = this.rows.get(id);
    if (!r || r.workspaceId !== workspaceId) return false;
    return this.rows.delete(id);
  }
  async prune(threadId: string, trigger: PackTrigger, keep: number) {
    const mine = [...this.rows.values()]
      .map((r) => r.pack)
      .filter((p) => p.thread_id === threadId && p.trigger === trigger)
      .sort(newest);
    const drop = mine.slice(Math.max(0, keep));
    for (const p of drop) this.rows.delete(p.id);
    return drop.length;
  }
}

interface Row {
  data: HandoffPack;
}

export class PgHandoffStore implements HandoffStore {
  constructor(private readonly sql: Sql) {}

  async put(p: HandoffPack, workspaceId: string) {
    await this.sql`
      insert into core.handoff_packs (id, workspace_id, thread_id, trigger, written_at, text_hash, data)
      values (${p.id}, ${workspaceId}, ${p.thread_id}, ${p.trigger}, ${p.written_at}, ${p.text_hash},
              ${this.sql.json(p as never)})
      on conflict (id) do update set data = excluded.data, text_hash = excluded.text_hash`;
  }

  async get(id: string, workspaceId: string) {
    const rows = await this.sql<Row[]>`
      select data from core.handoff_packs where id = ${id} and workspace_id = ${workspaceId}`;
    return rows[0]?.data ?? null;
  }

  async forThread(threadId: string, workspaceId: string, limit = 50) {
    const rows = await this.sql<Row[]>`
      select data from core.handoff_packs
      where thread_id = ${threadId} and workspace_id = ${workspaceId}
      order by written_at desc, id desc limit ${limit}`;
    return rows.map((r) => r.data);
  }

  async remove(id: string, workspaceId: string) {
    const r = await this.sql`
      delete from core.handoff_packs where id = ${id} and workspace_id = ${workspaceId}`;
    return r.count > 0;
  }

  async prune(threadId: string, trigger: PackTrigger, keep: number) {
    const r = await this.sql`
      delete from core.handoff_packs where id in (
        select id from core.handoff_packs where thread_id = ${threadId} and trigger = ${trigger}
        order by written_at desc, id desc offset ${Math.max(0, keep)})`;
    return r.count;
  }
}
