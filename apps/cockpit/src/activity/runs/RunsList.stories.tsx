/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Runs (the ledger list and a run's record)
 *  Ref      |  RL1c · spec RL1 section 6 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every ledger state the spec lists: loading, empty, a
 *           |  normal day, hundreds of runs, filtered to nothing, an
 *           |  estimated cost, a plan run, a private row in
 *           |  presentation mode, Core away, interrupted, stalled,
 *           |  older runs as daily totals, and step detail expired.
 *  How      |  RunsView and RunRecordView are pure, so each state is
 *           |  props. Times are relative to the gallery's fixed now.
 * ------------------------------------------------------------------
 */

import type { RunLedgerRow } from '@nvx/contracts';
import { defineStories, na } from '../../../testbed/gallery/define';
import type { StoryCtx } from '../../../testbed/gallery/types';
import { dayRow, ledgerRow, manyRows, totalsOf } from './fixtures';
import { RunRecordView } from './RunRecord';
import { RunsView, type RunsViewProps } from './RunsList';

const noop = () => undefined;
const MIN = 60_000;
const DAY = 86_400_000;

const nowOf = (c: StoryCtx) => Date.parse(c.ago(0));

function rows(
  c: StoryCtx,
  n: number,
  make: (i: number) => Record<string, unknown> = () => ({}),
): RunLedgerRow[] {
  const model = c.hard ? c.str.model : 'anthropic/claude-haiku-4';
  return manyRows(n, (i) => ({
    run_id: `run_${String(i).padStart(6, '0')}`,
    queued_at: c.ago((i + 1) * 7 * MIN),
    started_at: c.ago((i + 1) * 7 * MIN - 1000),
    ended_at: c.ago((i + 1) * 7 * MIN - 9000),
    models: [model],
    notebook_id: i % 3 === 0 ? 'ntb_1' : i % 3 === 1 ? 'ntb_2' : null,
    cost_usd: 0.002 + (i % 9) * 0.011,
    ...make(i),
  }));
}

function view(
  c: StoryCtx,
  over: Partial<RunsViewProps> & { n?: number; make?: (i: number) => Record<string, unknown> } = {},
) {
  const { n, make, ...rest } = over;
  const list = rest.rows ?? rows(c, n ?? 6, make);
  const model = c.hard ? c.str.model : 'anthropic/claude-haiku-4';
  const props: RunsViewProps = {
    phase: 'ready',
    rows: list,
    totals: totalsOf(list),
    days: undefined,
    hasOlder: false,
    keptDays: 90,
    filters: {},
    onFilters: noop,
    notebooks: [
      { id: 'ntb_1', title: c.hard ? c.str.title : 'Quarterly planning' },
      { id: 'ntb_2', title: c.hard ? c.str.unbroken : 'Reading list' },
    ],
    models: [model],
    presenting: false,
    more: false,
    loadingMore: false,
    onMore: noop,
    onOpen: noop,
    onRetry: noop,
    now: nowOf(c),
    ...rest,
  };
  return (
    <div style={{ padding: 8, maxWidth: 720, minWidth: 0 }}>
      <RunsView {...props} />
    </div>
  );
}

const record = (c: StoryCtx, row: RunLedgerRow, over: { presenting?: boolean; now?: number } = {}) => (
  <div style={{ padding: 8, maxWidth: 420, minWidth: 0 }}>
    <RunRecordView
      row={row}
      presenting={over.presenting ?? false}
      notebookTitle={c.hard ? c.str.title : 'Quarterly planning'}
      now={over.now ?? nowOf(c)}
      onOpenTrace={noop}
      onShowAnswers={noop}
    />
  </div>
);

const days = (c: StoryCtx) =>
  c.list({ normal: 4, hard: 9 }, (i) =>
    dayRow({
      day: new Date(Date.parse(c.ago(0)) - (95 + i) * DAY).toISOString().slice(0, 10),
      kind: i % 3 === 0 ? 'automation' : 'chat_turn',
      model: c.hard ? c.str.model : 'anthropic/claude-haiku-4',
      notebook_id: i % 2 ? 'ntb_1' : null,
      runs: 3 + i * 5,
      reported_usd: i % 4 === 3 ? 0 : 0.12 * (i + 1),
      estimated_usd: i % 4 === 2 ? 0.05 : 0,
      plan_usd: i % 4 === 3 ? 0.4 : 0,
    }),
  );

export default defineStories({
  id: 'activity.runs',
  title: 'Runs',
  minTile: [320, 700],
  maturity: 'draft',
  meta: { layer: 2, intent: 'monitor', attention: 'medium', signals: { consumes: ['run.ledger.changed'] } },
  states: {
    loading: (c) => view(c, { phase: 'loading', rows: [] }),
    empty: (c) => view(c, { rows: [] }),
    error: (c) => view(c, { phase: 'error', rows: [], error: new Error('The runs could not be read') }),
    partial: (c) =>
      view(c, {
        n: 8,
        make: (i) =>
          i === 1
            ? {
                status: 'running',
                ended_at: null,
                cost_usd: null,
                cost_basis: 'none',
                input_tokens: null,
                output_tokens: null,
              }
            : i === 3
              ? { status: 'failed', error_code: 'run.vanished' }
              : i === 5
                ? { status: 'cancelled', stopped_by: 'person' }
                : {},
      }),
    cancelled: (c) => view(c, { n: 3, make: () => ({ status: 'cancelled', stopped_by: 'stop_all' }) }),
    offline: (c) => view(c, { n: 5, away: true }),
    private: (c) =>
      view(c, {
        presenting: true,
        n: 5,
        hasOlder: true,
        days: days(c),
      }),
    noKey: na('The list reads the ledger; it does not call a provider.'),
    overBudget: na('Budgets are RL2; this list only shows what runs cost.'),
    modelUnavailable: na('The list reads the ledger; a missing model shows as the id it was run with.'),

    normalDay: (c) => view(c, { n: 6 }),
    hundredsOfRuns: {
      render: (c) => view(c, { n: 400, more: true }),
      stage: { fill: true, at: ['centre', 'tl'] },
    },
    filteredToNothing: (c) => view(c, { rows: [], filters: { kind: 'agent', status: 'failed' } }),
    estimatedCost: (c) =>
      view(c, {
        n: 4,
        make: (i) => (i % 2 === 0 ? { kind: 'claude_code', cost_basis: 'estimated', cost_usd: 0.42 } : {}),
      }),
    planRun: (c) =>
      view(c, {
        n: 4,
        make: (i) =>
          i % 2 === 0
            ? {
                kind: 'claude_code',
                cost_basis: 'plan',
                cost_usd: null,
                plan_usd: 0.42,
                models: ['claude-code/sonnet'],
              }
            : {},
      }),
    interrupted: (c) =>
      view(c, { n: 3, make: (i) => (i === 0 ? { status: 'interrupted', ended_at: null } : {}) }),
    stalled: (c) =>
      view(c, { n: 3, make: (i) => (i === 0 ? { status: 'running', stalled: true, ended_at: null } : {}) }),
    waitingForNode: (c) =>
      view(c, { n: 3, make: (i) => (i === 0 ? { status: 'waiting_compute', ended_at: null } : {}) }),
    olderRunsAsDailyTotals: (c) => view(c, { n: 3, hasOlder: true, days: days(c) }),
    automationWithAnswers: (c) =>
      view(c, {
        n: 4,
        make: (i) =>
          i === 0
            ? {
                kind: 'automation',
                models: [],
                children: 2,
                automation: { automation_id: 'aut_1', trigger: 'schedule', outcome: 'sent' },
              }
            : {},
      }),
    computeRow: (c) =>
      view(c, {
        n: 3,
        make: (i) =>
          i === 0
            ? {
                kind: 'compute',
                models: [],
                notebook_id: null,
                cost_usd: null,
                cost_basis: 'none',
                engine: 'local',
              }
            : {},
      }),

    recordNormal: (c) => record(c, rows(c, 1)[0] as RunLedgerRow),
    recordEstimated: (c) =>
      record(
        c,
        rows(c, 1, () => ({
          kind: 'claude_code',
          cost_basis: 'estimated',
          cost_usd: 0.42,
          rounds: 3,
          tool_calls: 5,
          approvals: 1,
        }))[0] as RunLedgerRow,
      ),
    recordStepDetailExpired: (c) =>
      record(
        c,
        ledgerRow({
          queued_at: c.ago(20 * DAY),
          ended_at: c.ago(20 * DAY - 9000),
          models: [c.hard ? c.str.model : 'anthropic/claude-haiku-4'],
        }),
      ),
    recordAutomation: (c) =>
      record(
        c,
        ledgerRow({
          kind: 'automation',
          trace_id: '0'.repeat(32),
          queued_at: c.ago(MIN),
          ended_at: c.ago(MIN - 3000),
          models: ['anthropic/claude-haiku-4'],
          children: 1,
          automation: { automation_id: 'aut_1', trigger: 'late', outcome: 'sent' },
        }),
      ),
    recordCompute: (c) =>
      record(
        c,
        ledgerRow({
          kind: 'compute',
          trace_id: '0'.repeat(32),
          models: [],
          notebook_id: null,
          cost_usd: null,
          cost_basis: 'none',
          engine: 'local',
          queued_at: c.ago(MIN),
          ended_at: c.ago(MIN),
          compute: [
            {
              at: c.ago(MIN),
              action: 'start',
              by: 'agent',
              node_id: 'n1',
              node_name: c.hard ? c.str.slug : 'agent A6000',
              rate_usd_hour: 0.79,
              expected_hours: 2,
              estimated_usd: 1.58,
              settled_usd: null,
              reason: c.hard
                ? c.str.sentence
                : 'Run the 32B evaluation the person asked for, which needs a 48 GB card',
              note: '',
            },
          ],
        }),
      ),
    recordPrivatePresenting: (c) => record(c, rows(c, 1)[0] as RunLedgerRow, { presenting: true }),
    recordFailed: (c) =>
      record(
        c,
        ledgerRow({
          status: 'failed',
          error_code: 'run.vanished',
          queued_at: c.ago(5 * MIN),
          ended_at: c.ago(4 * MIN),
        }),
      ),
  },
});
