/**
 * ------------------------------------------------------------------
 *  Title    |  Surfaces: how far a plan has got (the progress store)
 *  Ref      |  roadmap DI1, GU1 (DI3e) · migration 0109
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep what changes while a run works on a plan that was
 *           |  stored once: each step's state, who set it, the run's
 *           |  line about it and the files written under it, and the
 *           |  snapshot of the changed files taken at the last step
 *           |  change (so what changes next is the next step's).
 *  How      |  One row for each plan in core.surface_progress. A write
 *           |  reads the row under its lock, applies a function to the
 *           |  state, and writes it whole with the revision up by one,
 *           |  so the run's call and the person's press cannot undo
 *           |  each other. The memory store is the same contract for
 *           |  tests.
 *  Note     |  State is small and holds paths, never file text. It
 *           |  goes with the surface (foreign key, on delete cascade).
 * ------------------------------------------------------------------
 */

import type { PlanStepState } from '@nvx/contracts';
import type { Sql } from 'postgres';

export interface StepProgress {
  state: Exclude<PlanStepState, 'waiting'>;
  by: 'model' | 'person';
  note?: string;
  at: string;
  /** Files written while this step was in progress (relative paths, in the order they appeared). */
  files: string[];
}

export interface PlanProgressState {
  steps: Record<string, StepProgress>;
  /** The step the person stopped the run at. */
  stopped_at?: string;
  /** The run wrote a newer plan. */
  replaced?: boolean;
  /** The step that was in progress (or last settled) at the previous change: where new files are put. */
  current?: string;
  /** The changed files at the last step change: path to a signature. What differs now is the step's own. */
  seen: Record<string, string>;
}

export const emptyProgress = (seen: Record<string, string> = {}): PlanProgressState => ({ steps: {}, seen });

export interface ProgressStore {
  get(surfaceId: string): Promise<{ state: PlanProgressState; rev: number } | null>;
  /** Make the row if there is none, apply `fn` under the row's lock, write the result and return it. */
  update(
    surfaceId: string,
    fn: (s: PlanProgressState) => PlanProgressState,
  ): Promise<{ state: PlanProgressState; rev: number }>;
}

export class PgProgressStore implements ProgressStore {
  constructor(private readonly sql: Sql) {}

  async get(surfaceId: string) {
    const rows = await this.sql<
      { state: PlanProgressState; rev: number }[]
    >`select state, rev from core.surface_progress where surface_id = ${surfaceId}`;
    return rows[0] ? { state: rows[0].state, rev: rows[0].rev } : null;
  }

  async update(surfaceId: string, fn: (s: PlanProgressState) => PlanProgressState) {
    return (await this.sql.begin(async (q) => {
      await q`insert into core.surface_progress (surface_id, state) values (${surfaceId}, ${q.json(emptyProgress() as never)})
        on conflict (surface_id) do nothing`;
      const [row] = await q<
        { state: PlanProgressState; rev: number }[]
      >`select state, rev from core.surface_progress where surface_id = ${surfaceId} for update`;
      const next = fn(structuredClone(row?.state ?? emptyProgress()));
      const rev = (row?.rev ?? 0) + 1;
      await q`update core.surface_progress set state = ${q.json(next as never)}, rev = ${rev}, updated_at = now()
        where surface_id = ${surfaceId}`;
      return { state: next, rev };
    })) as { state: PlanProgressState; rev: number };
  }
}

export class MemoryProgressStore implements ProgressStore {
  readonly rows = new Map<string, { state: PlanProgressState; rev: number }>();
  private chain: Promise<unknown> = Promise.resolve();

  async get(surfaceId: string) {
    const r = this.rows.get(surfaceId);
    return r ? { state: structuredClone(r.state), rev: r.rev } : null;
  }

  update(surfaceId: string, fn: (s: PlanProgressState) => PlanProgressState) {
    const run = this.chain.then(() => {
      const r = this.rows.get(surfaceId) ?? { state: emptyProgress(), rev: 0 };
      const next = { state: fn(structuredClone(r.state)), rev: r.rev + 1 };
      this.rows.set(surfaceId, next);
      return { state: structuredClone(next.state), rev: next.rev };
    });
    this.chain = run.catch(() => undefined);
    return run;
  }
}
