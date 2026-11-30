/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: plan and changes (DI3 part E)
 *  Ref      |  roadmap DI1, GU1 · DI3e · kept separate so main.ts stays small
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Build what the two live kinds need from the rest of Core
 *           |  and hand it to wireDi3: the hooks the tool calls, and
 *           |  the routes that read a drawn plan or changes surface.
 *  How      |  wireDi3e() is called by wireDi3 (one line there). It
 *           |  reads the worktrees, the undo service and the run store
 *           |  through the worktrees' own binding (`worktrees.bound`)
 *           |  at the time of each request, so nothing here needs to
 *           |  exist before them. The task state is written through
 *           |  its own log (`plan.set` and `next.set`), over the same
 *           |  Postgres tables the run worker's recorder writes, so a
 *           |  compaction or a handover carries the plan.
 *  Note     |  The task state's bus topic is not published from here
 *           |  (the Task tab shows the plan when it is next read).
 *           |  TODO(phase-5): publish task.state.changed from here.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import { ChangesService, type RunLife } from '../surfaces/live/changes';
import { LiveKinds } from '../surfaces/live/hooks';
import { type PlanRecorder, PlanService } from '../surfaces/live/plan';
import { PgProgressStore } from '../surfaces/live/progress';
import { liveRoutes } from '../surfaces/live/routes';
import type { SurfaceStore } from '../surfaces/store';
import { pgContextOf } from '../taskstate/pg-context';
import type { ContextOf } from '../taskstate/recorder';
import { PgTaskBackend, TaskStateLog } from '../taskstate/store';
import { runStateOf, worktrees } from './rp2a';

export interface Di3eDeps {
  sql: Sql;
  owner: { workspaceId: string };
  surfaces: SurfaceStore;
  /** The run worker's cancel, the one `POST /runs/:id/cancel` calls. */
  cancel?: (runId: string) => Promise<unknown>;
}

/** The task state's plan and next step, written through its own log. */
export function taskPlanRecorder(log: Pick<TaskStateLog, 'append'>, context: ContextOf): PlanRecorder {
  const write = async (runId: string, kind: 'plan.set' | 'next.set', payload: unknown) => {
    const ctx = await context(runId);
    if (ctx) await log.append(ctx, { kind, payload });
  };
  return {
    plan: (runId, steps, source) => write(runId, 'plan.set', { steps, source }),
    next: (runId, text, source) => write(runId, 'next.set', { text, source }),
  };
}

export function wireDi3e(d: Di3eDeps) {
  const bound = () => worktrees.bound;
  const runState = async (runId: string): Promise<RunLife> => {
    const w = bound();
    return w ? runStateOf(w.runStore)(runId) : 'unknown';
  };
  const changes = new ChangesService({
    worktrees: () => {
      try {
        return worktrees.service;
      } catch {
        return null;
      }
    },
    undo: () => {
      const u = bound()?.undo;
      return u?.covers && u.diffAgainstBase
        ? {
            covers: (id) => u.covers?.(id) as never,
            diffAgainstBase: (id, f) => u.diffAgainstBase?.(id, f) as never,
          }
        : null;
    },
    runState,
    threadOf: async (runId) =>
      (
        await bound()
          ?.runStore.get(runId)
          .catch(() => undefined)
      )?.threadId ?? null,
  });
  const plan = new PlanService({
    surfaces: d.surfaces,
    progress: new PgProgressStore(d.sql),
    workspaceId: d.owner.workspaceId,
    runState,
    signatures: (runId) => changes.signatures(runId),
    recorder: taskPlanRecorder(
      new TaskStateLog(new PgTaskBackend(d.sql, d.owner.workspaceId)),
      pgContextOf(d.sql),
    ),
    ...(d.cancel && { cancel: d.cancel }),
  });
  return {
    hooks: new LiveKinds(plan, changes),
    routes: liveRoutes({ surfaces: d.surfaces, workspaceId: d.owner.workspaceId, plan, changes }),
  };
}
