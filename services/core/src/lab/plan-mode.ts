/**
 * ------------------------------------------------------------------
 *  Title    |  Plan and Build for the lab
 *  Ref      |  ROADMAP LB4 · DESIGN.md §5 · docs/lab.md (Plan and Build)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A switch on the thread. Plan: the lab reads and
 *           |  thinks, and every edit and every shell command asks,
 *           |  whatever a grant or the notebook's preset says. Build:
 *           |  the notebook's usual preset, as before.
 *  How      |  The mode is a thread setting (`lab_mode`, absent means
 *           |  Build). The lab bridge reads it at each ask (event-
 *           |  mirror.ts), so a switch in the middle of a run applies
 *           |  from the next step, and the run says so. planCeiling()
 *           |  only ever makes an "allow" into an "ask": a refusal
 *           |  stays a refusal, and a call that already asks still
 *           |  asks. The ask carries no suggestions, so approving it
 *           |  leaves no grant behind: Plan never creates one.
 *  Note     |  A mode that cannot be read is Plan: the narrower one.
 * ------------------------------------------------------------------
 */

import type { LabMode } from '@nvx/contracts';
import { redactText } from '../obs/redact';
import type { DecisionResult } from '../permissions/decide';
import type { NewDecision } from '../permissions/store';
import type { ThreadRepo } from '../threads/repo';

/** The actions Plan makes ask: a file written and a command run. Reads, searches and the web follow the preset. */
export const PLAN_ASKS: ReadonlySet<string> = new Set(['fs.write', 'shell.exec']);

/** Where the bridge reads the mode of a thread. */
export type ModeSource = (threadId: string) => Promise<LabMode> | LabMode;

/** Why Plan asks, in the words the approval and the composer use. */
export const PLAN_WHY = 'Plan mode: every edit and command asks.';

/**
 * Does this hosted tool (a connector's, or a code tool Core offers the lab) change something? It is not marked
 * read-only and is not an AUTO read: a rename, a commit, an issue opened. Plan asks before those too.
 */
export const changesThings = (t: { readOnly?: boolean; tier: string } | undefined): boolean =>
  !!t && t.readOnly !== true && t.tier !== 'auto';

/** Does Plan mode make this step ask (an edit or a command, or a hosted tool that changes things)? */
export const planWouldAsk = (mode: LabMode, action: string, hostedWrite = false): boolean =>
  mode === 'plan' && (PLAN_ASKS.has(action) || hostedWrite);

/** AZ1: what the engine is told when Plan mode declines a step in the Auto tier, where nobody is asked. */
export const PLAN_DECLINED_REPLY =
  'Auto mode did not run this, and nobody was asked: the lab is in Plan mode, so edits and commands wait for Build. Say in your answer what you would change, and carry on with the plan.';

/** AZ1: the log row for that decline. It is written before the gate runs, so the log never says the step was done. */
export const planDeclinedRow = (
  step: Pick<NewDecision, 'action' | 'resource' | 'tier'>,
  by: Pick<NewDecision, 'userId' | 'principal' | 'runId' | 'traceId'>,
): NewDecision => ({
  ...by,
  action: step.action,
  resource: redactText(step.resource),
  tier: step.tier,
  outcome: 'denied',
  rung: 'policy',
  policyId: 'az.declined',
  az: 'declined',
  note: 'The lab is in Plan mode, where edits and commands wait for Build. Auto did not ask: it declined and carried on with the plan',
});

/**
 * In Plan, a call the gate would let through asks instead. Nothing else changes. `hostedWrite`: the call is a
 * hosted tool that changes something (changesThings), whatever its action is called.
 */
export function planCeiling(
  d: DecisionResult,
  mode: LabMode,
  action: string,
  hostedWrite = false,
): DecisionResult {
  if (d.outcome !== 'allow' || !planWouldAsk(mode, action, hostedWrite)) return d;
  return {
    outcome: 'ask',
    tier: d.tier === 'critical' ? 'critical' : 'gated',
    resource: d.resource,
    suggestions: [],
    reason: PLAN_WHY,
    rule: 'lab.plan',
  };
}

/** The mode a thread is in: its setting, Build when it has none, Plan when the thread is not there. */
export function threadMode(repo: Pick<ThreadRepo, 'getThread'>): ModeSource {
  return async (threadId) => {
    const t = await repo.getThread(threadId);
    if (!t) return 'plan';
    return (t.settings as { lab_mode?: string }).lab_mode === 'plan' ? 'plan' : 'build';
  };
}
