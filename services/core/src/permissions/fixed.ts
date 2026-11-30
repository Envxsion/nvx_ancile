/**
 * ------------------------------------------------------------------
 *  Title    |  Fixed checks on a tool's real arguments
 *  Ref      |  DESIGN.md §5.3 · CT1 (agents, GPU nodes and repositories)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Some tools need a rule that looks at more than the
 *           |  resource: the nodes you already have, what was spent
 *           |  today, the pull request that is already open. Those
 *           |  rules live with the thing they know about and are
 *           |  handed to the gate through this one seam.
 *  How      |  A check answers with a FloorHit: `block` refuses in
 *           |  every preset (and again before an approved call runs),
 *           |  `ask` asks every time, critical, and is never
 *           |  remembered. No model, preset, Auto mode or grant can
 *           |  turn a block into an allow; the checks can only make a
 *           |  result stricter.
 *  Note     |  A check that cannot find out (the Controller is down)
 *           |  says so; it never answers "allow" by being silent about
 *           |  something it needed to know.
 * ------------------------------------------------------------------
 */

import type { EffectiveScope } from '@nvx/contracts';
import type { FloorHit } from './auto/floors';

export interface FixedCall {
  action: string;
  resource: string;
  tool?: string;
  args?: unknown;
  scope: { threadId?: string | null; notebookId?: string | null; workspaceId: string };
  /** The scope the call runs in, as the gate resolved it (null when scopes are not wired). */
  effective: EffectiveScope | null;
  runId: string | null;
  /** True for a call being decided now; false for the check made again just before an approved call runs. */
  fresh: boolean;
}

export interface FixedCheck {
  evaluate(call: FixedCall): Promise<FloorHit | null>;
  /**
   * What this check knows about the call, for Auto mode's decision model to read as data (the reason, the
   * nodes that exist, today's spend). null for a call that is not its business. Never decides anything.
   */
  facts?(call: FixedCall): Promise<unknown>;
}

/** The checks one after another; the strictest answer wins (a block over an ask). */
export function composeFixed(...checks: (FixedCheck | undefined)[]): FixedCheck {
  const live = checks.filter((c): c is FixedCheck => c !== undefined);
  return {
    async facts(call) {
      for (const c of live) {
        const f = await c.facts?.(call);
        if (f !== null && f !== undefined) return f;
      }
      return null;
    },
    async evaluate(call) {
      let ask: FloorHit | null = null;
      for (const c of live) {
        const hit = await c.evaluate(call);
        if (hit?.verdict === 'block') return hit;
        if (hit && !ask) ask = hit;
      }
      return ask;
    },
  };
}
