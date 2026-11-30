/**
 * ------------------------------------------------------------------
 *  Title    |  Runs: the words
 *  Ref      |  ROADMAP.md RL1 sections 3.2, 3.3, 6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The sentences the Runs list and a run's record header
 *           |  use: the shown status (Queued, Working, Needs you,
 *           |  Waiting for a node, Done, Failed, Stopped), the kind,
 *           |  the cost with its basis, and what a row says to a
 *           |  screen reader.
 *  How      |  Pure functions over the contract's RunLedgerRow, tested
 *           |  on their own. A plan run is never shown as money; an
 *           |  estimate is marked; a figure Ancile does not have is
 *           |  "Not recorded", never $0.00.
 * ------------------------------------------------------------------
 */

import {
  type AutomationOutcome,
  type AutomationTrigger,
  type LedgerKind,
  nodeSpend,
  type RunLedgerRow,
  type RunLedgerTotals,
  type StoppedBy,
} from '@nvx/contracts';
import { compact, usd } from '../../lib/format';

export type ShownStatus =
  | 'Queued'
  | 'Working'
  | 'Needs you'
  | 'Waiting for a node'
  | 'Done'
  | 'Failed'
  | 'Stopped';

/** The words the screen uses for a run's status. A stalled run needs you; an interrupted one too. */
export function statusWords(r: Pick<RunLedgerRow, 'status' | 'stalled'>): ShownStatus {
  if (r.stalled) return 'Needs you';
  switch (r.status) {
    case 'queued':
      return 'Queued';
    case 'running':
      return 'Working';
    case 'waiting_approval':
    case 'interrupted':
      return 'Needs you';
    case 'waiting_compute':
      return 'Waiting for a node';
    case 'succeeded':
      return 'Done';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Stopped';
  }
}

/** Live: something is happening now, so the row gets the pulse (a static mark under Reduced motion). */
export const isLive = (r: Pick<RunLedgerRow, 'status' | 'stalled'>) => r.status === 'running' && !r.stalled;

/** Where a row sits in the colour language: attention, fail or quiet. */
export type StateTone = 'live' | 'waiting' | 'failed' | 'finished' | 'stopped';
export function toneOf(r: Pick<RunLedgerRow, 'status' | 'stalled'>): StateTone {
  const s = statusWords(r);
  return s === 'Failed'
    ? 'failed'
    : s === 'Stopped'
      ? 'stopped'
      : s === 'Done'
        ? 'finished'
        : s === 'Working'
          ? 'live'
          : 'waiting';
}

const KINDS: Record<LedgerKind, string> = {
  chat_turn: 'Chat',
  agent: 'Agent',
  research: 'Research',
  factcheck: 'Fact check',
  automation: 'Automation',
  diagnostic: 'Check',
  flow_try: 'Flow try',
  claude_code: 'Claude Code',
  compute: 'Compute',
  extension: 'Extension',
  engine: 'Engine',
};
export const kindWords = (k: LedgerKind): string => KINDS[k];
export const KIND_OPTIONS = (Object.keys(KINDS) as LedgerKind[]).map((value) => ({
  value,
  label: KINDS[value],
}));

export const STATUS_OPTIONS = [
  { value: 'queued', label: 'Queued' },
  { value: 'running', label: 'Working' },
  { value: 'waiting_approval', label: 'Waiting for approval' },
  { value: 'waiting_compute', label: 'Waiting for a node' },
  { value: 'interrupted', label: 'Interrupted' },
  { value: 'succeeded', label: 'Done' },
  { value: 'failed', label: 'Failed' },
  { value: 'cancelled', label: 'Stopped' },
] as const;

/** Money for a row: two digits, and "under a cent" rather than $0.00 for a real but tiny cost. */
export function money(n: number): string {
  if (n > 0 && n < 0.005) return '<$0.01';
  return usd(n, n >= 100 ? 0 : 2);
}

/**
 * What a row's cost column says, and how sure it is. `mark` is the small word after an estimate or a plan run.
 * A plan run shows "Plan", never an amount in dollars; tokens carry the size of it.
 */
export interface CostWords {
  text: string;
  mark: 'estimated' | 'plan' | 'local' | 'not recorded' | null;
  /** The sentence for a tooltip and a screen reader. */
  title: string;
}
export function costWords(
  r: Pick<RunLedgerRow, 'cost_usd' | 'plan_usd' | 'cost_basis' | 'status' | 'backfilled' | 'input_tokens'>,
): CostWords {
  const ended = r.status === 'succeeded' || r.status === 'failed' || r.status === 'cancelled';
  if (r.cost_basis === 'plan')
    return {
      text: 'Plan',
      mark: 'plan',
      title: 'Covered by your plan, so there is no charge. Tokens show the size.',
    };
  if (r.cost_basis === 'local')
    return {
      text: 'Local',
      mark: 'local',
      title: 'Ran on this computer or a node paid by the hour, so there is no per-token charge.',
    };
  if (r.cost_usd === null) {
    if (!ended) return { text: '', mark: null, title: 'The cost is worked out when the run ends.' };
    if (r.input_tokens === null)
      return {
        text: 'Not recorded',
        mark: 'not recorded',
        title: 'This run is from before Ancile recorded cost, so there is no figure.',
      };
    return { text: '', mark: null, title: 'No charge' };
  }
  const text = money(r.cost_usd);
  if (r.cost_basis === 'estimated')
    return {
      text,
      mark: 'estimated',
      title: 'An estimate. The provider did not report the cost, so Ancile worked it out from list prices.',
    };
  if (r.cost_usd === 0) return { text: '', mark: null, title: 'No charge' };
  return { text, mark: null, title: 'As reported by the provider.' };
}

/** "Done, 1.2k tokens" style size line for a row; empty when nothing is recorded. */
export function tokensWords(r: Pick<RunLedgerRow, 'input_tokens' | 'output_tokens'>): string {
  if (r.input_tokens === null && r.output_tokens === null) return '';
  return `${compact((r.input_tokens ?? 0) + (r.output_tokens ?? 0))} tokens`;
}

/** The model a row shows: the first that answered, and "+2" for more. */
export function modelsWords(models: readonly string[], name: (id: string) => string): string {
  const first = models[0];
  if (!first) return '';
  return models.length > 1 ? `${name(first)} +${models.length - 1}` : name(first);
}

const TRIGGERS: Record<AutomationTrigger, string> = {
  schedule: 'On schedule',
  run_now: 'Run now',
  event: 'An event it listens for',
  late: 'Late: the computer was off or asleep when it was due',
};
export const triggerWords = (t: AutomationTrigger) => TRIGGERS[t];

const OUTCOMES: Record<AutomationOutcome, string> = {
  sent: 'Started an answer',
  busy: 'Skipped: the last run was still going',
  unchanged: 'Nothing changed, so nothing was added',
  skipped: 'Skipped',
  failed: 'Failed',
};
export const outcomeWords = (o: AutomationOutcome) => OUTCOMES[o];

const STOPPERS: Record<StoppedBy, string> = {
  person: 'Stopped by you',
  stop_all: 'Stopped by Stop everything',
  budget: 'Stopped at a spending limit',
  watchdog: 'Stopped because it stopped making progress',
  permission: 'Stopped because a permission was refused',
};
export const stoppedWords = (s: StoppedBy) => STOPPERS[s];

/** "1 min", "2 h 5 min", "40 s": how long a run was working. */
export function durationWords(ms: number | null): string {
  if (ms === null) return '';
  const s = Math.round(ms / 1000);
  if (s < 1) return 'under a second';
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min${s % 60 ? ` ${s % 60} s` : ''}`;
  const h = Math.floor(m / 60);
  return `${h} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

/** Step detail (the stream of a run) is kept 7 days after it ends; then the record says so. */
export const STEP_DETAIL_DAYS = 7;
export function stepDetailExpired(r: Pick<RunLedgerRow, 'ended_at'>, now = Date.now()): boolean {
  return r.ended_at !== null && now - Date.parse(r.ended_at) > STEP_DETAIL_DAYS * 86_400_000;
}

/** Node spend of a row's compute actions, in words, or null when it has none. */
export function nodeSpendWords(r: Pick<RunLedgerRow, 'compute'>): string | null {
  const s = nodeSpend(r.compute);
  if (s.usd === null) return null;
  return s.basis === 'estimated'
    ? `About ${money(s.usd)} of node time (estimated)`
    : `${money(s.usd)} of node time`;
}

/** The totals line over the filter. Plan is shown as a count of tokens elsewhere, never as dollars here. */
export function totalsLine(t: RunLedgerTotals): string {
  if (t.runs === 0) return '';
  const parts = [`${t.runs} ${t.runs === 1 ? 'run' : 'runs'}`, money(t.cost_usd)];
  if (t.estimated_usd > 0) parts.push(`${money(t.estimated_usd)} of it estimated`);
  if (t.unrecorded > 0) parts.push(`${t.unrecorded} with no cost recorded`);
  return parts.join(' · ');
}

/** What a row says to a screen reader: status, kind, model, time and cost, in that order. */
export function rowLabel(
  r: RunLedgerRow,
  parts: { model: string; when: string; notebook: string | null },
): string {
  const cost = costWords(r);
  const costSaid = cost.text
    ? cost.mark === 'estimated'
      ? `${cost.text}, estimated`
      : cost.mark === 'plan'
        ? 'Covered by plan'
        : cost.text
    : 'No charge';
  return [
    `${statusWords(r)}.`,
    `${kindWords(r.kind)}.`,
    parts.model ? `${parts.model}.` : null,
    parts.notebook ? `${parts.notebook}.` : null,
    `${parts.when}.`,
    `${costSaid}.`,
  ]
    .filter(Boolean)
    .join(' ');
}
