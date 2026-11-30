/**
 * HO2b contracts: what a person may send to change the task state, what a compaction may return, what the
 * Task tab is told, and the merge choice. Lines stay one short line, paths stay relative, and a request that
 * says more than it should is refused rather than trimmed.
 */
import { describe, expect, it } from 'vitest';
import {
  hasStateBeyondTitle,
  MergeThreadsRequest,
  PatchTaskStateRequest,
  RefreshBlock,
  TaskState,
  TaskStateChanged,
  TaskStateEdit,
  TOPICS,
} from '../src/index';

describe('a person edit', () => {
  const ok = (e: unknown) => TaskStateEdit.safeParse(e).success;

  it('takes each kind of change with its own fields', () => {
    expect(ok({ op: 'goal', text: 'Ship it' })).toBe(true);
    expect(ok({ op: 'next', text: 'Run the tests' })).toBe(true);
    expect(ok({ op: 'plan', steps: ['one', 'two'] })).toBe(true);
    expect(ok({ op: 'decision_edit', seq: 3, what: 'Keep it', why: 'Others read it' })).toBe(true);
    expect(ok({ op: 'decision_remove', seq: 3 })).toBe(true);
    expect(ok({ op: 'item_add', kind: 'todo', text: 'Ring them' })).toBe(true);
    expect(ok({ op: 'item_edit', item_id: 'q_1', text: 'Which port?' })).toBe(true);
    expect(ok({ op: 'item_close', item_id: 'q_1' })).toBe(true);
    expect(ok({ op: 'item_reopen', item_id: 'q_1' })).toBe(true);
    expect(ok({ op: 'file_mark', path: 'src/a.ts', status: 'declined' })).toBe(true);
  });

  it('keeps every line to one short line and every path inside the folder', () => {
    expect(ok({ op: 'goal', text: '' })).toBe(false);
    expect(ok({ op: 'goal', text: 'two\nlines' })).toBe(false);
    expect(ok({ op: 'goal', text: 'x'.repeat(301) })).toBe(false);
    expect(ok({ op: 'plan', steps: Array.from({ length: 13 }, (_, i) => `s${i}`) })).toBe(false);
    expect(ok({ op: 'file_mark', path: '../outside.ts', status: 'applied' })).toBe(false);
    expect(ok({ op: 'file_mark', path: '/etc/passwd', status: 'applied' })).toBe(false);
    expect(ok({ op: 'file_mark', path: 'C:/x.ts', status: 'applied' })).toBe(false);
    // A person marks applied, proposed or declined; "reverted" is what an undo records.
    expect(ok({ op: 'file_mark', path: 'a.ts', status: 'reverted' })).toBe(false);
    expect(ok({ op: 'invented', text: 'x' })).toBe(false);
  });

  it('is sent with the run and revision that were seen, and nothing else', () => {
    const good = { run_id: 'run_1', rev: 4, edits: [{ op: 'next', text: 'x' }] };
    expect(PatchTaskStateRequest.safeParse(good).success).toBe(true);
    expect(PatchTaskStateRequest.safeParse({ ...good, rev: -1 }).success).toBe(false);
    expect(PatchTaskStateRequest.safeParse({ ...good, edits: [] }).success).toBe(false);
    expect(PatchTaskStateRequest.safeParse({ ...good, trust: 'own' }).success).toBe(false);
    expect(PatchTaskStateRequest.safeParse({ rev: 1, edits: good.edits }).success).toBe(false);
  });
});

describe('the typed block a compaction returns', () => {
  it('has the five parts and no more than they allow', () => {
    const block = {
      goal: 'G',
      plan: ['a'],
      decisions: [{ what: 'w', why: 'y' }],
      open_questions: ['q'],
      next: null,
    };
    expect(RefreshBlock.safeParse(block).success).toBe(true);
    expect(RefreshBlock.safeParse({ ...block, goal: null }).success).toBe(true);
    expect(RefreshBlock.safeParse({ ...block, decisions: [{ what: 'w' }] }).success).toBe(false);
    expect(
      RefreshBlock.safeParse({ ...block, open_questions: Array.from({ length: 11 }, () => 'q') }).success,
    ).toBe(false);
  });
});

describe('merge', () => {
  const base = { thread_id: 't', a: 'm1', b: 'm2', strategy: 'manual' as const };
  it('starts the new thread from the branch you came from unless told otherwise', () => {
    expect(MergeThreadsRequest.parse(base).task_state).toBe('current');
    expect(MergeThreadsRequest.parse({ ...base, task_state: 'a' }).task_state).toBe('a');
    expect(MergeThreadsRequest.parse({ ...base, task_state: 'b' }).task_state).toBe('b');
    expect(MergeThreadsRequest.parse({ ...base, task_state: 'none' }).task_state).toBe('none');
    expect(MergeThreadsRequest.safeParse({ ...base, task_state: 'both' }).success).toBe(false);
  });
});

describe('the Task tab only appears for more than the title', () => {
  const blank = {
    v: 1,
    goal: null,
    plan: [],
    decisions: [],
    files: [],
    notes: [],
    memory_proposals: [],
    sources: [],
    approvals: [],
    items: [],
    next: null,
    steps: [],
    handoff: null,
    resume: null,
    summary_ids: [],
    refreshed_seq: null,
    folded: { decisions: 0, closed_items: 0, files: 0, steps: 0 },
    last_seq: 0,
  };
  const empty = (over: Record<string, unknown> = {}) => TaskState.parse({ ...blank, ...over });
  it('counts a goal that is not the title, a plan, decisions, files, items, a next step or folded history', () => {
    expect(hasStateBeyondTitle(empty({ goal: { text: 'T', source: 'title' } }))).toBe(false);
    expect(hasStateBeyondTitle(empty({ goal: { text: 'G', source: 'model' } }))).toBe(true);
    expect(hasStateBeyondTitle(empty({ next: 'n' }))).toBe(true);
    expect(hasStateBeyondTitle(empty({ plan: ['a'] }))).toBe(true);
    expect(
      hasStateBeyondTitle(empty({ folded: { decisions: 1, closed_items: 0, files: 0, steps: 0 } })),
    ).toBe(true);
    // Recorded, but not shown: a grounded chat cites sources and a memory lesson proposes notes.
    expect(
      hasStateBeyondTitle(empty({ sources: [{ id: 's', version: null }], memory_proposals: ['p'] })),
    ).toBe(false);
  });
});

describe('the bus topic', () => {
  it('carries a thread, a run and a revision, and says nothing else', () => {
    expect(TaskStateChanged.safeParse({ thread: 't', run: 'r', rev: 2 }).success).toBe(true);
    const topic = TOPICS['task.state.changed'];
    expect(topic.durability).toBe('durable');
    expect(topic.merge).toBe('latest');
    expect(topic.subscribers).toBe('session');
    expect(topic.content).toEqual([]);
    expect(topic.key?.({ thread: 'thr_9', run: 'r', rev: 1 })).toBe('thr_9');
  });
});
