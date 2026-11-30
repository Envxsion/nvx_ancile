/**
 * ------------------------------------------------------------------
 *  Title    |  The agents board: its sources over Postgres
 *  Ref      |  roadmap AB1 · RL1 (core.run_ledger)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read the run ledger for the board, with the thread's
 *           |  title and the notebook's name and state beside each run,
 *           |  and join the lists of what waits for a person.
 *  How      |  One query for the runs that are not over (whatever
 *           |  their age) and the ones that ended inside the window,
 *           |  newest first, cut at the cap. A notebook in Recently
 *           |  deleted is not hidden (the ledger's own list hides it):
 *           |  its runs are shown as being in a deleted notebook.
 *           |  Whether a run's place is private is asked of the scope
 *           |  once per notebook (or per thread with no notebook); if
 *           |  it cannot be told, it counts as private. The engine
 *           |  sessions that are open (fleet/sessions.ts) are joined
 *           |  with their threads' titles and notebooks the same way.
 * ------------------------------------------------------------------
 */

import type { Approval } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { toLedgerRow } from '../runs/ledger';
import { sessionRows, type ThreadInfo } from './sessions';
import type { FleetRunRow, FleetSources, OpenSession, PendingMerge, WaitingQuestion } from './types';

type Row = Record<string, unknown>;

export interface PgFleetDeps {
  sql: Sql;
  workspaceId: string;
  approvals(): Promise<Approval[]>;
  questions(): Promise<WaitingQuestion[]>;
  merges(): Promise<PendingMerge[]>;
  /** The engine sessions open with no turn running now (fleet/sessions.ts). */
  sessions(): OpenSession[];
  /** Does this place keep its data on this computer? A failure is answered as true by the caller of this function. */
  isPrivate(ref: { notebookId: string | null; threadId: string | null }): Promise<boolean>;
}

const NOT_OVER = ['queued', 'running', 'waiting_approval', 'waiting_compute', 'interrupted'];

export class PgFleetSource implements FleetSources {
  constructor(private readonly d: PgFleetDeps) {}

  /** Whether a place keeps its data here, asked once per notebook (or per thread with none) for one read. */
  private privacy() {
    const priv = new Map<string, Promise<boolean>>();
    return (r: { notebook_id?: unknown; thread_id?: unknown }): Promise<boolean> => {
      const notebookId = (r.notebook_id as string | null) ?? null;
      const threadId = (r.thread_id as string | null) ?? null;
      const key = notebookId ? `n:${notebookId}` : threadId ? `t:${threadId}` : 'none';
      let p = priv.get(key);
      if (!p) {
        p =
          key === 'none'
            ? Promise.resolve(false)
            : this.d.isPrivate({ notebookId, threadId }).catch(() => true);
        priv.set(key, p);
      }
      return p;
    };
  }

  private async shape(rows: Row[]): Promise<FleetRunRow[]> {
    const privateOf = this.privacy();
    return Promise.all(
      rows.map(async (r) => ({
        row: toLedgerRow(r),
        title: (r.thread_title as string | null) ?? null,
        notebook_name: (r.notebook_title as string | null) ?? null,
        notebook_gone: r.notebook_deleted_at != null,
        private: await privateOf(r),
      })),
    );
  }

  async runs(opts: { sinceMs: number; cap: number }) {
    const rows = await this.d.sql<Row[]>`
      select l.*, n.title as notebook_title, n.deleted_at as notebook_deleted_at, t.title as thread_title
      from core.run_ledger l
      left join core.notebooks n on n.id = l.notebook_id
      left join core.threads t on t.id = l.thread_id
      where l.workspace_id = ${this.d.workspaceId}
        and l.kind not in ('compute', 'diagnostic')
        and (l.status in ${this.d.sql(NOT_OVER)}
          or coalesce(l.ended_at, l.queued_at) >= now() - ${opts.sinceMs} * interval '1 millisecond')
      order by l.queued_at desc, l.run_id desc
      limit ${opts.cap + 1}`;
    return { rows: await this.shape(rows.slice(0, opts.cap)), capped: rows.length > opts.cap };
  }

  async byIds(ids: string[]) {
    if (ids.length === 0) return [];
    const rows = await this.d.sql<Row[]>`
      select l.*, n.title as notebook_title, n.deleted_at as notebook_deleted_at, t.title as thread_title
      from core.run_ledger l
      left join core.notebooks n on n.id = l.notebook_id
      left join core.threads t on t.id = l.thread_id
      where l.workspace_id = ${this.d.workspaceId} and l.run_id in ${this.d.sql(ids)}`;
    return this.shape(rows);
  }

  approvals() {
    return this.d.approvals();
  }
  questions() {
    return this.d.questions();
  }
  merges() {
    return this.d.merges();
  }

  /** The engine sessions open now, with the title and notebook of each one's thread. */
  async sessions() {
    const open = this.d.sessions();
    if (open.length === 0) return [];
    const rows = await this.d.sql<Row[]>`
      select t.id, t.title, t.notebook_id, n.title as notebook_title, n.deleted_at as notebook_deleted_at
      from core.threads t
      left join core.notebooks n on n.id = t.notebook_id
      where t.workspace_id = ${this.d.workspaceId} and t.id in ${this.d.sql(open.map((s) => s.thread_id))}`;
    const threads = new Map<string, ThreadInfo>(
      rows.map((r) => [
        r.id as string,
        {
          id: r.id as string,
          title: (r.title as string | null) ?? null,
          notebook_id: (r.notebook_id as string | null) ?? null,
          notebook_name: (r.notebook_title as string | null) ?? null,
          notebook_gone: r.notebook_deleted_at != null,
        },
      ]),
    );
    const privateOf = this.privacy();
    return sessionRows(open, threads, (t) => privateOf({ notebook_id: t.notebook_id, thread_id: t.id }));
  }
}
