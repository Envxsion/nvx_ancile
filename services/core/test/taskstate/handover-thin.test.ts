/**
 * ------------------------------------------------------------------
 *  Title    |  Handover on a thread whose task state is thin
 *  Ref      |  live lab 14 Nov, scenario 52-extras · services/core/src/taskstate/handover.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A thread with answers but a task state that holds only a
 *           |  title goal, sources and approvals used to answer 404
 *           |  handover.no_state. It now hands over from a summary of
 *           |  the thread, and says so. A thread with no answers still
 *           |  has nothing to hand over.
 *  How      |  The in-memory Core with the task state; fakes only.
 * ------------------------------------------------------------------
 */
import type { HandoverResult, TaskStateView } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Harness, harness } from '../support/harness';

vi.setConfig({ testTimeout: 15_000 });

let h: Harness;
afterEach(async () => h?.close());

async function longThread(n: number) {
  h = await harness({ taskState: {} });
  const t = await h.newThread();
  let parent: string | null = null;
  let last = '';
  for (let i = 1; i <= n; i++) {
    const r = await h.send(t, `Question ${i} about the budget tracker`, { parent_id: parent });
    await h.settle(r.run_id);
    parent = r.assistant_message_id;
    last = r.run_id;
  }
  // What the lab's thread had: sources and an approval, and nothing else.
  const ctx = await h.task?.contextOf(last);
  if (!ctx) throw new Error('no context');
  await h.task?.log.append(ctx, { kind: 'source.used', payload: { id: 'src_1', version: null } });
  await h.task?.log.append(ctx, { kind: 'approval.opened', payload: { id: 'ap_1', what: 'memory_propose' } });
  return t;
}

const hand = async (t: string) => {
  const v = (await h.call<TaskStateView>('GET', `/threads/${t}/task-state`)).body;
  return h.call<HandoverResult>('POST', `/threads/${t}/handover`, {
    model_id: 'offline/echo',
    run_id: v.run_id,
    rev: v.rev,
  });
};

describe('handover with a thin task state', () => {
  it('hands over from a summary of the thread, and says so', async () => {
    const t = await longThread(6);
    const res = await hand(t);
    expect(res.status).toBe(200);
    expect(res.body.built_from).toBe('summary');
    expect(res.body.summary_level).not.toBeNull();
    expect(res.body.note).toMatch(/summary of the thread/i);
  });

  it('says the task state was used when it has real content', async () => {
    const t = await longThread(2);
    const v0 = (await h.call<TaskStateView>('GET', `/threads/${t}/task-state`)).body;
    const ctx = await h.task?.contextOf(v0.run_id as string);
    await h.task?.log.append(ctx as never, {
      kind: 'decision.made',
      payload: { what: 'Keep the cookie name', why: 'Other apps read it' },
    });
    const res = await hand(t);
    expect(res.status).toBe(200);
    expect(res.body.built_from).toBe('task_state');
  });
});
