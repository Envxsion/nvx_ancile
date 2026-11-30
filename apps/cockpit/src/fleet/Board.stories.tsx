/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the agents board
 *  Ref      |  AB1 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The board as a person meets it: nothing yet, a busy
 *           |  day, hundreds of runs, a burst folded into one row,
 *           |  Needs you with an approval, a question and a worktree
 *           |  run to decide, a run waiting on Retry (Interrupted) and
 *           |  one Ancile stopped (Stopped by Ancile), engine sessions
 *           |  that are open and waiting for your message, a private
 *           |  notebook's run, a board kept on screen while Core is
 *           |  away, loading, and a failed read.
 *  How      |  The pure view, drawn from the answer Core would send.
 * ------------------------------------------------------------------
 */

import type { FleetBoard, FleetCard, FleetColumn, FleetItem } from '@nvx/contracts';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import fleetContract from '../contracts/fleet.contract';
import { BoardView, type BoardViewProps } from './Board';

const noop = () => undefined;
const NOW = Date.parse('2026-11-23T10:00:00.000Z');
const at = (min: number) => new Date(NOW - min * 60_000).toISOString();

let n = 0;
const card = (over: Partial<FleetCard> = {}): FleetCard => {
  n++;
  return {
    run_id: `run_g${n}`,
    kind: 'agent',
    engine: 'gateway',
    models: ['anthropic/claude-sonnet-4.5'],
    column: 'working',
    state: 'working',
    title: `Fix the retry on payments ${n}`,
    notebook_id: 'nb_pay',
    notebook_name: 'Payments',
    notebook_gone: false,
    thread_id: `thr_g${n}`,
    private: false,
    extension_id: null,
    at: at(3 + n),
    active_ms: 90_000,
    burst: null,
    need: null,
    ...over,
  };
};
const run = (c: FleetCard): FleetItem => ({ type: 'run', card: c });
const col = (id: FleetColumn['id'], items: FleetItem[], total?: number, more = false): FleetColumn => ({
  id,
  total: total ?? items.length,
  items,
  more,
});
const board = (
  cols: Partial<Record<FleetColumn['id'], FleetItem[] | FleetColumn>> = {},
  over: Partial<FleetBoard> = {},
): FleetBoard => ({
  columns: (['needs_you', 'working', 'done', 'idle'] as const).map((id) => {
    const v = cols[id];
    return Array.isArray(v) ? col(id, v) : (v ?? col(id, []));
  }),
  facets: {
    notebooks: [
      { id: 'nb_pay', name: 'Payments', count: 6 },
      { id: 'nb_launch', name: 'Launch', count: 3 },
    ],
    engines: [
      { id: 'gateway', name: 'gateway', count: 5 },
      { id: 'claude_code', name: 'claude_code', count: 4 },
    ],
    models: [{ id: 'anthropic/claude-sonnet-4.5', name: 'anthropic/claude-sonnet-4.5', count: 9 }],
    kinds: [
      { id: 'agent', name: 'agent', count: 5 },
      { id: 'claude_code', name: 'claude_code', count: 4 },
    ],
  },
  generated_at: at(0),
  done_days: 3,
  capped: false,
  ...over,
});

const approval = card({
  column: 'needs_you',
  state: 'approval',
  title: 'Tidy the invoices folder',
  at: at(6),
  need: {
    kind: 'approval',
    approval_id: 'apr_g1',
    tier: 'gated',
    tool: 'fs_write',
    action: 'fs.write',
    resource: 'fs:/work/invoices/2026-11.csv',
    why: null,
    expires_at: null,
    more: 1,
  },
});
const question = card({
  column: 'needs_you',
  state: 'question',
  title: 'Design the drawer',
  at: at(4),
  need: {
    kind: 'question',
    surface_id: 'sf_gallery0000001',
    ask: 'Which motion for the drawer?',
    deadline: null,
  },
});
const merge = card({
  column: 'needs_you',
  state: 'merge',
  engine: 'claude_code',
  title: 'Fix the login page',
  at: at(11),
  need: { kind: 'merge', worktree_id: 'wt_g1', branch: 'ancile/gallry-fix-login', interrupted: false },
});
const interrupted = card({
  column: 'needs_you',
  state: 'interrupted',
  title: 'Migrate the schema',
  at: at(20),
  need: { kind: 'interrupted', effects_total: 2 },
});

const done = (i: number, over: Partial<FleetCard> = {}) =>
  card({ column: 'done', state: 'done', at: at(30 + i), title: `Write the release note ${i}`, ...over });

/** An engine session that is open with no turn running: a card for the session, not a run (its id says so). */
const session = (i: number, over: Partial<FleetCard> = {}) =>
  card({
    run_id: `session:thr_gs${i}`,
    kind: 'claude_code',
    engine: 'claude_code',
    models: [],
    column: 'idle',
    state: 'open_session',
    title: 'Fix the login bug',
    thread_id: `thr_gs${i}`,
    at: at(7 * i),
    active_ms: null,
    ...over,
  });

const view = (_c: StoryCtx, p: Partial<BoardViewProps> = {}) => (
  <div style={{ height: '100%', minWidth: 0 }}>
    <BoardView
      phase="ready"
      board={board()}
      filters={{}}
      onFilters={noop}
      presenting={false}
      now={NOW}
      canMore
      onMore={noop}
      onOpen={noop}
      onDismiss={noop}
      onRetry={noop}
      {...p}
    />
  </div>
);

const busy = board({
  needs_you: [run(approval), run(question), run(merge)],
  working: [run(card()), run(card({ engine: 'claude_code', title: 'Refactor the parser' })), run(card())],
  done: [
    run(done(1)),
    run(done(2, { state: 'failed', title: 'Update the changelog' })),
    run(done(3, { state: 'stopped', title: 'Draft the FAQ' })),
    run(done(5, { state: 'stopped_by_ancile', title: 'Generate the report' })),
  ],
  idle: [run(card({ column: 'idle', state: 'queued', title: 'Summarise the call notes' })), run(session(1))],
});

export default defineStories({
  id: 'fleet.board',
  title: 'The agents board: what needs you, what is working, what has ended',
  minTile: [320, 280],
  maturity: 'draft',
  contract: fleetContract,
  meta: { layer: 2, intent: 'monitor', attention: 'low' },
  states: {
    loading: (c) => view(c, { phase: 'loading', board: undefined }),
    // Nothing has run.
    empty: (c) => view(c),
    error: (c) => view(c, { phase: 'error', board: undefined, error: new Error('Core did not answer') }),
    // More runs matched than Core read: the newest are shown, and it says so.
    partial: (c) =>
      view(c, {
        board: board({ working: [run(card())], done: [run(done(1)), run(done(2))] }, { capped: true }),
      }),
    cancelled: na('Stopping a run puts it in Ended as Stopped, which the busy-day state draws.'),
    // Core stopped answering after the board was loaded: it stays, marked.
    offline: (c) => view(c, { away: true, board: busy }),
    private: (c) =>
      view(c, {
        board: board({
          needs_you: [run({ ...question, private: true, title: 'Private thread' })],
          working: [run(card({ private: true, title: 'Journal summary', notebook_name: 'Journal' }))],
        }),
      }),
    noKey: na('The board reads runs; it needs no model or key.'),
    overBudget: na('The board does not show spend. Usage and the plan roster are in the status bar.'),
    modelUnavailable: na('The board reads runs; it needs no model.'),

    // A busy day: every column has something, including a run in a deleted notebook (not openable).
    busyDay: (c) =>
      view(c, {
        board: board({
          needs_you: busy.columns[0]?.items ?? [],
          working: busy.columns[1]?.items ?? [],
          done: [
            ...(busy.columns[2]?.items ?? []),
            run(done(4, { notebook_gone: true, notebook_name: null, title: 'Old project work' })),
          ],
          idle: busy.columns[3]?.items ?? [],
        }),
      }),
    // Hundreds of runs: a column is cut at the limit and says how many there are; only the rows in view are drawn.
    aLotOfData: (c) =>
      view(c, {
        board: board({
          working: col(
            'working',
            Array.from({ length: 60 }, (_, i) => run(card({ title: `Index the notebook ${i + 1}` }))),
            240,
            true,
          ),
          done: col(
            'done',
            Array.from({ length: 60 }, (_, i) => run(done(i + 1))),
            320,
            true,
          ),
        }),
      }),
    // Several runs from one request, folded into one row that opens to each.
    burst: (c) => {
      const members = ['Claude Code', 'Codex', 'The built-in agent'].map((who, i) =>
        card({ title: `${who}: compare the two designs`, burst: 'trace_fan', at: at(2 + i) }),
      );
      return view(c, {
        board: board({
          working: [
            {
              type: 'burst',
              key: 'trace_fan',
              state: 'working',
              label: '3 agents working',
              count: 3,
              at: at(2),
              private: false,
              cards: members,
            },
            run(card()),
          ],
        }),
      });
    },
    // An approval, a question and a worktree run to decide, each answerable where it is.
    needsYou: (c) => view(c, { board: board({ needs_you: [run(approval), run(question), run(merge)] }) }),
    // Engine sessions that are open and waiting for your next message: Claude Code, an ACP engine, one in a private
    // notebook (a lock and no title) and one in a deleted notebook (not openable), beside a run that is queued.
    idleSession: (c) =>
      view(c, {
        board: board({
          idle: [
            run(session(1)),
            run(session(2, { kind: 'engine', engine: 'acp:deepseek', title: 'Port the parser' })),
            run(session(3, { private: true, title: 'Morning pages', notebook_name: 'Journal' })),
            run(session(4, { notebook_gone: true, notebook_name: null, title: 'Old project work' })),
            run(card({ column: 'idle', state: 'queued', title: 'Summarise the call notes' })),
          ],
        }),
      }),
    // A run that stopped and waits for you (Interrupted, in Needs you), and one Ancile lost or the watchdog killed
    // (Stopped by Ancile, in Ended: neutral, never amber, never Interrupted and never Done).
    interrupted: (c) =>
      view(c, {
        board: board({
          needs_you: [run(interrupted)],
          done: [run(done(1, { state: 'stopped_by_ancile', title: 'Generate the report' }))],
        }),
      }),
  },
});
