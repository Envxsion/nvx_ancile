/**
 * ------------------------------------------------------------------
 *  Title    |  The agents board (AB1)
 *  Ref      |  apps/cockpit/src/fleet/ · packages/contracts/src/fleet.ts
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  Four columns; only Needs you is tinted, and it has its
 *           |  own shape; an approval is answered in place, just this
 *           |  once, through the thread's own route, and a critical or
 *           |  floor request is opened in the dialog; a question and a
 *           |  merge decision are hosted where they are; a run that
 *           |  crashed is Interrupted, never Done; Done is dismissed
 *           |  with Undo; a burst opens to each run; hundreds of runs
 *           |  draw only what is on screen; nothing polls.
 *  How      |  The pure view with fixtures, and the tile against a
 *           |  stand-in Core (the api module is replaced).
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  COLUMN_OF_STATE,
  FLEET_STATES,
  type FleetBoard,
  type FleetCard,
  type FleetColumn,
  type FleetItem,
} from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});
vi.mock('../src/surfaces/SurfaceBlock', () => ({
  SurfaceBlock: ({ body }: { body: string }) => <div data-testid="surface">{body}</div>,
}));
vi.mock('../src/worktrees/WorktreeCard', () => ({
  WorktreeRunCard: ({ runId }: { runId: string }) => <div data-testid="worktree">{runId}</div>,
}));
const navigate = vi.fn();
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => navigate,
}));

import { fleetKeys } from '../src/fleet/api';
import { AgentsBoard, BoardView, type BoardViewProps, windowOf } from '../src/fleet/Board';
import { ROW_H } from '../src/fleet/Card';
import { SHAPE_OF } from '../src/fleet/words';
import { api } from '../src/lib/api';
import { BINDINGS } from '../src/lib/events';
import { queryClient } from '../src/lib/query';
import { useNotify } from '../src/state/notify';
import { useUi } from '../src/state/ui';

const get = api.get as unknown as ReturnType<typeof vi.fn>;
const post = api.post as unknown as ReturnType<typeof vi.fn>;
const NOW = Date.parse('2026-11-23T10:00:00.000Z');
const at = (min: number) => new Date(NOW - min * 60_000).toISOString();

let n = 0;
const card = (over: Partial<FleetCard> = {}): FleetCard => {
  n++;
  return {
    run_id: `run_${n}`,
    kind: 'agent',
    engine: 'gateway',
    models: ['anthropic/claude-sonnet-4.5'],
    column: 'working',
    state: 'working',
    title: `Thread ${n}`,
    notebook_id: 'nb_a',
    notebook_name: 'Payments',
    notebook_gone: false,
    thread_id: `thr_${n}`,
    private: false,
    extension_id: null,
    at: at(3),
    active_ms: 1000,
    burst: null,
    need: null,
    ...over,
  };
};
const approvalCard = (over: Partial<FleetCard> = {}) =>
  card({
    column: 'needs_you',
    state: 'approval',
    title: 'Tidy invoices',
    need: {
      kind: 'approval',
      approval_id: 'apr_1',
      tier: 'gated',
      tool: 'fs_write',
      action: 'fs.write',
      resource: 'fs:/work/invoices/a.csv',
      why: null,
      expires_at: null,
      more: 0,
    },
    ...over,
  });
const run = (c: FleetCard): FleetItem => ({ type: 'run', card: c });
const column = (id: FleetColumn['id'], items: FleetItem[], total?: number): FleetColumn => ({
  id,
  total: total ?? items.length,
  items,
  more: false,
});
const board = (
  cols: Partial<Record<FleetColumn['id'], FleetItem[]>> = {},
  over: Partial<FleetBoard> = {},
): FleetBoard => ({
  columns: (['needs_you', 'working', 'done', 'idle'] as const).map((id) => column(id, cols[id] ?? [])),
  facets: {
    notebooks: [
      { id: 'nb_a', name: 'Payments', count: 2 },
      { id: 'nb_b', name: 'Launch', count: 1 },
    ],
    engines: [
      { id: 'gateway', name: 'gateway', count: 2 },
      { id: 'claude_code', name: 'claude_code', count: 1 },
    ],
    models: [],
    kinds: [],
  },
  generated_at: at(0),
  done_days: 3,
  capped: false,
  ...over,
});

const props = (over: Partial<BoardViewProps> = {}): BoardViewProps => ({
  phase: 'ready',
  board: board(),
  filters: {},
  onFilters: vi.fn(),
  presenting: false,
  now: NOW,
  canMore: true,
  onMore: vi.fn(),
  onOpen: vi.fn(),
  onDismiss: vi.fn(),
  onRetry: vi.fn(),
  ...over,
});

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  navigate.mockReset();
  queryClient.clear();
  useNotify.setState({ toasts: [], history: [] });
});
afterEach(() => cleanup());

describe('the four columns', () => {
  it('draws Needs you, Working, Ended and Idle with their counts and what an empty one says', () => {
    render(<BoardView {...props()} />);
    for (const name of ['Needs you', 'Working', 'Ended', 'Idle'])
      expect(screen.getByRole('heading', { name: new RegExp(`^${name}`) })).toBeTruthy();
    // The fourth column is Ended: Done is what one run reads on its own card, not what the column is called.
    expect(screen.queryByRole('heading', { name: /^Done/ })).toBeNull();
    expect(screen.getByText('Nothing is waiting for you.')).toBeTruthy();
    expect(screen.getByText('No agent is working.')).toBeTruthy();
    expect(screen.getByText('Nothing has ended since you last cleared this.')).toBeTruthy();
  });

  it('gives Needs you a shape of its own, and no other state that shape', () => {
    const { container } = render(
      <BoardView
        {...props({
          board: board({
            needs_you: [run(approvalCard())],
            working: [run(card())],
            done: [
              run(card({ column: 'done', state: 'done' })),
              run(card({ column: 'done', state: 'failed' })),
            ],
            idle: [run(card({ column: 'idle', state: 'queued' }))],
          }),
        })}
      />,
    );
    const shapes = (col: string) =>
      [...container.querySelectorAll(`[data-col="${col}"] .fl-mark`)].map((m) =>
        m.getAttribute('data-shape'),
      );
    expect(shapes('needs_you')).toEqual(['diamond']);
    for (const col of ['working', 'done', 'idle']) expect(shapes(col)).not.toContain('diamond');
    expect(new Set(shapes('done')).size).toBe(2);
  });

  it('opens a run on a click, and says when it cannot (no thread, or its notebook is deleted)', () => {
    const onOpen = vi.fn();
    const live = card({ title: 'Fix retries' });
    const gone = card({ title: 'Old work', notebook_gone: true, notebook_name: null });
    const loose = card({ title: 'A flow try', thread_id: null, kind: 'flow_try' });
    render(
      <BoardView {...props({ onOpen, board: board({ working: [run(live), run(gone), run(loose)] }) })} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Fix retries/ }));
    expect(onOpen).toHaveBeenCalledWith(live);
    const goneBtn = screen.getByRole('button', { name: /Old work/ }) as HTMLButtonElement;
    expect(goneBtn.disabled).toBe(true);
    expect(goneBtn.getAttribute('title')).toBe('Its notebook is deleted');
    expect(goneBtn.textContent).toContain('Notebook deleted');
    expect((screen.getByRole('button', { name: /A flow try/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows a run that failed as Failed, not Done, and a private one with its lock', () => {
    const failed = card({ column: 'done', state: 'failed', title: 'Failed run' });
    const secret = card({ title: 'Journal run', private: true, notebook_name: 'Journal' });
    render(<BoardView {...props({ board: board({ done: [run(failed)], working: [run(secret)] }) })} />);
    const row = screen.getByRole('button', { name: /^Failed\. Failed run/ });
    expect(row.getAttribute('aria-label')).not.toMatch(/^Done\./);
    const priv = screen.getByRole('button', { name: /Journal run/ });
    expect(priv.getAttribute('aria-label')).toContain('Private notebook');
  });

  it('says a run Ancile stopped is Stopped by Ancile, with what happened and that it is not resumed', () => {
    const lost = card({ column: 'done', state: 'stopped_by_ancile', title: 'Generate the report' });
    const { container } = render(<BoardView {...props({ board: board({ done: [run(lost)] }) })} />);
    const row = screen.getByRole('button', { name: /^Stopped by Ancile\. Generate the report/ });
    const said = 'Ancile stopped before this run finished. Open the thread to start it again.';
    expect(row.getAttribute('aria-label')).toContain(said);
    expect(row.textContent).toContain(said);
    // Never the word for a run you can carry on, and never Done.
    expect(row.getAttribute('aria-label')).not.toMatch(/Interrupted|^Done\./);
    expect(container.querySelector('[data-col="done"] .fl-mark')?.getAttribute('data-shape')).toBe('slash');
  });

  it('draws an open engine session in Idle: its title, "Waiting for your message", the engine and since when; a click opens the thread; nothing to dismiss', () => {
    const onOpen = vi.fn();
    const session = card({
      run_id: 'session:thr_9',
      column: 'idle',
      state: 'open_session',
      kind: 'claude_code',
      engine: 'claude_code',
      models: [],
      title: 'Fix the login bug',
      thread_id: 'thr_9',
      at: at(7),
      active_ms: null,
    });
    const { container } = render(
      <BoardView {...props({ onOpen, board: board({ idle: [run(session)] }) })} />,
    );
    const row = screen.getByRole('button', { name: /^Waiting for your message\. Fix the login bug\./ });
    expect(row.textContent).toContain('Waiting for your message');
    expect(row.textContent).toContain('Claude Code');
    expect(row.textContent).toContain('7 min ago');
    expect(container.querySelector('[data-col="idle"] .fl-mark')?.getAttribute('data-shape')).toBe('half');
    expect(screen.queryByRole('button', { name: /^Dismiss/ })).toBeNull();
    fireEvent.click(row);
    expect(onOpen).toHaveBeenCalledWith(session);
  });

  it('draws a session in a private notebook with its lock, and one in a deleted notebook as not openable', () => {
    const base = { column: 'idle' as const, state: 'open_session' as const, models: [], active_ms: null };
    const secret = card({
      ...base,
      run_id: 'session:thr_p',
      title: 'Morning pages',
      private: true,
      notebook_name: 'Journal',
    });
    const gone = card({
      ...base,
      run_id: 'session:thr_g',
      title: 'Old work',
      notebook_gone: true,
      notebook_name: null,
    });
    render(<BoardView {...props({ board: board({ idle: [run(secret), run(gone)] }) })} />);
    expect(screen.getByRole('button', { name: /Private notebook/ }).textContent).not.toContain('Fix');
    const goneBtn = screen.getByRole('button', { name: /Old work/ }) as HTMLButtonElement;
    expect(goneBtn.disabled).toBe(true);
    expect(goneBtn.textContent).toContain('Notebook deleted');
  });

  it('asks the board again when a session goes idle or closes, from the bus and not a timer', () => {
    const stale = BINDINGS['fleet.session.changed'].stale?.({ thread: 'thr_1', open: true } as never);
    expect(stale).toContainEqual(fleetKeys.all);
  });

  it('keeps Interrupted for the run waiting on Retry or Stop, in Needs you', () => {
    const waiting = card({
      column: 'needs_you',
      state: 'interrupted',
      title: 'Migrate the schema',
      need: { kind: 'interrupted', effects_total: 2 },
    });
    const { container } = render(<BoardView {...props({ board: board({ needs_you: [run(waiting)] }) })} />);
    expect(container.querySelector('[data-col="needs_you"] .fl-need__state')?.textContent).toBe(
      'Interrupted',
    );
    expect(screen.queryByText(/Stopped by Ancile/)).toBeNull();
  });

  it('names no notebook in presentation mode', () => {
    render(
      <BoardView
        {...props({
          presenting: true,
          board: board({ working: [run(card({ notebook_name: 'Family finances' }))] }),
        })}
      />,
    );
    expect(document.body.textContent).not.toContain('Family finances');
  });

  it('turns the columns into tabs when narrow, and the tab says which column it opens', () => {
    render(<BoardView {...props({ board: board({ working: [run(card())] }) })} />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent?.replace(/\d+$/, '').trim())).toEqual([
      'Needs you',
      'Working',
      'Ended',
      'Idle',
    ]);
    // With nothing waiting, Working is the one shown first.
    expect(tabs.find((t) => t.getAttribute('aria-selected') === 'true')?.textContent).toContain('Working');
    fireEvent.click(tabs[2] as HTMLElement);
    expect(tabs[2]?.getAttribute('aria-selected')).toBe('true');
  });
});

describe('colour is for Needs you, and a shape is never shared', () => {
  const css = readFileSync(join(import.meta.dirname, '../src/styles/fleet.css'), 'utf8');
  /** The shapes the stylesheet draws in amber (--warn). */
  const amber = new Set<string>();
  for (const [, selectors = '', body = ''] of css.matchAll(/([^{}]+)\{([^}]*)\}/g))
    if (/(^|;|\s)color:\s*var\(--warn\)/.test(body))
      for (const m of selectors.matchAll(/\.fl-mark\[data-shape='(\w+)'\]/g)) amber.add(m[1] as string);

  it('draws a shape in amber for a state in Needs you, and for no other state', () => {
    expect(amber.size).toBeGreaterThan(0);
    for (const s of FLEET_STATES)
      expect([s, amber.has(SHAPE_OF[s])]).toEqual([s, COLUMN_OF_STATE[s] === 'needs_you']);
  });

  it('gives Stopped by Ancile a shape and a colour that no other state has, neither amber nor the failure red', () => {
    const shape = SHAPE_OF.stopped_by_ancile;
    expect(FLEET_STATES.filter((s) => SHAPE_OF[s] === shape)).toEqual(['stopped_by_ancile']);
    expect(amber.has(shape)).toBe(false);
    const rule = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].find(([, sel]) =>
      new RegExp(`\\.fl-mark\\[data-shape='${shape}'\\]`).test(sel ?? ''),
    );
    expect(rule?.[2]).toMatch(/color:\s*var\(--(fg-2|fg-3|mute)\)/);
    expect(rule?.[2]).not.toMatch(/--warn|--fail|--signal/);
  });
});

describe('Needs you: answered where it is', () => {
  it('approves an approval just this once through the thread’s own route, and asks the board again', async () => {
    post.mockResolvedValue({ status: 'approved' });
    render(
      <QueryClientProvider client={queryClient}>
        <BoardView {...props({ board: board({ needs_you: [run(approvalCard())] }) })} />
      </QueryClientProvider>,
    );
    expect(screen.getByText('fs_write: fs:/work/invoices/a.csv')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Approve once' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/approvals/apr_1', { decision: 'approve', scope: 'once' }),
    );
    // Never a remembered answer from the board: no scope but once, no pattern, no "similar".
    expect(JSON.stringify(post.mock.calls)).not.toMatch(/similar|pattern|always/);
  });

  it('declines the same way', async () => {
    post.mockResolvedValue({ status: 'denied' });
    render(
      <QueryClientProvider client={queryClient}>
        <BoardView {...props({ board: board({ needs_you: [run(approvalCard())] }) })} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/approvals/apr_1', { decision: 'deny', scope: 'once' }),
    );
  });

  it('opens a critical request, and one a rule paused, in the approval dialog instead of answering it', () => {
    const critical = approvalCard({
      need: {
        ...(approvalCard().need as object),
        approval_id: 'apr_crit',
        tier: 'critical',
        tool: 'shell',
        resource: 'rm -rf build',
      } as FleetCard['need'],
    });
    const floor = approvalCard({
      state: 'floor',
      need: {
        ...(approvalCard().need as object),
        approval_id: 'apr_floor',
        why: { rule: 'floor.protected_path', text: 'This folder is protected.' },
      } as FleetCard['need'],
    });
    render(
      <QueryClientProvider client={queryClient}>
        <BoardView {...props({ board: board({ needs_you: [run(critical), run(floor)] }) })} />
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Approve once' })).toBeNull();
    const [first, second] = screen.getAllByRole('button', { name: 'Open to answer' });
    fireEvent.click(first as HTMLElement);
    expect(useUi.getState().approvalFocus).toBe('apr_crit');
    fireEvent.click(second as HTMLElement);
    expect(useUi.getState().approvalFocus).toBe('apr_floor');
    expect(screen.getByText('This folder is protected.')).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });

  it('says what went wrong when an answer is refused, and leaves the card where it is', async () => {
    post.mockRejectedValue(new Error('offline'));
    render(
      <QueryClientProvider client={queryClient}>
        <BoardView {...props({ board: board({ needs_you: [run(approvalCard())] }) })} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Approve once' }));
    await waitFor(() => expect(useNotify.getState().toasts[0]?.title).toBe('That answer did not go through'));
    expect(screen.getByRole('button', { name: 'Approve once' })).toBeTruthy();
  });

  it('hosts a waiting question by its surface id, only when asked', async () => {
    const q = card({
      column: 'needs_you',
      state: 'question',
      need: { kind: 'question', surface_id: 'sf_abc', ask: 'Which motion for the drawer?', deadline: null },
    });
    render(<BoardView {...props({ board: board({ needs_you: [run(q)] }) })} />);
    expect(screen.getByText('Which motion for the drawer?')).toBeTruthy();
    expect(screen.queryByTestId('surface')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Answer here' }));
    expect((await screen.findByTestId('surface')).textContent).toBe('sf_abc');
  });

  it('hosts the finished-run card for a worktree run that waits for a decision', async () => {
    const m = card({
      column: 'needs_you',
      state: 'merge',
      need: { kind: 'merge', worktree_id: 'wt_1', branch: 'ancile/abc-fix', interrupted: false },
    });
    render(<BoardView {...props({ board: board({ needs_you: [run(m)] }) })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review and decide' }));
    expect((await screen.findByTestId('worktree')).textContent).toBe(m.run_id);
  });

  it('offers to open the thread for an interrupted or stalled run', () => {
    const onOpen = vi.fn();
    const i = card({
      column: 'needs_you',
      state: 'interrupted',
      need: { kind: 'interrupted', effects_total: 2 },
    });
    render(<BoardView {...props({ onOpen, board: board({ needs_you: [run(i)] }) })} />);
    expect(screen.getByText(/stopped after doing 2 things/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open the thread' }));
    expect(onOpen).toHaveBeenCalledWith(i);
  });
});

describe('Done is yours alone', () => {
  it('dismisses one run, or all of Done, and says it is only for you', () => {
    const onDismiss = vi.fn();
    const a = card({ column: 'done', state: 'done', title: 'First' });
    const b = card({ column: 'done', state: 'done', title: 'Second' });
    render(<BoardView {...props({ onDismiss, board: board({ done: [run(a), run(b)] }) })} />);
    const x = screen.getByRole('button', { name: 'Dismiss First' });
    expect(x.getAttribute('title')).toContain('Only you stop seeing it');
    fireEvent.click(x);
    expect(onDismiss).toHaveBeenLastCalledWith([a]);
    fireEvent.click(screen.getByRole('button', { name: 'Clear ended' }));
    expect(onDismiss).toHaveBeenLastCalledWith([a, b]);
    // Working and Idle cards have nothing to dismiss.
    expect(screen.getAllByRole('button', { name: /^Dismiss/ })).toHaveLength(2);
  });
});

describe('bursts and scale', () => {
  it('folds the runs of one request into one row that opens to each', async () => {
    const members = [1, 2, 3].map((i) => card({ title: `Member ${i}`, burst: 'trace_x' }));
    const burst: FleetItem = {
      type: 'burst',
      key: 'trace_x',
      state: 'working',
      label: '3 agents working',
      count: 3,
      at: at(1),
      private: false,
      cards: members,
    };
    const onOpen = vi.fn();
    render(<BoardView {...props({ onOpen, board: board({ working: [burst] }) })} />);
    expect(screen.getByText('3 agents working')).toBeTruthy();
    expect(screen.queryByText('Member 1')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /3 agents working/ }));
    for (const m of members) expect(await screen.findByText(m.title as string)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Member 2/ }));
    expect(onOpen).toHaveBeenCalledWith(members[1]);
  });

  it('works out the slice of rows to draw for a scroll position', () => {
    expect(windowOf(500, 0, 420)).toEqual({ from: 0, to: Math.ceil(420 / ROW_H) + 6 });
    const w = windowOf(500, 100 * ROW_H, 420);
    expect(w.from).toBe(100 - 6);
    expect(w.to).toBeLessThan(120);
    expect(windowOf(5, 0, 420)).toEqual({ from: 0, to: 5 });
  });

  it('draws only the rows in view for hundreds of runs, and the next ones after a scroll', () => {
    const items = Array.from({ length: 300 }, (_, i) =>
      run(card({ column: 'done', state: 'done', title: `Done ${i}`, at: at(i) })),
    );
    const { container } = render(<BoardView {...props({ board: board({ done: items }, {}) })} />);
    const drawn = () => container.querySelectorAll('[data-col="done"] .fl-row').length;
    expect(drawn()).toBeGreaterThan(0);
    expect(drawn()).toBeLessThan(40);
    expect(screen.queryByText('Done 250')).toBeNull();
    const box = container.querySelector('[data-col="done"] .fl-scroll') as HTMLElement;
    box.scrollTop = 250 * ROW_H;
    fireEvent.scroll(box);
    expect(screen.getByText('Done 250')).toBeTruthy();
    expect(drawn()).toBeLessThan(40);
  });

  it('moves between rows with the arrow keys, one row in the tab order', () => {
    const items = [1, 2, 3].map((i) => run(card({ column: 'done', state: 'done', title: `Row ${i}` })));
    render(<BoardView {...props({ board: board({ done: items }) })} />);
    const rows = screen.getAllByRole('button', { name: /^Done\. Row/ });
    expect(rows.map((r) => r.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
  });

  it('says more runs matched than were read, and asks for more up to a limit', () => {
    const onMore = vi.fn();
    const b = board({ working: [run(card())] }, { capped: true });
    b.columns[1] = { ...(b.columns[1] as FleetColumn), more: true };
    const { rerender } = render(<BoardView {...props({ onMore, board: b })} />);
    expect(screen.getByText(/more runs than this shows/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(onMore).toHaveBeenCalled();
    rerender(<BoardView {...props({ onMore, board: b, canMore: false })} />);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });
});

describe('states of the tile', () => {
  it('shows a loading board, an error with Try again, and a board kept on screen when Core goes away', () => {
    const onRetry = vi.fn();
    const { rerender } = render(<BoardView {...props({ phase: 'loading', board: undefined })} />);
    expect(screen.getByLabelText('Reading the agents board')).toBeTruthy();
    rerender(<BoardView {...props({ phase: 'error', board: undefined, error: new Error('x'), onRetry })} />);
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }));
    expect(onRetry).toHaveBeenCalled();
    rerender(
      <BoardView
        {...props({ away: true, board: board({ working: [run(card({ title: 'Still here' }))] }) })}
      />,
    );
    expect(screen.getByText('Still here')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/not answering/);
  });

  it('sets a filter at once and the words after a pause, and clears them together', () => {
    vi.useFakeTimers();
    try {
      const onFilters = vi.fn();
      render(<BoardView {...props({ onFilters, filters: {}, board: board({ working: [run(card())] }) })} />);
      fireEvent.change(screen.getByLabelText('Notebook'), { target: { value: 'nb_b' } });
      expect(onFilters).toHaveBeenLastCalledWith({ notebook: 'nb_b' });
      fireEvent.change(screen.getByLabelText('Search runs'), { target: { value: 'payments' } });
      expect(onFilters).toHaveBeenCalledTimes(1);
      act(() => void vi.advanceTimersByTime(300));
      expect(onFilters).toHaveBeenLastCalledWith({ q: 'payments' });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the tile, against Core', () => {
  const wrap = () =>
    render(
      <QueryClientProvider client={queryClient}>
        <AgentsBoard />
      </QueryClientProvider>,
    );

  it('reads the board once, with no timer, and asks again only when told something moved', async () => {
    const interval = vi.spyOn(globalThis, 'setInterval');
    get.mockResolvedValue(board({ working: [run(card({ title: 'Fix retries' }))] }));
    wrap();
    // Wait without testing-library's own polling (it sets an interval of its own).
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(screen.getByText('Fix retries')).toBeTruthy();
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.calls[0]?.[0]).toBe('/fleet/board?limit=60');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });
    expect(get).toHaveBeenCalledTimes(1);
    expect(interval).not.toHaveBeenCalled();
    interval.mockRestore();
  });

  it('opens a run in its thread', async () => {
    const c = card({ title: 'Fix retries', thread_id: 'thr_77' });
    get.mockResolvedValue(board({ working: [run(c)] }));
    wrap();
    fireEvent.click(await screen.findByRole('button', { name: /Fix retries/ }));
    expect(navigate).toHaveBeenCalledWith({ to: '/t/$threadId', params: { threadId: 'thr_77' } });
  });

  it('dismisses Done for you and offers Undo that puts it back', async () => {
    const c = card({ column: 'done', state: 'done', title: 'Finished work' });
    get.mockResolvedValue(board({ done: [run(c)] }));
    post.mockImplementation(async (path: string) =>
      path === '/fleet/dismiss' ? { dismissed: [c.run_id], kept: [] } : {},
    );
    wrap();
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss Finished work' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/fleet/dismiss', { run_ids: [c.run_id] }));
    await waitFor(() => expect(useNotify.getState().toasts[0]?.title).toBe('Dismissed'));
    useNotify.getState().toasts[0]?.undo?.();
    await waitFor(() => expect(post).toHaveBeenCalledWith('/fleet/restore', { run_ids: [c.run_id] }));
  });

  it('asks for the words and filters it was given, and for more when asked', async () => {
    get.mockResolvedValue(board({ working: [run(card())] }));
    wrap();
    await screen.findByLabelText('Engine');
    fireEvent.change(screen.getByLabelText('Engine'), { target: { value: 'claude_code' } });
    await waitFor(() =>
      expect(get).toHaveBeenLastCalledWith('/fleet/board?engine=claude_code&limit=60', expect.anything()),
    );
  });

  it('shows Try again when the first read fails', async () => {
    get.mockRejectedValue(new Error('down'));
    wrap();
    expect(await screen.findByRole('button', { name: /Try again/ })).toBeTruthy();
    expect(within(document.body).queryByText('Needs you')).toBeNull();
  });
});
