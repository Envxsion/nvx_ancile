/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: what a thread shows and what a person edits
 *  Ref      |  spec RL1 (3.7, 7, 8, HO2b) · services/core/src/taskstate
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Over the in-memory Core with real turns: person edits
 *           |  checked by revision over HTTP, a model refresh that
 *           |  never overwrites a person's goal, a refresh that fails,
 *           |  a branch with its own state, merge keeping the state of
 *           |  the side you were on, the file on disk winning, and a
 *           |  private thread's state reaching only models on this
 *           |  machine.
 * ------------------------------------------------------------------
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MergeResult, TaskStateView } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { hashContent } from '../../src/taskstate/recorder';
import { splitCompaction } from '../../src/taskstate/refresh';
import { harness } from '../support/harness';

type H = Awaited<ReturnType<typeof harness>>;
let h: H | undefined;
let dirs: string[] = [];
afterEach(async () => {
  await h?.close();
  h = undefined;
  for (const d of dirs) await rm(d, { recursive: true, force: true });
  dirs = [];
});

async function turn(hh: H, threadId: string, text: string, parent: string | null) {
  const r = await hh.send(threadId, text, { parent_id: parent });
  await hh.settle(r.run_id);
  return r;
}

/** u1 a1 u2 a2: a straight line of two real turns. */
async function line(hh: H, n = 2) {
  const t = await hh.newThread();
  let parent: string | null = null;
  const turns: Awaited<ReturnType<typeof turn>>[] = [];
  for (let i = 1; i <= n; i++) {
    const r = await turn(hh, t, `Question ${i} about pumps and valves`, parent);
    turns.push(r);
    parent = r.assistant_message_id;
  }
  return { t, turns };
}

type Ev = { kind: string; payload: unknown };
/** Write events to a run's state, as the run's own writers would. */
async function write(hh: H, runId: string, events: Ev[]) {
  const ctx = await hh.task?.contextOf(runId);
  if (!ctx) throw new Error(`no context for ${runId}`);
  for (const e of events) await hh.task?.log.append(ctx, e);
}

const view = async (hh: H, t: string, head?: string) =>
  (await hh.call<TaskStateView>('GET', `/threads/${t}/task-state${head ? `?head=${head}` : ''}`)).body;

const goal = (text: string, source = 'model'): Ev => ({ kind: 'goal.set', payload: { text, source } });
const decide = (what: string, why = 'Because it is simpler'): Ev => ({
  kind: 'decision.made',
  payload: { what, why },
});

describe('a thread with no state', () => {
  it('shows nothing until the state says more than the title', async () => {
    h = await harness({ taskState: {} });
    const { t, turns } = await line(h, 1);
    expect((await view(h, t)).shown).toBe(false);
    expect((await view(h, t)).state).toBeNull();
    // Only the write-ahead marks of a step: still a plain chat.
    await write(h, turns[0]?.run_id as string, [
      { kind: 'step.starting', payload: { step: 1, key: 'k1', tool: 'fs.read' } },
      { kind: 'step.settled', payload: { step: 1, key: 'k1', outcome: 'ok' } },
    ]);
    const v = await view(h, t);
    expect(v.state?.goal?.source).toBe('title');
    expect(v.shown).toBe(false);
    expect(v.render).toBeNull();
    await write(h, turns[0]?.run_id as string, [decide('Use the cache')]);
    expect((await view(h, t)).shown).toBe(true);
  });
});

describe('a person edits the state, checked by revision', () => {
  it('writes person-trust events, bumps the revision, and refuses a stale one with the current state', async () => {
    h = await harness({ taskState: {} });
    const { t, turns } = await line(h, 1);
    const run = turns[0]?.run_id as string;
    await write(h, run, [goal('Fix the login bug'), decide('Keep the cookie name', 'Other apps read it')]);
    const seen = await view(h, t);
    expect(seen.shown).toBe(true);

    const ok = await h.call<TaskStateView>('PATCH', `/threads/${t}/task-state`, {
      run_id: run,
      rev: seen.rev,
      edits: [
        { op: 'goal', text: 'Fix the login bug without touching sessions' },
        { op: 'next', text: 'Run the login tests' },
        { op: 'item_add', kind: 'question', text: 'Which port does the proxy use?' },
        {
          op: 'decision_edit',
          seq: seen.state?.decisions[0]?.seq,
          what: 'Keep the cookie name',
          why: 'Two apps read it',
        },
      ],
    });
    expect(ok.status).toBe(200);
    expect(ok.body.rev).toBe(seen.rev + 1);
    expect(ok.body.state?.goal).toEqual({
      text: 'Fix the login bug without touching sessions',
      source: 'person',
      trust: 'person',
    });
    expect(ok.body.state?.next).toBe('Run the login tests');
    expect(ok.body.state?.decisions[0]?.why).toBe('Two apps read it');
    expect(ok.body.state?.items.filter((i) => i.open).map((i) => i.text)).toEqual([
      'Which port does the proxy use?',
    ]);
    // Every edit was written as a person's.
    const events = await h.task?.log.events(run);
    const edits = (events ?? []).filter((e) => e.cause === 'person:edit');
    expect(edits.length).toBeGreaterThanOrEqual(4);
    expect(edits.every((e) => e.trust === 'person')).toBe(true);

    // A second window still on the old revision is refused, with both versions to choose from.
    const stale = await h.call<{
      error: {
        code: string;
        context?: { rev: number; expected_rev: number; state: { goal: { text: string } } };
      };
    }>('PATCH', `/threads/${t}/task-state`, {
      run_id: run,
      rev: seen.rev,
      edits: [{ op: 'goal', text: 'Something else entirely' }],
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('task_state.changed_since');
    expect(stale.body.error.context?.rev).toBe(seen.rev + 1);
    expect(stale.body.error.context?.expected_rev).toBe(seen.rev);
    expect(stale.body.error.context?.state.goal.text).toBe('Fix the login bug without touching sessions');
    // And nothing was written by the refused edit.
    expect((await view(h, t)).state?.goal?.text).toBe('Fix the login bug without touching sessions');
  });

  it('refuses the edit of a line that is no longer there, and a run that is not the current one', async () => {
    h = await harness({ taskState: {} });
    const { t, turns } = await line(h, 1);
    const run = turns[0]?.run_id as string;
    await write(h, run, [goal('G'), decide('One')]);
    const v = await view(h, t);
    const gone = await h.call<{ error: { code: string } }>('PATCH', `/threads/${t}/task-state`, {
      run_id: run,
      rev: v.rev,
      edits: [{ op: 'decision_remove', seq: 999 }],
    });
    expect(gone.status).toBe(409);
    expect(gone.body.error.code).toBe('task_state.line_gone');
    const other = await h.call<{ error: { code: string } }>('PATCH', `/threads/${t}/task-state`, {
      run_id: 'run_not_this_one',
      rev: v.rev,
      edits: [{ op: 'next', text: 'x' }],
    });
    expect(other.status).toBe(409);
    expect(other.body.error.code).toBe('task_state.changed_since');
  });

  it('answers 404 for a thread that is not there, and for a head from another thread', async () => {
    h = await harness({ taskState: {} });
    expect((await h.call('GET', '/threads/thr_nope/task-state')).status).toBe(404);
    const a = await line(h, 1);
    const b = await line(h, 1);
    const r = await h.call('GET', `/threads/${a.t}/task-state?head=${b.turns[0]?.assistant_message_id}`);
    expect(r.status).toBe(404);
  });

  it('tells the bus that a thread moved, with ids and a revision and nothing else', async () => {
    const moved: { thread: string; run: string; rev: number }[] = [];
    h = await harness({ taskState: { onChanged: (c) => moved.push(c) } });
    const { t, turns } = await line(h, 1);
    await write(h, turns[0]?.run_id as string, [goal('G', 'person')]);
    expect(moved.at(-1)).toEqual({ thread: t, run: turns[0]?.run_id, rev: expect.any(Number) });
    expect(Object.keys(moved.at(-1) ?? {}).sort()).toEqual(['rev', 'run', 'thread']);
  });
});

describe('a model refresh', () => {
  const block = (o: Record<string, unknown> = {}) =>
    `Summary of the work.\n=== task state ===\n${JSON.stringify({
      goal: 'Move login to the new API',
      plan: ['Read the old handler', 'Port it'],
      decisions: [{ what: 'Keep the cookie name', why: 'Other apps read it' }],
      open_questions: ['Which port?'],
      next: 'Port the handler',
      ...o,
    })}`;

  const refresh = async (hh: H, t: string, runId: string, reply: string, summary = 'sum_1') => {
    const hook = hh.task?.service.refreshHook();
    await hook?.apply({
      threadId: t,
      headId: (await hh.repo.getThread(t))?.active_head_id as string,
      runId,
      summaryId: summary,
      split: splitCompaction(reply),
      modelId: 'fake/echo',
    });
  };

  it('fills a thread that had only its title, marked as a model’s', async () => {
    h = await harness({ taskState: {} });
    const { t, turns } = await line(h, 1);
    const run = turns[0]?.run_id as string;
    await write(h, run, [{ kind: 'step.starting', payload: { step: 1, key: 'k', tool: null } }]);
    expect((await view(h, t)).shown).toBe(false);
    await refresh(h, t, run, block());
    const v = await view(h, t);
    expect(v.shown).toBe(true);
    expect(v.state?.goal).toEqual({ text: 'Move login to the new API', source: 'model', trust: 'own' });
    expect(v.state?.plan).toEqual(['Read the old handler', 'Port it']);
    expect(v.state?.decisions.map((d) => d.what)).toEqual(['Keep the cookie name']);
    expect(v.state?.next).toBe('Port the handler');
    expect(v.refreshed_at).toMatch(/^2\d{3}-/);
    expect(v.refresh_failed).toBe(false);
  });

  it('never overwrites what a person wrote, and does not bring back what they took out', async () => {
    h = await harness({ taskState: {} });
    const { t, turns } = await line(h, 1);
    const run = turns[0]?.run_id as string;
    await write(h, run, [goal('Placeholder'), decide('Keep the cookie name', 'Other apps read it')]);
    const seen = await view(h, t);
    await h.call('PATCH', `/threads/${t}/task-state`, {
      run_id: run,
      rev: seen.rev,
      edits: [
        { op: 'goal', text: 'My goal, in my words' },
        { op: 'plan', steps: ['My plan'] },
        { op: 'next', text: 'My next step' },
        { op: 'decision_remove', seq: seen.state?.decisions[0]?.seq },
      ],
    });
    await refresh(h, t, run, block());
    const v = await view(h, t);
    expect(v.state?.goal).toEqual({ text: 'My goal, in my words', source: 'person', trust: 'person' });
    expect(v.state?.plan).toEqual(['My plan']);
    expect(v.state?.next).toBe('My next step');
    // The decision the person removed stays removed.
    expect(v.state?.decisions).toEqual([]);
    // What the model added that the person did not touch does land.
    expect(v.state?.items.some((i) => i.text === 'Which port?' && i.open)).toBe(true);
    expect(v.refreshed_at).not.toBeNull();
  });

  it('closes a question it no longer lists, leaves the person’s own questions, and does not stack repeats', async () => {
    h = await harness({ taskState: {} });
    const { t, turns } = await line(h, 1);
    const run = turns[0]?.run_id as string;
    await refresh(h, t, run, block());
    const first = await view(h, t);
    await h.call('PATCH', `/threads/${t}/task-state`, {
      run_id: run,
      rev: first.rev,
      edits: [{ op: 'item_add', kind: 'todo', text: 'Ring the vendor' }],
    });
    await refresh(h, t, run, block({ open_questions: [] }), 'sum_2');
    const v = await view(h, t);
    const open = (v.state?.items ?? []).filter((i) => i.open).map((i) => i.text);
    expect(open).toEqual(['Ring the vendor']);
    // A refresh that says the same again adds no decision twice.
    await refresh(h, t, run, block({ open_questions: [] }), 'sum_3');
    expect((await view(h, t)).state?.decisions).toHaveLength(1);
  });

  it('keeps the last state and says so when the refresh does not come back, and clears it on the next good one', async () => {
    h = await harness({ taskState: {} });
    const { t, turns } = await line(h, 1);
    const run = turns[0]?.run_id as string;
    await refresh(h, t, run, block());
    const good = await view(h, t);
    expect(good.refresh_failed).toBe(false);
    // A reply with no block, then one with a block that is not JSON.
    await refresh(h, t, run, 'Just a summary, no block.', 'sum_2');
    const failed = await view(h, t);
    expect(failed.refresh_failed).toBe(true);
    expect(failed.refreshed_at).toBe(good.refreshed_at);
    expect(failed.state?.goal).toEqual(good.state?.goal);
    expect(failed.state?.decisions).toEqual(good.state?.decisions);
    await refresh(h, t, run, 'x\n=== task state ===\n{ not json', 'sum_3');
    expect((await view(h, t)).refresh_failed).toBe(true);
    await refresh(h, t, run, block({ next: 'Ship it' }), 'sum_4');
    const again = await view(h, t);
    expect(again.refresh_failed).toBe(false);
    expect(again.state?.next).toBe('Ship it');
  });

  it('writes the refresh as one change, the way a second window will see it', async () => {
    const moved: number[] = [];
    h = await harness({ taskState: { onChanged: (c) => moved.push(c.rev) } });
    const { t, turns } = await line(h, 1);
    await refresh(h, t, turns[0]?.run_id as string, block());
    // Goal, plan, a decision, a question, a next step and the refresh mark: one revision step.
    expect(moved).toEqual([1]);
  });
});

describe('a branch has its own state', () => {
  it('starts from the turns it grew from, and never reads a sibling', async () => {
    h = await harness({ taskState: {} });
    const { t, turns } = await line(h, 2);
    const [t1, t2] = turns;
    await write(h, t1?.run_id as string, [goal('Shared goal'), decide('Shared decision')]);
    await write(h, t2?.run_id as string, [decide('Only on the first branch')]);
    // A second branch from the first answer.
    const side = await turn(h, t, 'A different second question', t1?.assistant_message_id ?? null);
    await write(h, side.run_id, [decide('Only on the second branch')]);

    const first = await view(h, t, t2?.assistant_message_id);
    const second = await view(h, t, side.assistant_message_id);
    expect(first.state?.decisions.map((d) => d.what)).toEqual([
      'Shared decision',
      'Only on the first branch',
    ]);
    expect(second.state?.decisions.map((d) => d.what)).toEqual([
      'Shared decision',
      'Only on the second branch',
    ]);
    expect(first.run_id).toBe(t2?.run_id);
    expect(second.run_id).toBe(side.run_id);
    // The shared turn's own state is untouched by either.
    expect((await h.task?.log.get(t1?.run_id as string))?.state.decisions).toHaveLength(1);
    // The run the second branch grew from is the shared one, not its sibling.
    expect((await h.task?.log.get(side.run_id))?.base_run_id).toBe(t1?.run_id);
    // The open branch is the one the thread is on.
    expect((await view(h, t)).run_id).toBe(side.run_id);
  });

  it('edits only the branch it was shown', async () => {
    h = await harness({ taskState: {} });
    const { t, turns } = await line(h, 2);
    const [t1, t2] = turns;
    await write(h, t1?.run_id as string, [goal('Shared goal')]);
    await write(h, t2?.run_id as string, [decide('First branch')]);
    const side = await turn(h, t, 'Another way', t1?.assistant_message_id ?? null);
    await write(h, side.run_id, [decide('Second branch')]);
    const a = await view(h, t, t2?.assistant_message_id);
    const r = await h.call<TaskStateView>(
      'PATCH',
      `/threads/${t}/task-state?head=${t2?.assistant_message_id}`,
      {
        run_id: a.run_id,
        rev: a.rev,
        edits: [{ op: 'next', text: 'Only here' }],
      },
    );
    expect(r.status).toBe(200);
    expect((await view(h, t, side.assistant_message_id)).state?.next).toBeNull();
    expect((await view(h, t, t2?.assistant_message_id)).state?.next).toBe('Only here');
  });
});

describe('merge keeps the state of the side you were on', () => {
  async function forked(hh: H) {
    const { t, turns } = await line(hh, 2);
    const [t1, t2] = turns;
    await write(hh, t1?.run_id as string, [goal('Shared goal')]);
    await write(hh, t2?.run_id as string, [
      decide('Decision on A'),
      { kind: 'next.set', payload: { text: 'Next on A' } },
    ]);
    const side = await turn(hh, t, 'Another way', t1?.assistant_message_id ?? null);
    await write(hh, side.run_id, [
      decide('Decision on B'),
      { kind: 'next.set', payload: { text: 'Next on B' } },
    ]);
    return { t, a: t2?.assistant_message_id as string, b: side.assistant_message_id };
  }
  const merge = async (hh: H, f: { t: string; a: string; b: string }, task_state?: string) =>
    (
      await hh.call<MergeResult>('POST', '/merge', {
        thread_id: f.t,
        a: f.a,
        b: f.b,
        strategy: 'manual',
        picks: [f.a],
        ...(task_state && { task_state }),
      })
    ).body;

  it('starts the new thread from the branch you came from, every time, with nothing changed in either branch', async () => {
    h = await harness({ taskState: {} });
    const f = await forked(h);
    // The thread is open on B (the last turn was on it): B is the branch you came from, whichever side it is.
    const fromB = await merge(h, f);
    expect((await view(h, fromB.thread_id)).state?.decisions.map((d) => d.what)).toEqual(['Decision on B']);
    // Switch the open branch to A: the same merge now keeps A, with no argument saying so.
    await h.repo.patchThread(f.t, { active_head_id: f.a });
    // The same two heads the other way round: still the branch you came from.
    const swapped = await merge(h, { t: f.t, a: f.b, b: f.a });
    expect((await view(h, swapped.thread_id)).state?.decisions.map((d) => d.what)).toEqual(['Decision on A']);
    const m = await merge(h, f);
    const v = await view(h, m.thread_id);
    expect(v.shown).toBe(true);
    expect(v.state?.decisions.map((d) => d.what)).toEqual(['Decision on A']);
    expect(v.state?.next).toBe('Next on A');
    expect(v.state?.goal?.text).toBe('Shared goal');
    // Neither branch moved.
    expect((await view(h, f.t, f.a)).state?.decisions.map((d) => d.what)).toEqual(['Decision on A']);
    expect((await view(h, f.t, f.b)).state?.decisions.map((d) => d.what)).toEqual(['Decision on B']);
    // The merged thread's own turns build on it.
    const next = await turn(h, m.thread_id, 'And then?', m.head_id);
    await write(h, next.run_id, [decide('After the merge')]);
    expect((await view(h, m.thread_id)).state?.decisions.map((d) => d.what)).toEqual([
      'Decision on A',
      'After the merge',
    ]);
  });

  it('starts from a named side when asked, and from nothing when asked', async () => {
    h = await harness({ taskState: {} });
    const f = await forked(h);
    await h.repo.patchThread(f.t, { active_head_id: f.a });
    const b = await merge(h, f, 'b');
    expect((await view(h, b.thread_id)).state?.decisions.map((d) => d.what)).toEqual(['Decision on B']);
    const none = await merge(h, f, 'none');
    expect((await view(h, none.thread_id)).state).toBeNull();
  });
});

describe('the file wins', () => {
  it('lists applied files whose bytes on disk are not the recorded ones, or that are gone', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ancile-ts-'));
    dirs.push(dir);
    await mkdir(join(dir, 'src'), { recursive: true });
    await writeFile(join(dir, 'src', 'kept.ts'), 'same');
    await writeFile(join(dir, 'src', 'edited.ts'), 'the run left this');
    h = await harness({ taskState: { rootsOf: async () => [dir] } });
    const { t, turns } = await line(h, 1);
    const run = turns[0]?.run_id as string;
    const file = (path: string, after: string | null, status = 'applied'): Ev => ({
      kind: 'file.touched',
      payload: { path, hash_before: null, hash_after: after, status, call_id: null },
    });
    await write(h, run, [
      goal('G'),
      file('src/kept.ts', hashContent('same')),
      file('src/edited.ts', hashContent('the run left this')),
      file('src/gone.ts', hashContent('was here')),
      file('src/proposed.ts', hashContent('never applied'), 'proposed'),
    ]);
    expect((await view(h, t)).changed_since).toEqual(['src/gone.ts']);
    // You edit a file after the run: it is listed, and the record is not patched.
    await writeFile(join(dir, 'src', 'edited.ts'), 'you changed it');
    const v = await view(h, t);
    expect(v.changed_since.sort()).toEqual(['src/edited.ts', 'src/gone.ts']);
    expect(v.state?.files.find((f) => f.path === 'src/edited.ts')?.hash_after).toBe(
      hashContent('the run left this'),
    );
  });

  it('says a file is gone rather than reading outside the folder for it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ancile-ts-'));
    dirs.push(dir);
    h = await harness({ taskState: { rootsOf: async () => [dir] } });
    const { t, turns } = await line(h, 1);
    await write(h, turns[0]?.run_id as string, [
      goal('G'),
      {
        kind: 'file.touched',
        payload: {
          path: 'a/b.ts',
          hash_before: null,
          hash_after: 'sha256:aaaaaa',
          status: 'applied',
          call_id: null,
        },
      },
    ]);
    expect((await view(h, t)).changed_since).toEqual(['a/b.ts']);
  });
});

describe('private threads', () => {
  it('hands the state to a model on this machine only, and says when no model has refreshed it', async () => {
    const priv: string[] = [];
    h = await harness({ taskState: { privateThreads: priv } });
    const open = await line(h, 1);
    const shut = await line(h, 1);
    priv.push(shut.t);
    for (const x of [open, shut])
      await write(h, x.turns[0]?.run_id as string, [goal('G', 'person'), decide('Use the cache')]);
    const head = async (t: string) => (await h?.repo.getThread(t))?.active_head_id as string;
    const render = (t: string, h2: string, o: { local: boolean; cloudOk: boolean }) =>
      h?.task?.service.renderFor(t, h2, { runId: null, ...o });

    // A thread that is not private: a model anywhere reads it, unless its scope keeps data on this machine.
    expect((await render(open.t, await head(open.t), { local: false, cloudOk: true }))?.text).toContain(
      'Use the cache',
    );
    expect(await render(open.t, await head(open.t), { local: false, cloudOk: false })).toBeNull();
    expect((await render(open.t, await head(open.t), { local: true, cloudOk: false }))?.text).toContain(
      'Use the cache',
    );
    // A private thread: only a local model, whatever the scope says.
    expect(await render(shut.t, await head(shut.t), { local: false, cloudOk: true })).toBeNull();
    expect((await render(shut.t, await head(shut.t), { local: true, cloudOk: true }))?.text).toContain(
      'Use the cache',
    );

    // The Task tab says it has no model-written parts, and the compaction asks no cloud model to write them.
    expect((await view(h, shut.t)).private_unrefreshed).toBe(true);
    expect((await view(h, open.t)).private_unrefreshed).toBe(false);
    const hook = h.task?.service.refreshHook();
    expect(await hook?.prompt(shut.t, await head(shut.t))).toBeNull();
    expect(await hook?.prompt(open.t, await head(open.t))).toContain('Use the cache');
    await hook?.apply({
      threadId: shut.t,
      headId: await head(shut.t),
      summaryId: 'sum_1',
      split: splitCompaction(
        's\n=== task state ===\n{"goal":"Cloud wrote this","plan":[],"decisions":[],"open_questions":[],"next":null}',
      ),
      modelId: 'openai/gpt',
    });
    expect((await view(h, shut.t)).state?.goal?.text).toBe('G');
  });

  it('lets a local utility model refresh a private thread', async () => {
    const priv: string[] = [];
    h = await harness({ taskState: { privateThreads: priv, utilityIsLocal: true } });
    const x = await line(h, 1);
    priv.push(x.t);
    await write(h, x.turns[0]?.run_id as string, [goal('G', 'title')]);
    const head = (await h.repo.getThread(x.t))?.active_head_id as string;
    expect(await h.task?.service.refreshHook().prompt(x.t, head)).toEqual(expect.any(String));
  });
});
