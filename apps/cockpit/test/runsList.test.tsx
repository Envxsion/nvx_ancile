/**
 * ------------------------------------------------------------------
 *  Title    |  Runs: the ledger list, wording and record
 *  Ref      |  RL1c · spec RL1 sections 3.2, 3.3, 6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The shown status words, the cost with its basis (an
 *           |  estimate and a plan run are marked, a plan run is never
 *           |  money, an unknown figure is "Not recorded"), a windowed
 *           |  list that draws only the rows in view, rows that say
 *           |  status and cost to a screen reader, presentation mode
 *           |  that names no notebook, and a record that says "Step
 *           |  detail expired" once the steps are pruned.
 * ------------------------------------------------------------------
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { dayRow, ledgerRow, manyRows, totalsOf } from '../src/activity/runs/fixtures';
import { RunRecordView } from '../src/activity/runs/RunRecord';
import { ROW_H, RunsView, type RunsViewProps, windowOf } from '../src/activity/runs/RunsList';
import {
  costWords,
  durationWords,
  nodeSpendWords,
  rowLabel,
  statusWords,
  stepDetailExpired,
  totalsLine,
} from '../src/activity/runs/wording';

const NOW = Date.parse('2026-11-04T01:30:00.000Z');

describe('the shown status words (section 3.2)', () => {
  it('maps every status to the words, and a stalled or interrupted run needs you', () => {
    const w = (status: string, stalled = false) => statusWords({ status: status as never, stalled });
    expect(w('queued')).toBe('Queued');
    expect(w('running')).toBe('Working');
    expect(w('waiting_approval')).toBe('Needs you');
    expect(w('interrupted')).toBe('Needs you');
    expect(w('running', true)).toBe('Needs you');
    expect(w('waiting_compute')).toBe('Waiting for a node');
    expect(w('succeeded')).toBe('Done');
    expect(w('failed')).toBe('Failed');
    expect(w('cancelled')).toBe('Stopped');
  });
});

describe('cost with its basis', () => {
  it('shows reported money plainly, an estimate marked, and tiny amounts as under a cent', () => {
    expect(costWords(ledgerRow({ cost_usd: 0.0123 }))).toMatchObject({ text: '$0.01', mark: null });
    expect(costWords(ledgerRow({ cost_usd: 0.0012 }))).toMatchObject({ text: '<$0.01' });
    expect(costWords(ledgerRow({ cost_usd: 0.4, cost_basis: 'estimated' }))).toMatchObject({
      text: '$0.40',
      mark: 'estimated',
    });
  });

  it('a plan run is never shown as money', () => {
    const c = costWords(ledgerRow({ cost_usd: null, plan_usd: 0.4, cost_basis: 'plan' }));
    expect(c).toMatchObject({ text: 'Plan', mark: 'plan' });
    expect(c.text).not.toMatch(/\$/);
    expect(c.title).not.toMatch(/\$/);
  });

  it('a figure Ancile does not have is "Not recorded", never $0.00', () => {
    const old = ledgerRow({
      cost_usd: null,
      cost_basis: 'none',
      input_tokens: null,
      output_tokens: null,
      backfilled: true,
    });
    expect(costWords(old)).toMatchObject({ text: 'Not recorded', mark: 'not recorded' });
    // A run still working has no figure yet, and says nothing.
    expect(
      costWords(ledgerRow({ status: 'running', cost_usd: null, cost_basis: 'none', input_tokens: null }))
        .text,
    ).toBe('');
  });

  it('a run that spent nothing says no charge rather than $0.00', () => {
    expect(costWords(ledgerRow({ cost_usd: 0, cost_basis: 'none' })).text).toBe('');
    expect(
      rowLabel(ledgerRow({ cost_usd: 0, cost_basis: 'none' }), {
        model: 'Haiku',
        when: '2 min ago',
        notebook: null,
      }),
    ).toMatch(/No charge/);
  });

  it('totals say how much is estimated and how many have no figure', () => {
    expect(totalsLine({ runs: 3, cost_usd: 1.5, estimated_usd: 0.5, plan_usd: 0.2, unrecorded: 1 })).toBe(
      '3 runs · $1.50 · $0.50 of it estimated · 1 with no cost recorded',
    );
    expect(totalsLine({ runs: 0, cost_usd: 0, estimated_usd: 0, plan_usd: 0, unrecorded: 0 })).toBe('');
  });

  it('node time is an estimate until the Controller’s total is known', () => {
    const e = (settled: number | null) => ({
      at: '2026-11-04T01:00:00.000Z',
      action: 'start' as const,
      by: 'agent' as const,
      node_id: 'n1',
      node_name: 'A6000',
      rate_usd_hour: 0.5,
      expected_hours: 2,
      estimated_usd: 1,
      settled_usd: settled,
      reason: 'Needs a 48 GB card',
      note: '',
    });
    expect(nodeSpendWords({ compute: [e(null)] })).toBe('About $1.00 of node time (estimated)');
    expect(nodeSpendWords({ compute: [e(0.8)] })).toBe('$0.80 of node time');
    expect(nodeSpendWords({})).toBeNull();
  });

  it('durations read plainly', () => {
    expect(durationWords(400)).toBe('under a second');
    expect(durationWords(63_000)).toBe('1 min 3 s');
    expect(durationWords(7_500_000)).toBe('2 h 5 min');
  });
});

const props = (over: Partial<RunsViewProps> = {}): RunsViewProps => {
  const rows = over.rows ?? manyRows(3);
  return {
    phase: 'ready',
    rows,
    totals: totalsOf(rows),
    days: undefined,
    hasOlder: false,
    keptDays: 90,
    filters: {},
    onFilters: vi.fn(),
    notebooks: [{ id: 'ntb_1', title: 'Secret project' }],
    models: ['anthropic/claude-haiku-4'],
    presenting: false,
    more: false,
    loadingMore: false,
    onMore: vi.fn(),
    onOpen: vi.fn(),
    onRetry: vi.fn(),
    now: NOW,
    ...over,
  };
};

describe('the windowed list', () => {
  it('draws only the rows in view for hundreds of runs, and the scroll height is the whole list', () => {
    const rows = manyRows(400);
    const { container } = render(<RunsView {...props({ rows, viewHeight: 416 })} />);
    const drawn = container.querySelectorAll('.rl-item').length;
    expect(drawn).toBeGreaterThan(0);
    expect(drawn).toBeLessThan(30);
    expect((container.querySelector('.rl-list') as HTMLElement).style.height).toBe(`${400 * ROW_H}px`);
    // Every drawn row says where it sits in the whole list.
    expect(container.querySelector('.rl-item')?.getAttribute('aria-setsize')).toBe('400');
    expect(container.querySelector('.rl-item')?.getAttribute('aria-posinset')).toBe('1');
  });

  it('windowOf draws a few rows past each edge and never past the list', () => {
    expect(windowOf(400, 0, 416)).toEqual({ from: 0, to: Math.ceil(416 / ROW_H) + 6 });
    expect(windowOf(400, 100 * ROW_H, 416).from).toBe(94);
    expect(windowOf(5, 0, 416)).toEqual({ from: 0, to: 5 });
  });

  it('asks for the next page near the end of what is loaded', () => {
    const onMore = vi.fn();
    render(<RunsView {...props({ rows: manyRows(4), more: true, onMore })} />);
    expect(onMore).toHaveBeenCalled();
    const idle = vi.fn();
    render(<RunsView {...props({ rows: manyRows(4), more: false, onMore: idle })} />);
    expect(idle).not.toHaveBeenCalled();
  });
});

describe('rows', () => {
  it('announce status, kind, model, notebook, time and cost, and open the record on a press', () => {
    const onOpen = vi.fn();
    const rows = [ledgerRow({ cost_usd: 0.4, cost_basis: 'estimated' })];
    render(<RunsView {...props({ rows, onOpen })} />);
    const btn = screen.getByRole('button', { name: /Done\. Chat\./ });
    expect(btn.getAttribute('aria-label')).toMatch(/Secret project/);
    expect(btn.getAttribute('aria-label')).toMatch(/\$0\.40, estimated/);
    fireEvent.click(btn);
    expect(onOpen).toHaveBeenCalledWith(rows[0]);
  });

  it('moves between rows with the arrow keys', () => {
    render(<RunsView {...props({ rows: manyRows(5) })} />);
    const first = screen.getAllByRole('button').find((b) => b.getAttribute('data-i') === '0') as HTMLElement;
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(document.activeElement?.getAttribute('data-i')).toBe('1');
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'End' });
    expect(document.activeElement?.getAttribute('data-i')).toBe('4');
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Home' });
    expect(document.activeElement?.getAttribute('data-i')).toBe('0');
  });

  it('puts one row in the Tab order, however many runs there are', () => {
    const { container } = render(<RunsView {...props({ rows: manyRows(400), viewHeight: 416 })} />);
    const stops = [...container.querySelectorAll<HTMLButtonElement>('.rl-row')].filter(
      (b) => b.tabIndex === 0,
    );
    expect(stops).toHaveLength(1);
    expect(stops[0]?.getAttribute('data-i')).toBe('0');
  });

  it('marks an estimate on the row and shows a plan run as Plan, never as dollars', () => {
    const rows = [
      ledgerRow({ run_id: 'run_a', cost_usd: 0.4, cost_basis: 'estimated' }),
      ledgerRow({ run_id: 'run_b', cost_usd: null, plan_usd: 0.4, cost_basis: 'plan' }),
    ];
    const { container } = render(<RunsView {...props({ rows })} />);
    const costs = [...container.querySelectorAll('.rl-row__cost')].map((c) => c.textContent);
    expect(costs).toEqual(['$0.40est.', 'Plan']);
  });

  it('a live run gets the pulse, which Reduced motion makes a static mark in the stylesheet', () => {
    const { container } = render(
      <RunsView {...props({ rows: [ledgerRow({ status: 'running', ended_at: null })] })} />,
    );
    expect(container.querySelector('.act__pulse')).not.toBeNull();
  });
});

describe('presentation mode', () => {
  it('names no notebook in a row, in the filter or in the daily totals', () => {
    const { container } = render(
      <RunsView
        {...props({
          presenting: true,
          hasOlder: true,
          days: [dayRow()],
          filters: {},
        })}
      />,
    );
    expect(container.textContent).not.toMatch(/Secret project/);
    expect(container.textContent).toMatch(/A notebook/);
    expect(within(container).getByRole('option', { name: 'Notebook 1' })).toBeTruthy();
  });

  it('shows the notebook’s name when not presenting', () => {
    const { container } = render(<RunsView {...props()} />);
    expect(container.textContent).toMatch(/Secret project/);
  });
});

describe('states', () => {
  it('says there are no runs yet, and says nothing fits when a filter hides them all', () => {
    const { rerender } = render(<RunsView {...props({ rows: [], totals: totalsOf([]) })} />);
    expect(screen.getByText('No runs yet')).toBeTruthy();
    const onFilters = vi.fn();
    rerender(
      <RunsView {...props({ rows: [], totals: totalsOf([]), filters: { kind: 'agent' }, onFilters })} />,
    );
    expect(screen.getByText('No runs match')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear filters' })[0] as HTMLElement);
    expect(onFilters).toHaveBeenCalledWith({});
  });

  it('shows older runs as daily totals with the words that explain them', () => {
    render(
      <RunsView
        {...props({
          hasOlder: true,
          days: [dayRow(), dayRow({ day: '2026-08-01', plan_usd: 0.4, reported_usd: 0, runs: 1 })],
        })}
      />,
    );
    expect(screen.getByText('Older runs are kept as daily totals')).toBeTruthy();
    expect(screen.getByText('14 runs')).toBeTruthy();
    expect(screen.getByText('1 run')).toBeTruthy();
    expect(screen.getByText('Plan')).toBeTruthy();
  });

  it('keeps the rows when Core stops answering, and says they are from earlier', () => {
    const onRetry = vi.fn();
    render(<RunsView {...props({ away: true, onRetry })} />);
    expect(screen.getByRole('status').textContent).toMatch(/loaded earlier/);
    expect(screen.getAllByRole('button', { name: /Done\./ }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('shows a loading skeleton, and a failure in its own words with Try again', () => {
    const { container, rerender } = render(<RunsView {...props({ phase: 'loading', rows: [] })} />);
    expect(container.querySelector('.rl')?.getAttribute('data-phase')).toBe('loading');
    rerender(<RunsView {...props({ phase: 'error', rows: [], error: new Error('boom') })} />);
    expect(screen.getByRole('button', { name: /Try again/ })).toBeTruthy();
  });
});

describe('the run record header', () => {
  const view = (row = ledgerRow(), over = {}) =>
    render(<RunRecordView row={row} presenting={false} notebookTitle="Secret project" now={NOW} {...over} />);

  it('says step detail expired after 7 days, and offers no trace', () => {
    const old = ledgerRow({ ended_at: '2026-10-20T00:00:00.000Z', queued_at: '2026-10-20T00:00:00.000Z' });
    expect(stepDetailExpired(old, NOW)).toBe(true);
    const onOpenTrace = vi.fn();
    view(old, { onOpenTrace });
    expect(screen.getByText(/Step detail expired/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open the trace' })).toBeNull();
  });

  it('offers the trace while the steps are kept', () => {
    const onOpenTrace = vi.fn();
    view(ledgerRow(), { onOpenTrace });
    fireEvent.click(screen.getByRole('button', { name: /Open the trace/ }));
    expect(onOpenTrace).toHaveBeenCalledWith('9c2a01d4b5e64f0c8e9d3b1a7f6e5d40');
  });

  it('an automation firing says why it ran, what it did and how many answers it started', () => {
    const onShowAnswers = vi.fn();
    view(
      ledgerRow({
        kind: 'automation',
        trace_id: '0'.repeat(32),
        models: [],
        automation: { automation_id: 'aut_1', trigger: 'late', outcome: 'busy' },
        children: 0,
        cost_usd: null,
        input_tokens: null,
      }),
      { onShowAnswers },
    );
    expect(screen.getByText(/Late: the computer was off or asleep/)).toBeTruthy();
    expect(screen.getByText('Skipped: the last run was still going')).toBeTruthy();
    expect(screen.getByText('0')).toBeTruthy();
  });

  it('a Compute row lists the node action with its reason, and no trace', () => {
    view(
      ledgerRow({
        kind: 'compute',
        trace_id: '0'.repeat(32),
        models: [],
        notebook_id: null,
        cost_usd: null,
        cost_basis: 'none',
        compute: [
          {
            at: '2026-11-04T01:00:00.000Z',
            action: 'stop',
            by: 'person',
            node_id: 'n1',
            node_name: 'My A6000',
            rate_usd_hour: null,
            expected_hours: null,
            estimated_usd: null,
            settled_usd: null,
            reason: 'Done for the day',
            note: '',
          },
        ],
      }),
    );
    expect(screen.getByText('You asked to stop My A6000')).toBeTruthy();
    expect(screen.getByText('Done for the day')).toBeTruthy();
    expect(screen.queryByText(/Step detail expired/)).toBeNull();
  });

  it('names no notebook in presentation mode', () => {
    const { container } = render(
      <RunRecordView row={ledgerRow()} presenting notebookTitle="Secret project" now={NOW} />,
    );
    expect(container.textContent).not.toMatch(/Secret project/);
  });

  it('a stopped run says who stopped it, and a vanished one says Ancile stopped', () => {
    const { container } = view(ledgerRow({ status: 'cancelled', stopped_by: 'stop_all' }));
    expect(container.textContent).toMatch(/Stopped by Stop everything/);
    view(ledgerRow({ run_id: 'run_v', status: 'failed', error_code: 'run.vanished' }));
    expect(screen.getByText('Ancile stopped before this run finished.')).toBeTruthy();
  });
});
