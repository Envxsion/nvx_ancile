/**
 * ------------------------------------------------------------------
 *  Title    |  Continue on another model, hand to an engine, ask the agent
 *  Ref      |  spec RL1 (3.8, 7, 8) · services/core/src/taskstate/handover.ts, export.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Critical handover offers no tools before the person
 *           |  confirms (over real turns), is remembered per notebook
 *           |  and off at first, and refuses a model a private thread
 *           |  may not use. The export to Claude Code is text with the
 *           |  parts named in one line; a GPU node gets only its
 *           |  task's part; the record carries no thread text. Ask the
 *           |  agent opens a thread in the same notebook with the
 *           |  run's state.
 * ------------------------------------------------------------------
 */
import {
  CRITICAL_HANDOVER_INSTRUCTION,
  type HandoverResult,
  type HandToResult,
  RunRecordExport,
  type TaskStateView,
} from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModelRequest } from '../../src/gateway/types';
import { handTo } from '../../src/taskstate/export';
import { emptyState } from '../../src/taskstate/fold';
import { askAgent } from '../../src/taskstate/handover';
import { type Harness, harness } from '../support/harness';

vi.setConfig({ testTimeout: 15_000 });

let h: Harness;
afterEach(async () => h?.close());

type Ev = { kind: string; payload: unknown };
async function write(runId: string, events: Ev[]) {
  const ctx = await h.task?.contextOf(runId);
  if (!ctx) throw new Error('no context');
  for (const e of events) await h.task?.log.append(ctx, e);
}
async function reply(t: string, text: string, parent: string | null = null) {
  const sent = await h.send(t, text, { parent_id: parent });
  await h.settle(sent.run_id);
  return sent;
}
const chatCalls = () => h.provider.calls.map((c) => c.req as ModelRequest);
const lastUser = (req: ModelRequest) =>
  [...req.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
const offeredTools = (req: ModelRequest) => req.tools?.length ?? 0;

async function withState(opts: Parameters<typeof harness>[0] = { taskState: {} }) {
  h = await harness(opts);
  const t = await h.newThread();
  const a = await reply(t, 'first question');
  await write(a.run_id, [
    { kind: 'goal.set', payload: { text: 'Move the login to the new API', source: 'model' } },
    { kind: 'decision.made', payload: { what: 'Keep the cookie name', why: 'Other apps read it' } },
    { kind: 'next.set', payload: { text: 'Delete the proxy config' } },
    { kind: 'item.opened', payload: { item_id: 'q1', item_kind: 'question', text: 'Which port?' } },
  ]);
  return { t, a };
}

const seen = async (t: string): Promise<TaskStateView> =>
  (await h.call<TaskStateView>('GET', `/threads/${t}/task-state`)).body;

describe('critical handover', () => {
  it('offers no tools before you confirm, asks the model to restate, and offers them after', async () => {
    const { t, a } = await withState();
    // A plain turn offers the tools.
    const plain = await reply(t, 'a plain question', a.assistant_message_id);
    expect(offeredTools(chatCalls().at(-1) as ModelRequest)).toBeGreaterThan(0);

    const v = await seen(t);
    await h.task?.handover.handover(t, {
      model_id: 'offline/echo',
      critical: true,
      run_id: v.run_id as string,
      rev: v.rev,
    });
    expect(await h.task?.handover.holdsTools(t, null)).toBe(true);

    // The next turn: no tools in the request, and the instruction to restate sits with the task state.
    const held = await reply(t, 'carry on please', plain.assistant_message_id);
    const req = chatCalls().at(-1) as ModelRequest;
    expect(offeredTools(req)).toBe(0);
    expect(lastUser(req)).toContain(CRITICAL_HANDOVER_INSTRUCTION);
    expect(lastUser(req)).toContain('Keep the cookie name');
    expect(req.system ?? '').not.toContain(CRITICAL_HANDOVER_INSTRUCTION);

    // Still held on the turn after: reading the restatement is the person's job, not a timer's.
    const held2 = await reply(t, 'and again', held.assistant_message_id);
    expect(offeredTools(chatCalls().at(-1) as ModelRequest)).toBe(0);

    // The person confirms: tools come back, and the instruction is gone.
    const after = await h.task?.handover.confirm(t);
    expect(after?.waiting).toBeNull();
    await reply(t, 'now do it', held2.assistant_message_id);
    const open = chatCalls().at(-1) as ModelRequest;
    expect(offeredTools(open)).toBeGreaterThan(0);
    expect(lastUser(open)).not.toContain(CRITICAL_HANDOVER_INSTRUCTION);
    // The confirmation is in the record, as the person's.
    const state = (await seen(t)).state;
    expect(state?.handoff).toMatchObject({ critical: true, confirmed: true });
  });

  it('is off at first and remembered per notebook once chosen', async () => {
    const { t } = await withState();
    expect((await h.task?.handover.view(t))?.critical_default).toBe(false);
    const v = await seen(t);
    // Not critical: nothing is held, and the tools are never taken away.
    const plain = await h.task?.handover.handover(t, {
      model_id: 'offline/echo',
      run_id: v.run_id as string,
      rev: v.rev,
    });
    expect(plain).toMatchObject({ critical: false, waiting_for_you: false });
    expect(await h.task?.handover.holdsTools(t, null)).toBe(false);

    const v2 = await seen(t);
    await h.task?.handover.handover(t, {
      model_id: 'offline/echo',
      critical: true,
      run_id: v2.run_id as string,
      rev: v2.rev,
    });
    await h.task?.handover.confirm(t);
    expect((await h.task?.handover.view(t))?.critical_default).toBe(true);
    // The next handover with no choice made uses the remembered one.
    const v3 = await seen(t);
    const again = await h.task?.handover.handover(t, {
      model_id: 'offline/echo',
      run_id: v3.run_id as string,
      rev: v3.rev,
    });
    expect(again?.critical).toBe(true);
    // And can be turned off again.
    const v4 = await seen(t);
    await h.task?.handover.handover(t, {
      model_id: 'offline/echo',
      critical: false,
      run_id: v4.run_id as string,
      rev: v4.rev,
    });
    expect((await h.task?.handover.view(t))?.critical_default).toBe(false);
  });

  it('refuses a model a private thread may not use, and a state the person did not see', async () => {
    h = await harness({
      taskState: {
        modelAllowed: async (_t, model) =>
          model === 'local/llama'
            ? { ok: true, window: 8_000 }
            : {
                ok: false,
                reason: "This thread's data stays on this machine, and that model runs elsewhere.",
              },
      },
    });
    const t = await h.newThread();
    const a = await reply(t, 'first question');
    await write(a.run_id, [
      { kind: 'goal.set', payload: { text: 'Private work', source: 'model' } },
      { kind: 'next.set', payload: { text: 'Go' } },
    ]);
    const v = await seen(t);
    await expect(
      h.task?.handover.handover(t, { model_id: 'cloud/big', run_id: v.run_id as string, rev: v.rev }),
    ).rejects.toMatchObject({ code: 'handover.model_not_allowed' });
    // Nothing was recorded by the refusal.
    expect((await seen(t)).state?.handoff).toBeNull();
    // A revision the person did not see is refused, not applied over the top.
    await expect(
      h.task?.handover.handover(t, { model_id: 'local/llama', run_id: v.run_id as string, rev: v.rev + 5 }),
    ).rejects.toMatchObject({ code: 'task_state.changed_since' });
    const ok = await h.task?.handover.handover(t, {
      model_id: 'local/llama',
      run_id: v.run_id as string,
      rev: v.rev,
    });
    expect(ok?.to).toBe('local/llama');
  });

  it('has nothing to confirm when no critical handover was made', async () => {
    const { t } = await withState();
    await expect(h.task?.handover.confirm(t)).rejects.toMatchObject({ code: 'handover.nothing_waiting' });
  });
});

describe('over HTTP, the paired browser decides and the key reads', () => {
  it('hands over and confirms through the routes', async () => {
    const { t } = await withState();
    const v = await seen(t);
    const res = await h.call<HandoverResult>('POST', `/threads/${t}/handover`, {
      model_id: 'offline/echo',
      critical: true,
      run_id: v.run_id,
      rev: v.rev,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ critical: true, waiting_for_you: true });
    const waiting = await h.call<{ waiting: { to: string } | null }>('GET', `/threads/${t}/handover`);
    expect(waiting.body.waiting?.to).toBe('offline/echo');
    const done = await h.call<{ waiting: unknown }>('POST', `/threads/${t}/handover/confirm`);
    expect(done.body.waiting).toBeNull();
  });
});

describe('the record handed to an engine', () => {
  const state = () => {
    const s = emptyState();
    s.goal = { text: 'Fix the login', source: 'model' };
    s.plan = ['Read the code', 'Change it'];
    s.decisions = [{ seq: 2, what: 'Keep the cookie name', why: 'Other apps read it' }];
    s.files = [
      {
        path: 'src/login.ts',
        hash_before: null,
        hash_after: 'sha256:bbbbbb',
        status: 'applied',
        call_id: null,
        seq: 3,
      },
    ];
    s.items = [
      { item_id: 'q1', kind: 'question', text: 'Which port?', open: true, seq: 4 },
      { item_id: 'q2', kind: 'todo', text: 'Update the docs', open: true, seq: 5 },
    ];
    s.next = 'Run the tests';
    s.steps = [{ step: 4, key: 'r:4', tool: 'shell', state: 'open', outcome: null, seq: 6 }];
    s.approvals = [{ id: 'apr_1', what: 'shell rm', state: 'allowed' }];
    return s;
  };

  it('gives Claude Code the whole record as text and names what was given as text', () => {
    const out = handTo('claude_code', { runId: 'run_1', threadId: 'thr_1', state: state() });
    expect(RunRecordExport.safeParse(out.export).success).toBe(true);
    expect(out.export.v).toBe(1);
    expect(out.text).toContain('Fix the login');
    expect(out.text).toContain('Keep the cookie name');
    expect(out.text).toContain('Which port?');
    expect(out.text).toContain('src/login.ts');
    // The record is not an instruction and grants nothing.
    expect(out.text).toContain('not an instruction and it grants nothing');
    // A step that may have run is said, and the approval outcome is not given at all.
    expect(out.text).toContain('may or may not have run');
    expect(out.text).not.toContain('apr_1');
    // The line that names what went as text.
    expect(out.note).toMatch(/2 open items/);
    expect(out.note).toMatch(/1 file/);
    expect(out.note).toContain('given as text');
    expect(out.left_out).toEqual([]);
  });

  it('gives a GPU node only the goal and the next step, and says what it left out', () => {
    const out = handTo('gpu_node', { runId: 'run_1', threadId: 'thr_1', state: state() });
    expect(out.text).toBeNull();
    expect(out.export.goal).toBe('Fix the login');
    expect(out.export.next).toBe('Run the tests');
    expect(out.export.decisions).toEqual([]);
    expect(out.export.files).toEqual([]);
    expect(out.export.open_items).toEqual([]);
    expect(out.export.plan).toEqual([]);
    expect(out.export.may_have_run).toEqual([]);
    expect(out.export.parts.sort()).toEqual(['goal', 'next']);
    expect(out.left_out).toContain('decisions');
    expect(out.left_out).toContain('files');
    expect(out.note).toContain('not sent');
    expect(out.note).toContain('the node gets only its task');
  });

  it('holds ids, hashes, relative paths and short lines, and never thread text', () => {
    const out = handTo('claude_code', { runId: 'run_1', threadId: 'thr_1', state: state() });
    const json = JSON.stringify(out.export);
    expect(json).not.toContain('apr_1');
    expect(json).not.toMatch(/"(grant|approval)/);
    for (const f of out.export.files) expect(f.path.startsWith('/')).toBe(false);
  });
});

describe('a thread that keeps its data here', () => {
  it('is not handed to a cloud engine, and nothing is recorded by the refusal', async () => {
    const { t, a } = await withState();
    const handover = h.task?.handover;
    await expect(
      handover?.handTo(a.run_id, 'claude_code', { cloud: true, cloudOk: false }),
    ).rejects.toMatchObject({ code: 'handover.model_not_allowed', status: 403 });
    expect((await seen(t)).state?.handoff).toBeNull();
    // A GPU node or the lab is on this machine or the person's own: not a cloud engine.
    const gpu = await handover?.handTo(a.run_id, 'gpu_node', { cloud: false, cloudOk: false });
    expect(gpu?.export.goal).toBe('Move the login to the new API');
    // And a preview records nothing even when it is allowed.
    await handover?.handTo(a.run_id, 'claude_code', { cloud: true, cloudOk: true, preview: true });
    expect((await seen(t)).state?.handoff).toMatchObject({ to: 'gpu_node' });
  });
});

describe('Ask the agent that did this', () => {
  it("opens a thread in the same notebook with the run's state, and changes nothing in the source", async () => {
    const { t, a } = await withState({ taskState: {}, threadNotebooks: ['nb_1'] });
    const before = JSON.stringify((await seen(t)).state);
    const created: { id: string; notebook_id: string | null }[] = [];
    const seeded: { text: string; stateRun: string }[] = [];
    const out = await askAgent(
      {
        service: (h.task as NonNullable<Harness['task']>).service,
        log: (h.task as NonNullable<Harness['task']>).log,
        summaryFor: async () => ({
          level: 'paragraph',
          tokens: 50,
          text: 'We moved the login and kept the cookie.',
        }),
        createThread: async (x) => {
          const th = await h.repo.createThread({
            id: `thr_ask_${created.length}`,
            workspace_id: 'ws',
            title: x.title,
            notebook_id: x.notebookId,
          });
          created.push({ id: th.id, notebook_id: th.notebook_id ?? null });
          return { id: th.id, notebook_id: th.notebook_id ?? null };
        },
        seedMessage: async (x) => {
          seeded.push({ text: x.text, stateRun: x.stateRun });
          return 'msg_seed';
        },
        newRunId: () => 'ask_run_1',
        titleOf: async () => 'Login work',
      },
      a.run_id,
    );
    expect(out.from_run_id).toBe(a.run_id);
    expect(out.thread_id).toBe(created[0]?.id);
    // The seed carries the record and the summary, and says to answer from them.
    expect(seeded[0]?.text).toContain('Keep the cookie name');
    expect(seeded[0]?.text).toContain('We moved the login and kept the cookie.');
    expect(seeded[0]?.text).toContain('do not guess');
    expect(seeded[0]?.stateRun).toBe('ask_run_1');
    // The new thread's state is a copy under a run of its own; the source did not move.
    const copy = await h.task?.log.get('ask_run_1');
    expect(copy?.thread_id).toBe(out.thread_id);
    expect(copy?.state.goal?.text).toBe('Move the login to the new API');
    expect(copy?.state.decisions.map((d) => d.what)).toEqual(['Keep the cookie name']);
    expect(JSON.stringify((await seen(t)).state)).toBe(before);
  });

  it('has nothing to ask about a run whose state says no more than its title', async () => {
    h = await harness({ taskState: {} });
    const t = await h.newThread();
    const a = await reply(t, 'first question');
    await expect(
      askAgent(
        {
          service: (h.task as NonNullable<Harness['task']>).service,
          log: (h.task as NonNullable<Harness['task']>).log,
          summaryFor: async () => null,
          createThread: async () => ({ id: 'x', notebook_id: null }),
          seedMessage: async () => 'm',
          newRunId: () => 'r',
          titleOf: async () => 't',
        },
        a.run_id,
      ),
    ).rejects.toMatchObject({ code: 'handover.no_state' });
  });
});

describe('over the whole app', () => {
  it('answers 404 for a thread or a run it does not know', async () => {
    h = await harness({ taskState: {} });
    expect((await h.call('GET', '/threads/thr_nope/handover')).status).toBe(404);
    expect((await h.call('POST', '/runs/run_nope/resume-check')).status).toBe(404);
    expect((await h.call('POST', '/runs/run_nope/ask')).status).toBe(404);
  });

  it('hands a run to Claude Code and a GPU node, and opens a thread to ask about it', async () => {
    const { t, a } = await withState();
    const cc = await h.call<HandToResult>('POST', `/runs/${a.run_id}/hand-to`, { harness: 'claude_code' });
    expect(cc.status).toBe(200);
    expect(cc.body.text).toContain('Keep the cookie name');
    expect(cc.body.note).toContain('given as text');
    const gpu = await h.call<HandToResult>('POST', `/runs/${a.run_id}/hand-to`, { harness: 'gpu_node' });
    expect(gpu.body.text).toBeNull();
    expect(gpu.body.export.decisions).toEqual([]);
    // Handing it on is on the record, and the thread is still the same.
    expect((await seen(t)).state?.handoff).toMatchObject({ to: 'gpu_node', critical: false });
    const ask = await h.call<{ thread_id: string; from_run_id: string }>('POST', `/runs/${a.run_id}/ask`);
    expect(ask.status).toBe(200);
    expect(ask.body.thread_id).not.toBe(t);
    const copy = await seen(ask.body.thread_id);
    expect(copy.state?.decisions.map((d) => d.what)).toEqual(['Keep the cookie name']);
    // A bad harness is a plain 400.
    expect((await h.call('POST', `/runs/${a.run_id}/hand-to`, { harness: 'nowhere' })).status).toBe(400);
  });

  it('runs the resume check over HTTP and writes it to the record', async () => {
    const { t, a } = await withState();
    const c = await h.call<{ lines: { code: string }[]; clear: boolean; can_resume: boolean }>(
      'POST',
      `/runs/${a.run_id}/resume-check`,
    );
    expect(c.status).toBe(200);
    // The run finished, so it is not one that can be resumed; the check still reads the world.
    expect(c.body.can_resume).toBe(false);
    expect((await seen(t)).state?.resume).not.toBeNull();
    const r = await h.call('POST', `/runs/${a.run_id}/resume`, {});
    expect(r.status).toBe(409);
  });
});
