// biome-ignore-all lint/suspicious/noExplicitAny: results and live reads are plain JSON
// biome-ignore-all lint/correctness/noUnsafeOptionalChaining: results are read as `(x?.result as T).field` after a length check
/**
 * ------------------------------------------------------------------
 *  Title    |  DI3e: a plan that moves as the run works, through a real turn
 *  Ref      |  roadmap DI1, GU1 · DI3e item 1
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A model writes a plan once and moves it with short
 *           |  calls through the real conductor, the real gate and the
 *           |  real fs tool; the files the tool writes (read from the
 *           |  undo store, not from the model) are put under the step
 *           |  that was in progress. The task state follows. The
 *           |  person skips a step that has not started and stops the
 *           |  run at a step through the real routes; the model is
 *           |  told. A plan the run left is abandoned, a newer plan
 *           |  replaces it, a finished plan says so.
 * ------------------------------------------------------------------
 */

import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  emit,
  finish,
  type Json,
  type Live,
  liveHarness,
  liveOf,
  move,
  of,
  resultsOf,
  seq,
  write,
} from './live-support';

vi.setConfig({ testTimeout: 30_000 });

let l: Live;
afterEach(async () => {
  await l?.h.close();
  if (l?.data) rmSync(l.data, { recursive: true, force: true });
});

const PLAN = {
  goal: 'Move the date helpers into one module',
  steps: [{ title: 'Find every use' }, { title: 'Write the new module' }, { title: 'Update the imports' }],
};

const planId = (results: { result: unknown }[]) => (results[0]?.result as { surface_id: string }).surface_id;

describe('a plan through a real turn', () => {
  it('is stored once, moves through three steps with the files written under the step in progress, and finishes', async () => {
    l = await liveHarness();
    const t = await l.h.newThread();
    const sent = await l.h.send(
      t,
      seq(
        emit('plan', PLAN),
        move('s1', 'doing'),
        write('uses.txt', 'a\n'),
        move('s2', 'doing', { note: 'one module' }),
        write('dates.ts', 'export const d = 1;\n'),
        move('s3', 'doing'),
        write('index.ts', 'import "./dates";\n'),
        move('s3', 'done'),
      ),
    );
    expect(await finish(l.h, sent.run_id)).toBe('succeeded');

    const results = await resultsOf(l.h, sent.assistant_message_id);
    const created = results[0]?.result as Json;
    expect(created.ok).toBe(true);
    expect(created.block).toMatch(/^```ancile-surface\nsf_[a-z0-9]{16}\n```$/);
    expect(created.what_to_do).toMatch(/The plan is s1, s2, s3\./);
    // A move is a short answer: not the plan again.
    const first = results.find((r) => (r.result as Json).step === 's1')?.result as Json;
    expect(first).toMatchObject({ ok: true, step: 's1', status: 'doing', next: 's2' });
    expect(JSON.stringify(first).length).toBeLessThan(260);

    // One surface was stored, not one for each move.
    expect([...l.store.rows.values()].map((r) => r.kind)).toEqual(['plan']);

    const live = (await liveOf(l, created.surface_id)).live;
    expect(live.state).toBe('finished');
    expect(live.steps.map((s: Json) => [s.id, s.state])).toEqual([
      ['s1', 'done'],
      ['s2', 'done'],
      ['s3', 'done'],
    ]);
    // The files each step wrote, read from the undo store: the model never named them.
    expect(live.steps.map((s: Json) => s.files)).toEqual([['uses.txt'], ['dates.ts'], ['index.ts']]);
    expect(live.steps[1].note).toBe('one module');
    expect(live.can_skip).toEqual([]);
    expect(live.can_stop).toBe(false);
  });

  it('shows the file under the step doing while the run is still working, then keeps it', async () => {
    l = await liveHarness();
    const t = await l.h.newThread();
    const sent = await l.h.send(
      t,
      seq(emit('plan', PLAN), move('s1', 'doing'), write('first.txt', 'x\n'), write('second.txt', 'y\n')),
    );
    // The run waits at the gate for the second write: it is working, with one file on disk under s1.
    expect((await l.h.settle(sent.run_id)).status).toBe('waiting_approval');
    const id = planId(await resultsOf(l.h, sent.assistant_message_id));
    const mid = (await liveOf(l, id)).live;
    expect(mid.state).toBe('working');
    expect(mid.steps[0]).toMatchObject({ state: 'doing', files: [] });
    await finish(l.h, sent.run_id); // approves the first write, then the second
    const end = (await liveOf(l, id)).live;
    expect(end.steps[0].files).toEqual(['first.txt', 'second.txt']);
    // s2 and s3 never started and the run ended: the plan says it was abandoned.
    expect(end.state).toBe('abandoned');
  });

  it('follows the task state: the plan lines and the next step, as the model’s', async () => {
    l = await liveHarness();
    const t = await l.h.newThread();
    const sent = await l.h.send(t, seq(emit('plan', PLAN), move('s1', 'doing'), move('s2', 'doing')));
    expect(await finish(l.h, sent.run_id)).toBe('succeeded');
    expect(l.recorded.plan).toEqual([
      {
        runId: sent.run_id,
        steps: ['Find every use', 'Write the new module', 'Update the imports'],
        source: 'model',
      },
    ]);
    expect(l.recorded.next.map((n) => n.text)).toEqual([
      'Find every use',
      'Find every use',
      'Write the new module',
    ]);
  });

  it('draws the plan a model writes first: todos with content and status, a goal as title, steps named by number and by words', async () => {
    l = await liveHarness();
    const t = await l.h.newThread();
    const sent = await l.h.send(
      t,
      seq(
        emit('plan', {
          title: 'Refactor the **date** helpers',
          todos: [
            { content: 'Find every use of `formatDate`', status: 'pending', activeForm: 'Finding uses' },
            { content: 'Write the new module', status: 'pending' },
            { content: 'Update the imports', status: 'pending', priority: 'high' },
          ],
        }),
        emit('plan', { step: 1, status: 'in_progress' }),
        emit('plan', { step: 'Write the new module', status: 'in_progress', message: 'one `dates.ts`' }),
        emit('plan', { step: 'Step 3', state: 'Completed' }),
      ),
    );
    expect(await finish(l.h, sent.run_id)).toBe('succeeded');
    const rs = await resultsOf(l.h, sent.assistant_message_id);
    expect(rs.map((r) => (r.result as Json).ok)).toEqual([true, true, true, true]);
    const kept = [...l.store.rows.values()][0];
    expect(kept?.spec).toEqual({
      goal: 'Refactor the date helpers',
      steps: [
        { id: 's1', title: 'Find every use of formatDate' },
        { id: 's2', title: 'Write the new module' },
        { id: 's3', title: 'Update the imports' },
      ],
    });
    const live = (await liveOf(l, kept?.id as string)).live;
    expect(live.state).toBe('finished');
    expect(live.steps.map((s: Json) => [s.id, s.state])).toEqual([
      ['s1', 'done'],
      ['s2', 'done'],
      ['s3', 'done'],
    ]);
    expect(live.steps[1].note).toBe('one dates.ts');
  });

  it('refuses a step that is not in the plan, and says which are', async () => {
    l = await liveHarness();
    const t = await l.h.newThread();
    const sent = await l.h.send(t, seq(emit('plan', PLAN), move('s9', 'doing')));
    expect(await finish(l.h, sent.run_id)).toBe('succeeded');
    const r = (await resultsOf(l.h, sent.assistant_message_id))[1]?.result as Json;
    expect(r.ok).toBe(false);
    expect(r.what_to_do).toBe('There is no step "s9" in this plan. The steps are s1, s2, s3.');
  });

  it('says there is no plan when a step moves before one was written, and does not count it against the kind', async () => {
    l = await liveHarness();
    const t = await l.h.newThread();
    const sent = await l.h.send(t, seq(move('s1', 'doing'), emit('plan', PLAN)));
    expect(await finish(l.h, sent.run_id)).toBe('succeeded');
    const [a, b] = await resultsOf(l.h, sent.assistant_message_id);
    expect((a?.result as Json).what_to_do).toMatch(/no plan yet/);
    expect((b?.result as Json).ok).toBe(true);
  });

  it('a newer plan replaces the older one, which says so', async () => {
    l = await liveHarness();
    const t = await l.h.newThread();
    const sent = await l.h.send(
      t,
      seq(
        emit('plan', PLAN),
        emit('plan', { goal: 'A better way', steps: [{ title: 'One' }, { title: 'Two' }] }),
      ),
    );
    expect(await finish(l.h, sent.run_id)).toBe('succeeded');
    const [a, b] = await resultsOf(l.h, sent.assistant_message_id);
    expect((await liveOf(l, (a?.result as Json).surface_id)).live.state).toBe('replaced');
    expect((await liveOf(l, (b?.result as Json).surface_id)).live.state).toBe('abandoned');
  });

  it('sits beside a question in the same answer (a plan is not "the one surface")', async () => {
    l = await liveHarness();
    const t = await l.h.newThread();
    const q = {
      ask: 'Which module name?',
      options: [
        { id: 'a', label: 'dates' },
        { id: 'b', label: 'time' },
      ],
    };
    const sent = await l.h.send(t, seq(emit('choices', q), emit('plan', PLAN)));
    expect(await finish(l.h, sent.run_id)).toBe('succeeded');
    const rs = await resultsOf(l.h, sent.assistant_message_id);
    expect(rs.map((r) => (r.result as Json).ok)).toEqual([true, true]);
  });
});

describe('the person skips a step and stops the run, through the real routes', () => {
  const post = (l: Live, path: string, step: string) =>
    l.app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ step }),
    });

  it('skips a step that has not started; the model is told and cannot start it', async () => {
    l = await liveHarness();
    const t = await l.h.newThread();
    const sent = await l.h.send(
      t,
      seq(
        emit('plan', PLAN),
        move('s1', 'doing'),
        write('one.txt', '1\n'),
        move('s3', 'doing'),
        move('s2', 'doing'),
      ),
    );
    expect((await l.h.settle(sent.run_id)).status).toBe('waiting_approval');
    const id = planId(await resultsOf(l.h, sent.assistant_message_id));
    // s1 is doing, s2 and s3 have not started: those may be skipped, s1 may not.
    const before = (await liveOf(l, id)).live;
    expect(before.can_skip).toEqual(['s2', 's3']);
    const refused = await post(l, `/surfaces/${id}/plan/skip`, 's1');
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as Json).error.code).toBe('surface.step_cannot_skip');
    const ok = await post(l, `/surfaces/${id}/plan/skip`, 's3');
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as Json).live.steps[2]).toMatchObject({
      id: 's3',
      state: 'skipped',
      by: 'person',
    });
    // The skip is the person's edit of the plan in the task state, which keeps the lines left.
    expect(l.recorded.plan.at(-1)).toMatchObject({
      source: 'person',
      steps: ['Find every use', 'Write the new module'],
    });

    await finish(l.h, sent.run_id);
    const rs = await resultsOf(l.h, sent.assistant_message_id);
    const tried = rs.find((r) => (r.result as Json).what_to_do?.includes('skipped step s3'))?.result as Json;
    expect(tried.ok).toBe(false);
    expect(tried.what_to_do).toMatch(
      /The person skipped step s3\. Leave it out and go on to the next step, s2\./,
    );
    // The step after it can still start.
    expect(
      rs.some((r) => (r.result as Json).step === 's2' && (r.result as Json).skipped_by_person?.[0] === 's3'),
    ).toBe(true);
  });

  it('stops the run at a step with the run worker’s own cancel, and the plan says where', async () => {
    l = await liveHarness();
    const t = await l.h.newThread();
    const sent = await l.h.send(
      t,
      seq(emit('plan', PLAN), move('s1', 'doing'), write('one.txt', '1\n'), move('s2', 'doing')),
    );
    expect((await l.h.settle(sent.run_id)).status).toBe('waiting_approval');
    const id = planId(await resultsOf(l.h, sent.assistant_message_id));
    expect((await liveOf(l, id)).live.can_stop).toBe(true);
    const r = await post(l, `/surfaces/${id}/plan/stop`, 's1');
    expect(r.status).toBe(200);
    const live = ((await r.json()) as Json).live;
    expect(live).toMatchObject({ state: 'stopped', stopped_at: 's1', can_stop: false });
    expect((await l.h.settle(sent.run_id)).status).toBe('cancelled');
    // Nothing more to press on a plan that ended, and a second stop says so.
    const again = await post(l, `/surfaces/${id}/plan/stop`, 's1');
    expect(again.status).toBe(409);
    expect(((await again.json()) as Json).error.code).toBe('surface.run_not_working');
  });

  it('is the paired browser’s alone (a script with the key may not skip for the person)', async () => {
    const { accessFor } = await import('../../src/http/localAuth');
    expect(accessFor('POST', '/surfaces/sf_0123456789abcdef/plan/skip')).toBe('session');
    expect(accessFor('POST', '/surfaces/sf_0123456789abcdef/plan/stop')).toBe('session');
  });
});

describe('what a plan emits', () => {
  it('answers the live read with the A2UI message the Cockpit applies', async () => {
    l = await liveHarness();
    const t = await l.h.newThread();
    const sent = await l.h.send(t, seq(emit('plan', PLAN), move('s1', 'doing')));
    expect(await finish(l.h, sent.run_id)).toBe('succeeded');
    const id = planId(await resultsOf(l.h, sent.assistant_message_id));
    const body = await liveOf(l, id);
    expect(body.messages).toEqual([
      { version: '1.0', updateDataModel: { surfaceId: id, path: '/live', value: body.live } },
    ]);
    expect(body.live.rev).toBeGreaterThan(0);
  });

  it('reads a surface that is not a plan or changes as nothing live', async () => {
    l = await liveHarness();
    const t = await l.h.newThread();
    const sent = await l.h.send(
      t,
      seq(
        emit('choices', {
          ask: 'Which?',
          options: [
            { id: 'a', label: 'One' },
            { id: 'b', label: 'Two' },
          ],
        }),
      ),
    );
    expect(await finish(l.h, sent.run_id)).toBe('succeeded');
    const id = planId(await resultsOf(l.h, sent.assistant_message_id));
    const r = await l.app.request(`/surfaces/${id}/live`);
    expect(r.status).toBe(404);
    expect(((await r.json()) as Json).error.code).toBe('surface.no_live');
    expect((await l.app.request('/surfaces/sf_0000000000000000/live')).status).toBe(404);
  });

  it('puts a plan in the events of the run: the tool call and its result are the run’s own', async () => {
    l = await liveHarness();
    const t = await l.h.newThread();
    const sent = await l.h.send(t, seq(emit('plan', PLAN), move('s1', 'doing')));
    await finish(l.h, sent.run_id);
    const calls = of(await l.h.eventsOf(sent.run_id), 'tool.call');
    expect(calls.map((c: Json) => c.tool)).toEqual(['surface_emit', 'surface_emit']);
  });
});
