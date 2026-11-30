/**
 * ------------------------------------------------------------------
 *  Title    |  The six claims of the attention budget
 *  Ref      |  UR2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one view with six claims arriving at once, and the
 *           |  motif at rest counted beside them: the scenario the
 *           |  arbiter's test and the gallery's ledger story share,
 *           |  so the picture and the rule cannot drift apart.
 *  How      |  P23B_CLAIMS is the list, in the order the table shows
 *           |  it; P23B_LEDGER is what each must be told. A test makes
 *           |  the arbiter produce exactly this.
 * ------------------------------------------------------------------
 */

import type { Claim, GrantState } from './attention';

export const P23B_VIEW = '/t/gauge-flow';

export const P23B_CLAIMS: readonly Claim[] = [
  {
    id: 'approve-push',
    class: 'safety',
    kind: 'toast',
    view: P23B_VIEW,
    text: 'Approve: push 3 commits?',
    how: 'the gate',
  },
  {
    id: 'claude-code-needs-you',
    class: 'waiting',
    kind: 'badge',
    view: P23B_VIEW,
    text: 'Claude Code needs you',
    how: 'amber notch, one pulse',
  },
  {
    id: 'agents',
    class: 'live',
    kind: 'motion',
    view: P23B_VIEW,
    mergeKey: 'agents',
    count: 3,
    text: 'agent working',
    plural: 'agents working',
  },
  { id: 'near-limit', class: 'value', kind: 'badge', view: P23B_VIEW, text: "Near today's limit" },
  { id: 'hundredth-run', class: 'pride', kind: 'motion', view: P23B_VIEW, text: '100th run of Gauge flow' },
  {
    id: 'tide-tables',
    class: 'other',
    kind: 'badge',
    view: P23B_VIEW,
    text: 'Tide tables updated',
    from: { extension: 'tide-tables' },
  },
  {
    id: 'courtyard',
    class: 'other',
    kind: 'motif',
    view: P23B_VIEW,
    text: 'Motif at rest: the courtyard',
  },
];

/** What the design says becomes of each, by claim id. */
export const P23B_LEDGER: Readonly<Record<string, { state: GrantState; what: string }>> = {
  'approve-push': { state: 'granted', what: 'Granted: the gate' },
  'claude-code-needs-you': { state: 'granted', what: 'Granted: amber notch, one pulse' },
  agents: { state: 'merged', what: 'Merged into one line in the bar' },
  'near-limit': { state: 'moved-to-bar', what: "Moved to the bar's instrument" },
  'hundredth-run': { state: 'waiting', what: 'Waits until the view is idle' },
  'tide-tables': { state: 'gathered', what: 'Gathered in the bar' },
  courtyard: { state: 'granted', what: 'Counted like any other claim' },
};
