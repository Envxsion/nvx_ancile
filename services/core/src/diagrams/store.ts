/**
 * ------------------------------------------------------------------
 *  Title    |  Diagram store
 *  Ref      |  roadmap DI1 · packages/contracts/src/diagram.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep the diagrams a model sent through diagram_emit
 *           |  (after the checker passed them) and the nudges a person
 *           |  made, so an answer's block can refer to a diagram by id
 *           |  and the next look is the one they left.
 *  How      |  One table, core.diagrams (migration 0090): the spec as
 *           |  jsonb, the nudges as jsonb, where it was made. A diagram
 *           |  is never edited by a model once stored: a changed
 *           |  diagram is a new id. The memory store is the same
 *           |  contract for tests.
 *  Note     |  Deleted with its thread (threads/purge-plan.ts). Reading
 *           |  one is checked against the workspace by the routes.
 * ------------------------------------------------------------------
 */

import type { Diagram, DiagramNudges, DiagramSource, DiagramSpec } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { ulid } from 'ulid';

export interface NewDiagram {
  workspaceId: string;
  threadId: string | null;
  notebookId: string | null;
  runId: string | null;
  source: DiagramSource;
  private: boolean;
  spec: DiagramSpec;
}

export interface DiagramStore {
  create(d: NewDiagram): Promise<Diagram>;
  get(id: string, workspaceId: string): Promise<Diagram | null>;
  setNudges(id: string, workspaceId: string, nudges: DiagramNudges): Promise<Diagram | null>;
}

/** `dg_` and sixteen lower-case letters or digits (the random part of a ULID). */
export const newDiagramId = (): string => `dg_${ulid().slice(10).toLowerCase()}`;

interface Row {
  id: string;
  thread_id: string | null;
  notebook_id: string | null;
  run_id: string | null;
  source: DiagramSource;
  private: boolean;
  spec: DiagramSpec;
  nudges: DiagramNudges;
  created_at: Date;
}

const view = (r: Row): Diagram => ({
  id: r.id,
  thread_id: r.thread_id,
  notebook_id: r.notebook_id,
  run_id: r.run_id,
  source: r.source,
  private: r.private,
  spec: r.spec,
  nudges: r.nudges,
  created_at: r.created_at.toISOString(),
});

export class PgDiagramStore implements DiagramStore {
  constructor(private readonly sql: Sql) {}

  async create(d: NewDiagram): Promise<Diagram> {
    const id = newDiagramId();
    const rows = await this.sql<Row[]>`
      insert into core.diagrams (id, workspace_id, thread_id, notebook_id, run_id, source, private, spec)
      values (${id}, ${d.workspaceId}, ${d.threadId}, ${d.notebookId}, ${d.runId}, ${d.source}, ${d.private},
        ${this.sql.json(d.spec as never)})
      returning id, thread_id, notebook_id, run_id, source, private, spec, nudges, created_at`;
    return view(rows[0] as Row);
  }

  async get(id: string, workspaceId: string): Promise<Diagram | null> {
    const rows = await this.sql<Row[]>`
      select id, thread_id, notebook_id, run_id, source, private, spec, nudges, created_at
      from core.diagrams where id = ${id} and workspace_id = ${workspaceId}`;
    return rows[0] ? view(rows[0]) : null;
  }

  async setNudges(id: string, workspaceId: string, nudges: DiagramNudges): Promise<Diagram | null> {
    const rows = await this.sql<Row[]>`
      update core.diagrams set nudges = ${this.sql.json(nudges as never)}, updated_at = now()
      where id = ${id} and workspace_id = ${workspaceId}
      returning id, thread_id, notebook_id, run_id, source, private, spec, nudges, created_at`;
    return rows[0] ? view(rows[0]) : null;
  }
}

export class MemoryDiagramStore implements DiagramStore {
  readonly rows = new Map<string, Diagram & { workspaceId: string }>();

  async create(d: NewDiagram): Promise<Diagram> {
    const row = {
      id: newDiagramId(),
      workspaceId: d.workspaceId,
      thread_id: d.threadId,
      notebook_id: d.notebookId,
      run_id: d.runId,
      source: d.source,
      private: d.private,
      spec: structuredClone(d.spec),
      nudges: {},
      created_at: new Date().toISOString(),
    };
    this.rows.set(row.id, row);
    return this.strip(row);
  }

  async get(id: string, workspaceId: string): Promise<Diagram | null> {
    const r = this.rows.get(id);
    return r && r.workspaceId === workspaceId ? this.strip(r) : null;
  }

  async setNudges(id: string, workspaceId: string, nudges: DiagramNudges): Promise<Diagram | null> {
    const r = this.rows.get(id);
    if (!r || r.workspaceId !== workspaceId) return null;
    r.nudges = structuredClone(nudges);
    return this.strip(r);
  }

  private strip(r: Diagram & { workspaceId: string }): Diagram {
    const { workspaceId: _w, ...rest } = r;
    return structuredClone(rest);
  }
}
