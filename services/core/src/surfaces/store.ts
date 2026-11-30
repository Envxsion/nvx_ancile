/**
 * ------------------------------------------------------------------
 *  Title    |  Surface store
 *  Ref      |  roadmap DI1, GU1 · packages/contracts/src/surface.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep the surfaces a model sent through surface_emit
 *           |  (after the checker passed them), the questions that are
 *           |  waiting for a person, and what they answered.
 *  How      |  One table, core.surfaces (migration 0103). A surface is
 *           |  never edited by a model once stored. A call made again
 *           |  after a restart (the same run and call id) finds the
 *           |  surface it made, not a second one. Moving a question
 *           |  from waiting to answered, timed out or dismissed is one
 *           |  conditional update, so two answers at once, or an
 *           |  answer and the clock, can only both win once.
 *  Note     |  Deleted with its thread (threads/purge-plan.ts). The
 *           |  routes check the workspace. The memory store is the same
 *           |  contract for tests.
 * ------------------------------------------------------------------
 */

import type { Surface, SurfaceAnswer, SurfaceOrigin, SurfaceSource, SurfaceStatus } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { ulid } from 'ulid';

export interface NewSurface {
  workspaceId: string;
  threadId: string | null;
  notebookId: string | null;
  runId: string | null;
  callId: string | null;
  kind: string;
  spec: Record<string, unknown>;
  source: SurfaceSource;
  /** XP7: where a surface from outside came from. */
  origin?: SurfaceOrigin | null;
  private: boolean;
  tainted: boolean;
  wait: boolean;
  deadline: Date | null;
}

export interface SurfaceStore {
  /** Idempotent on (run, call): a second create for the same call returns the first. */
  create(s: NewSurface): Promise<Surface>;
  get(id: string, workspaceId: string): Promise<Surface | null>;
  forCall(runId: string, callId: string): Promise<Surface | null>;
  forRun(runId: string): Promise<Surface[]>;
  /** The questions the run is paused on, in a thread (or everywhere with no argument). */
  waiting(threadId?: string): Promise<Surface[]>;
  /** waiting to a final status; null when it was not waiting any more (the other writer won). */
  settle(
    id: string,
    status: Exclude<SurfaceStatus, 'shown' | 'waiting'>,
    answer: SurfaceAnswer | null,
  ): Promise<Surface | null>;
}

/** `sf_` and sixteen lower-case letters or digits (the random part of a ULID). */
export const newSurfaceId = (): string => `sf_${ulid().slice(10).toLowerCase()}`;

interface Row {
  id: string;
  thread_id: string | null;
  notebook_id: string | null;
  run_id: string | null;
  kind: string;
  spec: Record<string, unknown>;
  catalog: number;
  source: SurfaceSource;
  origin: SurfaceOrigin | null;
  private: boolean;
  tainted: boolean;
  status: SurfaceStatus;
  wait: boolean;
  deadline: Date | null;
  answer: SurfaceAnswer | null;
  created_at: Date;
  answered_at: Date | null;
}

const COLS =
  'id, thread_id, notebook_id, run_id, kind, spec, catalog, source, origin, private, tainted, status, wait, deadline, answer, created_at, answered_at';

const view = (r: Row): Surface => ({
  id: r.id,
  thread_id: r.thread_id,
  notebook_id: r.notebook_id,
  run_id: r.run_id,
  kind: r.kind,
  spec: r.spec,
  catalog: r.catalog,
  source: r.source,
  origin: r.origin ?? null,
  private: r.private,
  tainted: r.tainted,
  status: r.status,
  wait: r.wait,
  deadline: r.deadline ? new Date(r.deadline).toISOString() : null,
  behind_gate: false,
  answer: r.answer,
  created_at: new Date(r.created_at).toISOString(),
  answered_at: r.answered_at ? new Date(r.answered_at).toISOString() : null,
});

export class PgSurfaceStore implements SurfaceStore {
  constructor(private readonly sql: Sql) {}

  async create(s: NewSurface): Promise<Surface> {
    const id = newSurfaceId();
    const rows = await this.sql<Row[]>`
      insert into core.surfaces (id, workspace_id, thread_id, notebook_id, run_id, call_id, kind, spec, source, origin,
        private, tainted, status, wait, deadline)
      values (${id}, ${s.workspaceId}, ${s.threadId}, ${s.notebookId}, ${s.runId}, ${s.callId}, ${s.kind},
        ${this.sql.json(s.spec as never)}, ${s.source}, ${s.origin ? this.sql.json(s.origin as never) : null},
        ${s.private}, ${s.tainted},
        ${s.wait ? 'waiting' : 'shown'}, ${s.wait}, ${s.deadline})
      on conflict (run_id, call_id) where run_id is not null and call_id is not null do nothing
      returning ${this.sql.unsafe(COLS)}`;
    if (rows[0]) return view(rows[0]);
    const had = s.runId && s.callId ? await this.forCall(s.runId, s.callId) : null;
    if (!had) throw new Error('the surface was not stored');
    return had;
  }

  async get(id: string, workspaceId: string): Promise<Surface | null> {
    const rows = await this.sql<Row[]>`
      select ${this.sql.unsafe(COLS)} from core.surfaces where id = ${id} and workspace_id = ${workspaceId}`;
    return rows[0] ? view(rows[0]) : null;
  }

  async forCall(runId: string, callId: string): Promise<Surface | null> {
    const rows = await this.sql<Row[]>`
      select ${this.sql.unsafe(COLS)} from core.surfaces where run_id = ${runId} and call_id = ${callId}`;
    return rows[0] ? view(rows[0]) : null;
  }

  async forRun(runId: string): Promise<Surface[]> {
    const rows = await this.sql<Row[]>`
      select ${this.sql.unsafe(COLS)} from core.surfaces where run_id = ${runId} order by created_at`;
    return rows.map(view);
  }

  async waiting(threadId?: string): Promise<Surface[]> {
    const rows = threadId
      ? await this.sql<
          Row[]
        >`select ${this.sql.unsafe(COLS)} from core.surfaces where status = 'waiting' and thread_id = ${threadId}`
      : await this.sql<Row[]>`select ${this.sql.unsafe(COLS)} from core.surfaces where status = 'waiting'`;
    return rows.map(view);
  }

  async settle(
    id: string,
    status: Exclude<SurfaceStatus, 'shown' | 'waiting'>,
    answer: SurfaceAnswer | null,
  ): Promise<Surface | null> {
    const rows = await this.sql<Row[]>`
      update core.surfaces set status = ${status}, answer = ${answer ? this.sql.json(answer as never) : null},
        answered_at = now()
      where id = ${id} and status in ('waiting', 'shown')
      returning ${this.sql.unsafe(COLS)}`;
    return rows[0] ? view(rows[0]) : null;
  }
}

export class MemorySurfaceStore implements SurfaceStore {
  readonly rows = new Map<string, Surface & { workspaceId: string; callId: string | null }>();

  async create(s: NewSurface): Promise<Surface> {
    if (s.runId && s.callId) {
      const had = await this.forCall(s.runId, s.callId);
      if (had) return had;
    }
    const row = {
      id: newSurfaceId(),
      workspaceId: s.workspaceId,
      callId: s.callId,
      thread_id: s.threadId,
      notebook_id: s.notebookId,
      run_id: s.runId,
      kind: s.kind,
      spec: structuredClone(s.spec),
      catalog: 0,
      source: s.source,
      origin: s.origin ?? null,
      private: s.private,
      tainted: s.tainted,
      status: (s.wait ? 'waiting' : 'shown') as SurfaceStatus,
      wait: s.wait,
      deadline: s.deadline ? s.deadline.toISOString() : null,
      behind_gate: false,
      answer: null,
      created_at: new Date().toISOString(),
      answered_at: null,
    };
    this.rows.set(row.id, row);
    return this.strip(row);
  }

  async get(id: string, workspaceId: string): Promise<Surface | null> {
    const r = this.rows.get(id);
    return r && r.workspaceId === workspaceId ? this.strip(r) : null;
  }

  async forCall(runId: string, callId: string): Promise<Surface | null> {
    for (const r of this.rows.values()) if (r.run_id === runId && r.callId === callId) return this.strip(r);
    return null;
  }

  async forRun(runId: string): Promise<Surface[]> {
    return [...this.rows.values()].filter((r) => r.run_id === runId).map((r) => this.strip(r));
  }

  async waiting(threadId?: string): Promise<Surface[]> {
    return [...this.rows.values()]
      .filter((r) => r.status === 'waiting' && (!threadId || r.thread_id === threadId))
      .map((r) => this.strip(r));
  }

  async settle(
    id: string,
    status: Exclude<SurfaceStatus, 'shown' | 'waiting'>,
    answer: SurfaceAnswer | null,
  ): Promise<Surface | null> {
    const r = this.rows.get(id);
    if (r?.status !== 'waiting' && r?.status !== 'shown') return null;
    r.status = status;
    r.answer = answer ? structuredClone(answer) : null;
    r.answered_at = new Date().toISOString();
    return this.strip(r);
  }

  private strip(r: Surface & { workspaceId: string; callId: string | null }): Surface {
    const { workspaceId: _w, callId: _c, ...rest } = r;
    return structuredClone(rest);
  }
}
