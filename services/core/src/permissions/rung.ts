/**
 * ------------------------------------------------------------------
 *  Title    |  Which rung decided a call
 *  Ref      |  docs/auto-mode.md (The ladder) · SC7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every permission decision says which rung of the ladder
 *           |  (or of the gate) decided it, so the Why view can say it
 *           |  in plain words.
 *  How      |  The gate names the rung itself. `defaultRung` is for the
 *           |  other places that record a decision (your answer to an
 *           |  approval, one that expired, a saved result returned):
 *           |  it reads the outcome and the rule that said no.
 *  Note     |  A rung is a record, never a permission: nothing reads it
 *           |  to decide anything.
 * ------------------------------------------------------------------
 */

import type { DecisionRung } from '@nvx/contracts';

/** The rule ids that are the thread's or notebook's limits rather than a fixed floor. */
const SCOPE_RULE = /^(scope|privacy)\./;

/** The rung of a decision recorded without one: from its outcome and the rule that decided. */
export function defaultRung(d: {
  outcome: 'auto' | 'grant' | 'approved' | 'denied' | 'policy_deny' | 'expired';
  policyId?: string | null;
}): DecisionRung {
  switch (d.outcome) {
    case 'approved':
    case 'denied':
    case 'expired':
      return 'person';
    case 'grant':
      return 'grant';
    case 'auto':
      return 'policy';
    case 'policy_deny': {
      const p = d.policyId ?? '';
      if (SCOPE_RULE.test(p)) return 'scope';
      if (p === '' || /^(preset|base|admin|policy)[.-]/.test(p) || !p.includes('.')) return 'policy';
      return 'floor';
    }
  }
}

/** The rung a gate refusal came from, by how it was refused. */
export function rungOfDeny(via: string, policyId?: string | null): DecisionRung {
  if (via === 'scope') return 'scope';
  if (via === 'policy') return 'policy';
  if (via === 'grant') return 'grant';
  if (via === 'floor' || via === 'mcp_changed' || via === 'normalize')
    return SCOPE_RULE.test(policyId ?? '') ? 'scope' : 'floor';
  return 'policy';
}
