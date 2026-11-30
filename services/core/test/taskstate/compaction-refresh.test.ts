/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: the refresh a compaction makes
 *  Ref      |  spec RL1 (3.7, 7) · prompts/threads/compact.md
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  One prompt file asks for the summary and the typed
 *           |  block in one call. Through the real compaction route
 *           |  and the offline model: the summary stays free of the
 *           |  block, the state gets its goal marked as a model's, a
 *           |  person's goal survives the next compaction, and a thread
 *           |  that may not be refreshed is not asked for a block.
 *           |  The reply parser is tested on recorded replies.
 * ------------------------------------------------------------------
 */
import type { CompactResult, TaskStateView } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { emptyState } from '../../src/taskstate/fold';
import {
  cleanBlock,
  questionId,
  REFRESH_MARKER,
  refreshEvents,
  splitCompaction,
} from '../../src/taskstate/refresh';
import { harness } from '../support/harness';

type H = Awaited<ReturnType<typeof harness>>;
let h: H | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

async function long(hh: H, n = 4) {
  const t = await hh.newThread();
  let parent: string | null = null;
  for (let i = 1; i <= n; i++) {
    const r = await hh.send(t, `Question ${i} about pumps and valves`, { parent_id: parent });
    await hh.settle(r.run_id);
    parent = r.assistant_message_id;
  }
  return t;
}

describe('compaction refresh, through the route', () => {
  it('returns the summary without the block, and refreshes the state from the same call', async () => {
    h = await harness({ taskState: {} });
    const t = await long(h);
    const r = await h.call<CompactResult>('POST', `/threads/${t}/compact`, {});
    expect(r.status).toBe(201);
    const summaries = await h.branches.summaries(t, 'compaction');
    expect(summaries.length).toBeGreaterThan(0);
    for (const s of summaries) {
      expect(s.content).not.toContain(REFRESH_MARKER);
      expect(s.content).not.toContain('"open_questions"');
    }
    const v = (await h.call<TaskStateView>('GET', `/threads/${t}/task-state`)).body;
    expect(v.shown).toBe(true);
    expect(v.state?.goal?.source).toBe('model');
    expect(v.state?.goal?.text).toContain('Question 1 about pumps and valves');
    expect(v.state?.summary_ids).toEqual([r.body.summary_id]);
    expect(v.refreshed_at).toMatch(/^2\d{3}-/);
    expect(v.refresh_failed).toBe(false);
  });

  it('leaves a goal the person wrote alone the next time', async () => {
    h = await harness({ taskState: {} });
    const t = await long(h);
    await h.call('POST', `/threads/${t}/compact`, {});
    const v = (await h.call<TaskStateView>('GET', `/threads/${t}/task-state`)).body;
    await h.call('PATCH', `/threads/${t}/task-state`, {
      run_id: v.run_id,
      rev: v.rev,
      edits: [{ op: 'goal', text: 'Keep the pump station running through the winter' }],
    });
    // More talk, then a second compaction at a later cut: a new summary, a new call.
    let parent = (await h.repo.getThread(t))?.active_head_id ?? null;
    for (let i = 5; i <= 7; i++) {
      const s = await h.send(t, `Question ${i} about pumps and valves`, { parent_id: parent });
      await h.settle(s.run_id);
      parent = s.assistant_message_id;
    }
    const again = await h.call<CompactResult>('POST', `/threads/${t}/compact`, {});
    expect(again.body.reused).toBe(false);
    const after = (await h.call<TaskStateView>('GET', `/threads/${t}/task-state`)).body;
    expect(after.state?.goal).toEqual({
      text: 'Keep the pump station running through the winter',
      source: 'person',
      trust: 'person',
    });
    expect(after.state?.summary_ids).toEqual([again.body.summary_id]);
  });

  it('asks a thread for no block when the state may not be refreshed there', async () => {
    const priv: string[] = [];
    h = await harness({ taskState: { privateThreads: priv } });
    const t = await long(h);
    priv.push(t);
    const r = await h.call<CompactResult>('POST', `/threads/${t}/compact`, {});
    expect(r.status).toBe(201);
    // The summary is made as it always was, and the state has nothing a cloud model wrote.
    expect((await h.branches.summaries(t, 'compaction')).length).toBeGreaterThan(0);
    expect((await h.call<TaskStateView>('GET', `/threads/${t}/task-state`)).body.shown).toBe(false);
  });
});

describe('reading a recorded reply', () => {
  const reply = (json: string) => `## Earlier\n- The user asked about pumps.\n${REFRESH_MARKER}\n${json}`;

  it('cuts the summary from the block at the marker', () => {
    const s = splitCompaction(
      reply(
        '```json\n{"goal":"Size the pump","plan":["Measure head","Pick a model"],"decisions":[{"what":"Use 50 Hz","why":"The site is in the UK"}],"open_questions":["Which valve?"],"next":"Measure head"}\n```',
      ),
    );
    expect(s.summary).toBe('## Earlier\n- The user asked about pumps.');
    expect(s.block).toEqual({
      goal: 'Size the pump',
      plan: ['Measure head', 'Pick a model'],
      decisions: [{ what: 'Use 50 Hz', why: 'The site is in the UK' }],
      open_questions: ['Which valve?'],
      next: 'Measure head',
    });
  });

  it('shortens long lines and drops what it cannot read, instead of refusing the whole block', () => {
    const b = cleanBlock({
      goal: `${'word '.repeat(100)}end`,
      plan: ['one', '', 3, 'two\nlines'],
      decisions: [{ what: 'only a what' }, { what: 'ok', why: 'because' }, 'text'],
      open_questions: Array.from({ length: 30 }, (_, i) => `Q${i}`),
      next: null,
      surprise: 'ignored',
    });
    expect(b?.goal?.length).toBeLessThanOrEqual(300);
    expect(b?.goal?.endsWith('…')).toBe(true);
    expect(b?.plan).toEqual(['one', 'two lines']);
    expect(b?.decisions).toEqual([{ what: 'ok', why: 'because' }]);
    expect(b?.open_questions).toHaveLength(10);
    expect(b && 'surprise' in b).toBe(false);
  });

  it('calls a reply with no block, or a broken one, a failed refresh', () => {
    expect(splitCompaction('Only a summary.').block).toBeNull();
    expect(splitCompaction(reply('{ "goal": ')).block).toBeNull();
    expect(splitCompaction(reply('no json here')).block).toBeNull();
    expect(splitCompaction(reply('["not","an","object"]')).block).toBeNull();
    expect(splitCompaction(reply('not json')).summary).toBe('## Earlier\n- The user asked about pumps.');
  });

  it('writes only what is new, and ends with the refresh mark', () => {
    const block = cleanBlock({
      goal: 'Size the pump',
      plan: ['A'],
      decisions: [{ what: 'Use 50 Hz', why: 'UK' }],
      open_questions: ['Which valve?'],
      next: 'A',
    });
    if (!block) throw new Error('block');
    const first = refreshEvents(null, block, ['sum_1']);
    expect(first.map((e) => e.kind)).toEqual([
      'goal.set',
      'plan.set',
      'decision.made',
      'item.opened',
      'next.set',
      'summary.refreshed',
    ]);
    // The same block over a state that already holds it writes only the mark.
    let s = emptyState();
    s = { ...s, goal: { text: 'Size the pump', source: 'model' }, plan: ['A'], next: 'A' };
    s = { ...s, decisions: [{ seq: 2, what: 'use 50 hz', why: 'UK' }] };
    s = {
      ...s,
      items: [
        { item_id: questionId('Which valve?'), kind: 'question', text: 'Which valve?', open: true, seq: 3 },
      ],
    };
    expect(refreshEvents(s, block, ['sum_2']).map((e) => e.kind)).toEqual(['summary.refreshed']);
  });
});
