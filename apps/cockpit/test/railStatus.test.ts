/**
 * ------------------------------------------------------------------
 *  Title    |  The sidebar as a status board: the rules
 *  Ref      |  design note: calm chrome · apps/cockpit/src/shell/railStatus.ts
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  Which of Needs you, Failed, Working, Ready to review and
 *           |  Done a thread is in, from the agents board's ledger and
 *           |  the thread's own flags; how each group is ordered; and
 *           |  what a row's one quiet line and its trailing stat say.
 *  How      |  Pure functions, so no browser. Each rule has a case that
 *           |  fails if the rule is dropped (the order, the tie-break,
 *           |  the board's merge state becoming Ready to review).
 * ------------------------------------------------------------------
 */

import type { FleetBoard, FleetCard } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import type { ThreadSummary } from '../src/lib/types';
import {
  diffStat,
  factsByThread,
  groupByState,
  isEngineThread,
  RAIL_STATES,
  type RunFacts,
  railStateOf,
  rowFacts,
  since,
} from '../src/shell/railStatus';

const card = (o: Partial<FleetCard>): FleetCard => ({
  run_id: 'run_1',
  kind: 'engine',
  engine: 'claude_code',
  models: [],
  column: 'working',
  state: 'working',
  title: 'A run',
  notebook_id: null,
  notebook_name: null,
  notebook_gone: false,
  thread_id: 'thr_1',
  private: false,
  extension_id: null,
  at: '2026-11-25T01:00:00.000Z',
  active_ms: null,
  burst: null,
  need: null,
  ...o,
});

const board = (...cards: FleetCard[]): FleetBoard => ({
  columns: [
    { id: 'needs_you', total: 0, items: [], more: false },
    { id: 'working', total: 0, items: cards.map((c) => ({ type: 'run' as const, card: c })), more: false },
    { id: 'done', total: 0, items: [], more: false },
    { id: 'idle', total: 0, items: [], more: false },
  ],
  facets: { notebooks: [], engines: [], models: [], kinds: [] },
  generated_at: '2026-11-25T02:00:00.000Z',
  done_days: 3,
  capped: false,
});

const thread = (o: Partial<ThreadSummary> = {}): ThreadSummary => ({
  id: 'thr_1',
  title: 'Thread',
  notebookId: null,
  updatedAt: '2026-11-25T00:00:00.000Z',
  branches: 1,
  ...o,
});

const facts = (o: Partial<RunFacts> = {}): RunFacts => ({
  state: 'working',
  at: '2026-11-25T01:00:00.000Z',
  engine: 'claude_code',
  branch: null,
  runId: 'run_1',
  ...o,
});

describe('the five states, in the order the sidebar draws them', () => {
  it('are Needs you, Failed, Working, Ready to review, Done', () => {
    expect([...RAIL_STATES]).toEqual(['needs_you', 'failed', 'working', 'review', 'done']);
  });
});

describe('which state a thread is in', () => {
  it('puts what waits on a person under Needs you, whatever else the thread is doing', () => {
    for (const state of ['approval', 'floor', 'question', 'interrupted', 'stalled'] as const)
      expect(railStateOf(thread({ live: true }), facts({ state }), undefined).state).toBe('needs_you');
    expect(railStateOf(thread({ waiting: true }), undefined).state).toBe('needs_you');
  });

  it('calls a finished worktree run that waits for a merge decision Ready to review, not Needs you', () => {
    expect(railStateOf(thread(), facts({ state: 'merge' })).state).toBe('review');
  });

  it('puts a run that failed, or that Ancile lost, under Failed; one the person stopped is Done', () => {
    expect(railStateOf(thread(), facts({ state: 'failed' })).state).toBe('failed');
    expect(railStateOf(thread(), facts({ state: 'stopped_by_ancile' })).state).toBe('failed');
    expect(railStateOf(thread(), facts({ state: 'stopped' })).state).toBe('done');
  });

  it('counts a run in the queue, or waiting for a machine, as Working', () => {
    for (const state of ['working', 'queued', 'waiting_node'] as const)
      expect(railStateOf(thread(), facts({ state })).state).toBe('working');
  });

  it('files an open engine session with no turn running under Done: it waits for a message, not a decision', () => {
    expect(railStateOf(thread(), facts({ state: 'open_session' })).state).toBe('done');
  });

  it('falls back to the thread flags when the board has no card: live is Working, an unopened answer is Ready to review', () => {
    expect(railStateOf(thread({ live: true }), undefined).state).toBe('working');
    expect(railStateOf(thread({ unread: true }), undefined).state).toBe('review');
    expect(railStateOf(thread({ unread: true }), undefined, 'thr_1').state).toBe('done');
    expect(railStateOf(thread(), undefined).state).toBe('done');
  });

  it('dates the state from the board when it has the card, else from the thread', () => {
    expect(railStateOf(thread(), facts({ at: '2026-11-25T01:30:00.000Z' })).at).toBe(
      '2026-11-25T01:30:00.000Z',
    );
    expect(railStateOf(thread({ live: true }), undefined).at).toBe('2026-11-25T00:00:00.000Z');
  });
});

describe('the board, read per thread', () => {
  it('keeps what waits on you over a newer card, and otherwise the newest', () => {
    const map = factsByThread(
      board(
        card({ run_id: 'old', state: 'approval', column: 'needs_you', at: '2026-11-24T10:00:00.000Z' }),
        card({ run_id: 'new', state: 'working', at: '2026-11-25T10:00:00.000Z' }),
      ),
    );
    expect(map.get('thr_1')?.state).toBe('approval');
    const newest = factsByThread(
      board(
        card({ run_id: 'old', state: 'failed', at: '2026-11-24T10:00:00.000Z' }),
        card({ run_id: 'new', state: 'working', at: '2026-11-25T10:00:00.000Z' }),
      ),
    );
    expect(newest.get('thr_1')?.state).toBe('working');
    expect(newest.get('thr_1')?.runId).toBe('new');
  });

  it('reads the branch a finished worktree run waits on, and no run id for an open session', () => {
    const map = factsByThread(
      board(
        card({
          state: 'merge',
          need: { kind: 'merge', worktree_id: 'wt_1', branch: 'ancile/run-fix', interrupted: false },
        }),
        card({ thread_id: 'thr_2', run_id: 'session:thr_2', state: 'open_session' }),
      ),
    );
    expect(map.get('thr_1')?.branch).toBe('ancile/run-fix');
    expect(map.get('thr_2')?.runId).toBeNull();
  });

  it('opens a burst, and skips a run with no thread (a flow try, an automation firing)', () => {
    const b = board();
    b.columns[1]?.items.push({
      type: 'burst',
      key: 'b',
      state: 'working',
      label: '2 agents working',
      count: 2,
      at: '2026-11-25T01:00:00.000Z',
      private: false,
      cards: [card({ thread_id: 'thr_9' }), card({ thread_id: null, run_id: 'x' })],
    });
    const map = factsByThread(b);
    expect([...map.keys()]).toEqual(['thr_9']);
  });

  it('is empty when there is no board', () => {
    expect(factsByThread(undefined).size).toBe(0);
  });
});

describe('the groups', () => {
  it('sort each group by when its thread entered the state, newest first', () => {
    const a = thread({ id: 'a', updatedAt: '2026-11-25T00:00:00.000Z' });
    const b = thread({ id: 'b', updatedAt: '2026-11-25T00:00:00.000Z' });
    const c = thread({ id: 'c', updatedAt: '2026-11-25T00:00:00.000Z' });
    const map = new Map<string, RunFacts>([
      ['a', facts({ state: 'failed', at: '2026-11-25T03:00:00.000Z' })],
      ['b', facts({ state: 'failed', at: '2026-11-25T05:00:00.000Z' })],
      ['c', facts({ state: 'failed', at: '2026-11-25T04:00:00.000Z' })],
    ]);
    const { groups } = groupByState([a, b, c], map);
    expect(groups.failed.map((t) => t.id)).toEqual(['b', 'c', 'a']);
  });

  it('put every thread in exactly one group', () => {
    const ts = [
      thread({ id: 'n', waiting: true }),
      thread({ id: 'w', live: true }),
      thread({ id: 'r', unread: true }),
      thread({ id: 'd' }),
    ];
    const { groups } = groupByState(ts, new Map());
    expect(groups.needs_you.map((t) => t.id)).toEqual(['n']);
    expect(groups.working.map((t) => t.id)).toEqual(['w']);
    expect(groups.review.map((t) => t.id)).toEqual(['r']);
    expect(groups.done.map((t) => t.id)).toEqual(['d']);
    expect(Object.values(groups).flat().length).toBe(ts.length);
  });
});

describe('which threads are engine threads', () => {
  it('are Claude Code, lab and ACP threads, by their settings or by the run that is on the board', () => {
    expect(isEngineThread({ engine: 'claude_code' })).toBe(true);
    expect(isEngineThread({}, { engine: 'lab' })).toBe(true);
    expect(isEngineThread({}, { engine: 'acp:codex' })).toBe(true);
    expect(isEngineThread({}, { engine: 'gateway' })).toBe(false);
    expect(isEngineThread({}, { engine: 'local' })).toBe(false);
    expect(isEngineThread({})).toBe(false);
  });
});

describe('the words on a row', () => {
  const NOW = Date.parse('2026-11-25T12:00:00.000Z');
  const prefs = { project: true, branch: true, changes: true, notebook: true, time: true };

  it('says how long since in the least room', () => {
    expect(since('2026-11-25T11:59:40.000Z', NOW)).toBe('now');
    expect(since('2026-11-25T11:55:00.000Z', NOW)).toBe('5m');
    expect(since('2026-11-25T09:00:00.000Z', NOW)).toBe('3h');
    expect(since('2026-11-22T12:00:00.000Z', NOW)).toBe('3d');
  });

  it('writes a diff stat only when both counts are known and something changed', () => {
    expect(diffStat({ additions: 12, deletions: 3 })).toBe('+12 −3');
    expect(diffStat({ additions: 0, deletions: 0 })).toBe('');
    expect(diffStat({ additions: null, deletions: 4 })).toBe('');
    expect(diffStat(null)).toBe('');
  });

  it('gives an engine row its project and branch on one line, in that order', () => {
    const say = rowFacts({
      thread: thread({ engine: 'claude_code', project: 'nvx_ancile' }),
      engine: true,
      facts: facts({ branch: 'ancile/run-fix' }),
      prefs,
      notebook: 'Thesis',
      time: '5m',
      second: true,
    });
    expect(say.note).toBe('nvx_ancile · ancile/run-fix');
    expect(say.stat).toBe('5m');
    expect(say.runId).toBe('run_1');
  });

  it('leaves out each item its switch is off for, and has no second line when none is left', () => {
    const base = {
      thread: thread({ engine: 'claude_code', project: 'nvx_ancile' }),
      engine: true,
      facts: facts({ branch: 'b' }),
      notebook: null,
      time: '5m',
      second: true,
    };
    expect(rowFacts({ ...base, prefs: { ...prefs, project: false } }).note).toBe('b');
    expect(rowFacts({ ...base, prefs: { ...prefs, project: false, branch: false } }).note).toBe('');
    expect(rowFacts({ ...base, prefs: { ...prefs, time: false } }).stat).toBe('');
    expect(rowFacts({ ...base, prefs: { ...prefs, changes: false } }).runId).toBeNull();
  });

  it('names the notebook of a chat thread only where it is listed away from it', () => {
    const base = { thread: thread(), engine: false, facts: undefined, prefs, time: '', second: true };
    expect(rowFacts({ ...base, notebook: 'Thesis' }).note).toBe('Thesis');
    expect(rowFacts({ ...base, notebook: null }).note).toBe('');
    expect(rowFacts({ ...base, notebook: 'Thesis', prefs: { ...prefs, notebook: false } }).note).toBe('');
  });

  it('gives a row in a windowed list no second line, so every row in it keeps one height', () => {
    const say = rowFacts({
      thread: thread({ engine: 'claude_code', project: 'nvx_ancile' }),
      engine: true,
      facts: facts(),
      prefs,
      notebook: null,
      time: '5m',
      second: false,
    });
    expect(say.note).toBe('');
    expect(say.stat).toBe('5m');
  });
});
