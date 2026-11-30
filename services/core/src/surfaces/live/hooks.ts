/**
 * ------------------------------------------------------------------
 *  Title    |  Surfaces: what plan and changes add to surface_emit
 *  Ref      |  roadmap DI1, GU1 (DI3e) · services/core/src/surfaces/tool.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep the two kinds that live with a run out of the
 *           |  tool's own code: a plan moving is applied and not
 *           |  stored, a plan stored starts its progress, and
 *           |  `changes` of nothing is refused with the sentence that
 *           |  says what to do.
 *  How      |  The tool calls `before` once the checker passed a call
 *           |  and `stored` once a surface is kept. `before` answers
 *           |  with the tool's result when the call is dealt with
 *           |  here (a step moving; a refusal) and null otherwise.
 *           |  `stored` may add one sentence to the result. A refusal
 *           |  here is not counted against the kind (the model did
 *           |  not write a bad spec).
 *  Note     |  `changes` is refused when the run changed no file (a
 *           |  sentence in words is the better answer), when NVX
 *           |  Ancile has no record of what the run changed, and for
 *           |  a run of another thread.
 * ------------------------------------------------------------------
 */

import { type CheckedSurface, isPlanProgress, type Surface } from '@nvx/contracts';
import type { ChangesService } from './changes';
import type { PlanService } from './plan';

export interface HookCtx {
  runId?: string | undefined;
  callId?: string | undefined;
  scope?: { threadId?: string | null; notebookId?: string | null } | undefined;
}

export interface KindHooks {
  before(call: CheckedSurface, ctx: HookCtx): Promise<Record<string, unknown> | null>;
  stored(row: Surface, ctx: HookCtx): Promise<string | undefined>;
}

const refuse = (what_to_do: string) => ({ ok: false, what_to_do });

export class LiveKinds implements KindHooks {
  constructor(
    readonly plan: PlanService,
    readonly changes: ChangesService,
  ) {}

  async before(call: CheckedSurface, ctx: HookCtx): Promise<Record<string, unknown> | null> {
    if (call.kind === 'plan' && isPlanProgress(call.spec)) return this.plan.move(call, ctx);
    if (call.kind !== 'changes') return null;
    const runId = call.spec.run ?? ctx.runId;
    if (!runId) return refuse('There is no run to show. Say what you changed in words.');
    if (call.spec.run && !(await this.changes.belongs(call.spec.run, ctx.scope?.threadId ?? null)))
      return refuse(
        'That run belongs to another thread, so it is not shown here. Leave the run out for this run.',
      );
    const read = await this.changes.read(runId).catch(() => null);
    if (!read || read.mode === 'none')
      return refuse(
        'NVX Ancile has no record of what this run changed (it did not work in a folder it keeps track of), so there is nothing to show. Say what you did in words.',
      );
    if (read.files.length === 0)
      return refuse('Nothing has changed in this run, so there is nothing to review. Say so in words.');
    return null;
  }

  async stored(row: Surface, _ctx?: HookCtx): Promise<string | undefined> {
    if (row.kind === 'plan') return this.plan.created(row);
    return undefined;
  }
}
