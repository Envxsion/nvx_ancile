/**
 * ------------------------------------------------------------------
 *  Title    |  Task state fills as the work happens
 *  Ref      |  live lab 14 Nov, scenario 23-memory-cross · services/core/src/taskstate/work.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  After a planning thread with an approval, the task state
 *           |  used to hold only a title goal, sources and approvals.
 *           |  The plan, the decisions the person made or approved, the
 *           |  files a tool wrote and the next step now land without a
 *           |  model call.
 *  How      |  Pure extraction tests, then the in-memory Core with the
 *           |  scripted offline model (`/say`) and the task state.
 * ------------------------------------------------------------------
 */
import type { TaskStateView } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyState } from '../../src/taskstate/fold';
import { extractWork, fileEventOf } from '../../src/taskstate/work';
import { type Harness, harness } from '../support/harness';

vi.setConfig({ testTimeout: 15_000 });

let h: Harness;
afterEach(async () => h?.close());

describe('extractWork', () => {
  const none = emptyState();
  it('reads a numbered plan and an explicit next step from an answer', () => {
    const ev = extractWork({
      userText: 'Plan the kitchen budget tracker',
      answerText:
        'Here is the plan:\n1. List the line items from the quote\n2. Build the sheet with totals\n3. Add a monthly view\n\nNext: list the line items from the quote.',
      state: none,
    });
    expect(ev).toContainEqual({
      kind: 'plan.set',
      payload: {
        steps: ['List the line items from the quote', 'Build the sheet with totals', 'Add a monthly view'],
        source: 'model',
      },
    });
    expect(ev).toContainEqual({
      kind: 'next.set',
      payload: { text: 'list the line items from the quote.', source: 'model' },
    });
  });

  it('takes the first plan step as the next step when none is named', () => {
    const ev = extractWork({
      userText: 'What are the steps?',
      answerText: 'The steps:\n1. Measure the room\n2. Order the cooktop',
      state: none,
    });
    expect(ev.find((e) => e.kind === 'next.set')?.payload).toMatchObject({ text: 'Measure the room' });
  });

  it('does not take a plain list of options for a plan', () => {
    const ev = extractWork({
      userText: 'What colours exist?',
      answerText: 'Colours:\n1. Red\n2. Blue',
      state: none,
    });
    expect(ev.find((e) => e.kind === 'plan.set')).toBeUndefined();
  });

  it('records what the person decided, in their words', () => {
    const ev = extractWork({
      userText: "Let's go with the induction cooktop, it is cheaper to run.",
      answerText: 'Noted.',
      state: none,
    });
    const d = ev.find((e) => e.kind === 'decision.made');
    expect(JSON.stringify(d?.payload)).toMatch(/induction cooktop/i);
  });

  it('writes nothing it already holds', () => {
    const first = extractWork({
      userText: 'Plan it',
      answerText: 'Plan:\n1. One thing\n2. Two things',
      state: none,
    });
    expect(first.length).toBeGreaterThan(0);
    const again = extractWork({
      userText: 'Plan it',
      answerText: 'Plan:\n1. One thing\n2. Two things',
      state: {
        ...none,
        plan: ['One thing', 'Two things'],
        plan_source: 'model',
        next: 'One thing',
        next_source: 'model',
      },
    });
    expect(again).toEqual([]);
  });

  it('takes a goal from the first request while the goal is only the title', () => {
    const ev = extractWork({
      userText: 'I want to plan a kitchen renovation with a budget under 30k. Help me.',
      answerText: 'Sure.',
      state: { ...none, goal: { text: 'Kitchen plan', source: 'title' } },
    });
    expect(ev.find((e) => e.kind === 'goal.set')?.payload).toMatchObject({
      text: expect.stringMatching(/kitchen renovation/i),
      source: 'model',
    });
  });
});

describe('the task state after a planning thread, through the conductor', () => {
  it('holds the plan, a decision and the next step, not only sources and approvals', async () => {
    h = await harness({ taskState: {} });
    const t = await h.newThread();
    const a = await h.send(t, "Let's go with Postgres for the budget tracker.");
    await h.settle(a.run_id);
    const b = await h.send(
      t,
      '/say Plan:\n1. Create the schema\n2. Write the importer\n3. Build the monthly view\n\nNext: create the schema.',
      { parent_id: a.assistant_message_id },
    );
    await h.settle(b.run_id);
    const v = (await h.call<TaskStateView>('GET', `/threads/${t}/task-state`)).body;
    expect(v.state?.plan.length).toBe(3);
    expect(v.state?.decisions.some((d) => /postgres/i.test(d.what))).toBe(true);
    expect(v.state?.next).toMatch(/create the schema/i);
  });
});

describe('files a tool wrote', () => {
  it('reads a file write and a delete from the call, never from the result text', () => {
    expect(fileEventOf('fs_write', { path: 'notes/plan.md', content: 'hello' }, true)).toMatchObject({
      path: 'notes/plan.md',
      hashBefore: null,
      status: 'applied',
      hashAfter: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
    });
    expect(fileEventOf('fs_delete', { path: '/old/a.txt' }, true)).toMatchObject({
      path: 'old/a.txt',
      hashAfter: null,
    });
  });
  it('ignores a failed call, a path outside the folder and other tools', () => {
    expect(fileEventOf('fs_write', { path: 'a.md', content: 'x' }, false)).toBeNull();
    expect(fileEventOf('fs_write', { path: '../a.md', content: 'x' }, true)).toBeNull();
    expect(fileEventOf('fs_read', { path: 'a.md' }, true)).toBeNull();
  });
});

describe('approvals and files, through the recorder', () => {
  it('an approval you answered is a decision, once, and a written file is recorded', async () => {
    h = await harness({ taskState: {} });
    const t = await h.newThread();
    const a = await h.send(t, 'Save a note');
    await h.settle(a.run_id);
    const rec = [{ approvalId: 'ap_1', decision: 'approved', what: 'fs_write notes/plan.md' }];
    await h.task?.recorder.syncApprovals(a.run_id, rec);
    await h.task?.recorder.syncApprovals(a.run_id, rec);
    await h.task?.work.toolSettled({
      runId: a.run_id,
      tool: 'fs_write',
      args: { path: 'notes/plan.md', content: 'hello' },
      ok: true,
    });
    const v = (await h.call<TaskStateView>('GET', `/threads/${t}/task-state`)).body;
    expect(v.state?.decisions.filter((d) => /Approved: fs_write/.test(d.what))).toHaveLength(1);
    expect(v.state?.files.map((f) => f.path)).toEqual(['notes/plan.md']);
  });
});
