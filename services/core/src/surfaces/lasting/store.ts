/**
 * ------------------------------------------------------------------
 *  Title    |  What a press on a schedule or memory surface made
 *  Ref      |  roadmap DI1, GU1 · migration 0110 · DI3f
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep, for each such surface, whether the person's press
 *           |  made something (an automation, a kept line) and what, so
 *           |  the card reads the same after a reload and a second press
 *           |  cannot make a second one.
 *  How      |  core.surface_effects, one row a surface. claim() is the
 *           |  one conditional write that lets exactly one press go on
 *           |  (a row in `working`); a finished press puts `done` or
 *           |  `conflict`; a failed one releases the claim so the person
 *           |  can press again. An in-memory store for tests behaves the
 *           |  same.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';

export type EffectState = 'working' | 'done' | 'conflict' | 'declined' | 'undone';

export interface Effect {
  surface_id: string;
  kind: string;
  state: EffectState;
  /** The automation id, or the memory proposal id. */
  ref: string | null;
  detail: Record<string, unknown>;
  updated_at: string;
}

export interface EffectStore {
  get(surfaceId: string): Promise<Effect | null>;
  /** Start a press: true for exactly one caller. A finished (`done`, `conflict`) or running effect is not claimed. */
  claim(surfaceId: string, workspaceId: string, kind: string): Promise<boolean>;
  /** Set the outcome of a claimed press, or move a finished one on. */
  put(
    surfaceId: string,
    state: EffectState,
    ref: string | null,
    detail: Record<string, unknown>,
  ): Promise<Effect>;
  /** A press that failed: drop its claim so the person can try again. */
  release(surfaceId: string): Promise<void>;
}

/** States a new press may start from: nothing yet, or the person took it back or said not now. */
const CLAIMABLE = ['declined', 'undone'] as const;

interface Row {
  surface_id: string;
  kind: string;
  state: EffectState;
  ref: string | null;
  detail: Record<string, unknown>;
  updated_at: Date;
}

const view = (r: Row): Effect => ({
  surface_id: r.surface_id,
  kind: r.kind,
  state: r.state,
  ref: r.ref,
  detail: r.detail ?? {},
  updated_at: new Date(r.updated_at).toISOString(),
});

export class PgEffectStore implements EffectStore {
  constructor(private readonly sql: Sql) {}

  async get(surfaceId: string): Promise<Effect | null> {
    const rows = await this.sql<Row[]>`
      select surface_id, kind, state, ref, detail, updated_at from core.surface_effects where surface_id = ${surfaceId}`;
    return rows[0] ? view(rows[0]) : null;
  }

  async claim(surfaceId: string, workspaceId: string, kind: string): Promise<boolean> {
    const rows = await this.sql<{ surface_id: string }[]>`
      insert into core.surface_effects (surface_id, workspace_id, kind, state)
      values (${surfaceId}, ${workspaceId}, ${kind}, 'working')
      on conflict (surface_id) do update set state = 'working', ref = null, detail = '{}'::jsonb, updated_at = now()
        where core.surface_effects.state = any(${this.sql.array([...CLAIMABLE])})
      returning surface_id`;
    return rows.length > 0;
  }

  async put(
    surfaceId: string,
    state: EffectState,
    ref: string | null,
    detail: Record<string, unknown>,
  ): Promise<Effect> {
    // Not claimed first (a Not now before any press): the row is made here.
    const rows = await this.sql<Row[]>`
      insert into core.surface_effects (surface_id, workspace_id, kind, state, ref, detail)
      select s.id, s.workspace_id, s.kind, ${state}, ${ref}, ${this.sql.json(detail as never)}
      from core.surfaces s where s.id = ${surfaceId}
      on conflict (surface_id) do update
        set state = ${state}, ref = ${ref}, detail = ${this.sql.json(detail as never)}, updated_at = now()
      returning surface_id, kind, state, ref, detail, updated_at`;
    if (!rows[0]) throw new Error('the surface is gone');
    return view(rows[0]);
  }

  async release(surfaceId: string): Promise<void> {
    await this.sql`delete from core.surface_effects where surface_id = ${surfaceId} and state = 'working'`;
  }
}

export class MemoryEffectStore implements EffectStore {
  readonly rows = new Map<string, Effect>();
  /** The kind of each surface, for a row made by a Not now before any press (the database reads it from the surface). */
  readonly kinds = new Map<string, string>();

  async get(surfaceId: string): Promise<Effect | null> {
    const r = this.rows.get(surfaceId);
    return r ? structuredClone(r) : null;
  }

  async claim(surfaceId: string, _workspaceId: string, kind: string): Promise<boolean> {
    const had = this.rows.get(surfaceId);
    if (had && !(CLAIMABLE as readonly string[]).includes(had.state)) return false;
    this.rows.set(surfaceId, {
      surface_id: surfaceId,
      kind,
      state: 'working',
      ref: null,
      detail: {},
      updated_at: new Date().toISOString(),
    });
    return true;
  }

  async put(
    surfaceId: string,
    state: EffectState,
    ref: string | null,
    detail: Record<string, unknown>,
  ): Promise<Effect> {
    const kind = this.rows.get(surfaceId)?.kind ?? this.kinds.get(surfaceId) ?? 'unknown';
    const e: Effect = {
      surface_id: surfaceId,
      kind,
      state,
      ref,
      detail: structuredClone(detail),
      updated_at: new Date().toISOString(),
    };
    this.rows.set(surfaceId, e);
    return structuredClone(e);
  }

  async release(surfaceId: string): Promise<void> {
    if (this.rows.get(surfaceId)?.state === 'working') this.rows.delete(surfaceId);
  }
}
