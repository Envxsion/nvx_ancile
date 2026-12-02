/**
 * ------------------------------------------------------------------
 *  Title    |  Automation output
 *  Ref      |  ROADMAP AU1 Â· services/core/src/automations/userJobs.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Where an automation's answer goes (a new thread, one
 *           |  thread, a note), "Only tell me if it changed", and the
 *           |  four edge cases: a shared thread that has grown long, a
 *           |  target that was deleted, an approval still waiting from
 *           |  the last run, and a private notebook.
 *  How      |  Real in-memory thread and run stores with a fake model:
 *           |  `answer` is what the model says next, and the fake
 *           |  `finish` writes it and completes the run, so no model,
 *           |  network or clock is used.
 * ------------------------------------------------------------------
 */
import type { RunStatus } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { AutomationRunner, MemoryAutomationStore } from '../../src/automations/runner';
import { awaitAnswer, fingerprint, userJobs } from '../../src/automations/userJobs';
import { MemoryRunStore } from '../../src/runs/store';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { testOwnerAction } from '../support/ownerAction';

const START = '2026-10-08T09:00:10+11:00';
/**
 * The date in a title is the computer's own: 8 Oct where the clock is Melbourne's, 7 Oct on a runner set to UTC.
 * The test says which, instead of assuming where it runs.
 */
const TODAY = new Date(START).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

function rig(opts: { notebooks?: Record<string, string>; threadExists?: boolean } = {}) {
  let now = new Date(START);
  const repo = new MemoryThreadRepo();
  const runs = new MemoryRunStore();
  const notes: { notebook_id: string; title: string; content_md: string }[] = [];
  const answers: { text: string; status?: RunStatus }[] = [];
  const notebooks: Record<string, string> = opts.notebooks ?? {};
  const store = new MemoryAutomationStore();
  const handlers = userJobs({
    turn: { repo, runs, worker: { kick() {} }, registry: {} as never },
    workspaceId: 'wsp_test',
    notebookTitle: async (id) => notebooks[id] ?? null,
    now: () => now,
    // The fake model: writes the next answer and completes the run (or leaves it waiting).
    finish: async (started) => {
      const next = answers.shift() ?? { text: 'Nothing to report.' };
      const status = next.status ?? 'succeeded';
      await repo.updateMessage(started.assistant_message_id, {
        parts: [{ type: 'text', text: next.text }],
        status: 'complete',
      });
      const run = runs.runs.get(started.run_id);
      if (run) run.status = status;
      return { status, text: next.text };
    },
    addNote: async (n) => {
      notes.push(n);
      return { id: `not_${notes.length}` };
    },
  });
  const runner = new AutomationRunner({}, {}, store, () => now, {
    userHandlers: handlers,
    zone: 'Australia/Melbourne',
  });
  const make = (config: Record<string, unknown>) =>
    runner.create(
      {
        kind: 'ask_model',
        title: 'Morning brief',
        cron: '0 9 * * *',
        config: { prompt: 'What changed?', notebook_id: null, model: null, ...config },
        enabled: true,
      },
      testOwnerAction(),
    );
  const run = async (id: string) => {
    await runner.runNow(id);
    return (await runner.views()).find((v) => v.id === id);
  };
  const threads = async () => repo.listThreads('wsp_test', { archived: 'all' } as never).catch(() => []);
  const allThreads = () => [...repo.threads.values()].filter((t) => !t.deleted_at);
  return {
    repo,
    runs,
    notes,
    answers,
    notebooks,
    store,
    runner,
    make,
    run,
    threads,
    allThreads,
    advance: (d: Date) => (now = d),
  };
}

describe('Output: a new thread each time (today)', () => {
  it('opens a new thread for every run and does not wait for the answer', async () => {
    const r = rig();
    const a = await r.make({});
    await r.run(a.id);
    for (const run of r.runs.runs.values()) run.status = 'succeeded';
    await r.run(a.id);
    expect(r.allThreads()).toHaveLength(2);
    expect(r.allThreads().map((t) => t.title)).toEqual([
      `Morning brief, ${TODAY}`,
      `Morning brief, ${TODAY}`,
    ]);
  });
});

describe('Output: add to one thread', () => {
  it('adds every run to the same thread, continuing from where it stopped', async () => {
    const r = rig();
    const a = await r.make({ output: { kind: 'one_thread', thread_id: null } });
    const first = await r.run(a.id);
    // The first run's answer finishes before the next run.
    for (const run of r.runs.runs.values()) run.status = 'succeeded';
    const second = await r.run(a.id);
    expect(r.allThreads()).toHaveLength(1);
    const thread = r.allThreads()[0];
    expect(first?.last_detail).toContain('Added to "Morning brief"');
    expect(second?.last_href).toBe(`/t/${thread?.id}`);
    const users = [...r.repo.msgs.values()].filter((m) => m.role === 'user');
    expect(users).toHaveLength(2);
    // The second prompt hangs from the first answer, so the thread reads as one conversation.
    const firstAnswer = [...r.repo.msgs.values()].find((m) => m.role === 'assistant');
    expect(users[1]?.parent_id).toBe(firstAnswer?.id);
    // The thread is remembered in the automation, so you can see where it goes.
    const row = (await r.store.list()).find((x) => x.id === a.id);
    expect(row?.config.output).toEqual({ kind: 'one_thread', thread_id: thread?.id });
    expect(row?.state.thread_id).toBe(thread?.id);
  });

  it('keeps adding to a thread that has grown very long, which compacts as any thread does', async () => {
    const r = rig();
    const a = await r.make({ output: { kind: 'one_thread', thread_id: null } });
    await r.run(a.id);
    const thread = r.allThreads()[0];
    // 120 earlier exchanges: the turn that follows is built the usual way and compacts its own context.
    let parent: string | null = thread?.active_head_id ?? null;
    for (let i = 0; i < 240; i++) {
      const id = `msg_long_${i}`;
      await r.repo.insertMessage({
        id,
        thread_id: thread?.id ?? '',
        parent_id: parent,
        role: i % 2 ? 'assistant' : 'user',
        parts: [{ type: 'text', text: `earlier ${i} `.repeat(40) }],
        status: 'complete',
        trace_id: 'trc_x',
      });
      parent = id;
    }
    await r.repo.patchThread(thread?.id ?? '', { active_head_id: parent ?? '' });
    for (const run of r.runs.runs.values()) run.status = 'succeeded';
    const v = await r.run(a.id);
    expect(v?.last_status).toBe('succeeded');
    expect(r.allThreads()).toHaveLength(1);
    const newest = [...r.repo.msgs.values()].filter((m) => m.role === 'user').at(-1);
    expect(newest?.parent_id).toBe(parent);
  });

  it('says so and starts a new thread when the one it adds to was deleted, and keeps using the new one', async () => {
    const r = rig();
    const a = await r.make({ output: { kind: 'one_thread', thread_id: null } });
    await r.run(a.id);
    const gone = r.allThreads()[0];
    await r.repo.deleteThread(gone?.id ?? '');
    for (const run of r.runs.runs.values()) run.status = 'succeeded';
    const v = await r.run(a.id);
    expect(v?.last_status).toBe('succeeded');
    expect(v?.last_detail).toContain('The thread it adds to is gone, so this run started a new one.');
    const live = r.allThreads();
    expect(live).toHaveLength(1);
    expect(live[0]?.id).not.toBe(gone?.id);
    for (const run of r.runs.runs.values()) run.status = 'succeeded';
    const again = await r.run(a.id);
    expect(again?.last_detail).not.toContain('is gone');
    expect(r.allThreads()).toHaveLength(1);
  });

  it('waits, and says so, when someone is replying in the shared thread', async () => {
    const r = rig();
    const a = await r.make({ output: { kind: 'one_thread', thread_id: null } });
    await r.run(a.id);
    const thread = r.allThreads()[0];
    // The first run is done, but a person's own reply is in progress in the same thread.
    for (const run of r.runs.runs.values()) run.status = 'succeeded';
    await r.runs.create({
      id: 'run_person',
      kind: 'chat_turn',
      traceId: 'trc_p',
      threadId: thread?.id ?? null,
      messageId: null,
      checkpoint: {},
    });
    const v = await r.run(a.id);
    expect(v?.last_status).toBe('skipped');
    expect(v?.last_detail).toContain('A reply is in progress');
    expect([...r.repo.msgs.values()].filter((m) => m.role === 'user')).toHaveLength(1);
  });
});

describe('Output: a note in a notebook', () => {
  it('files the answer as a note and leaves an archived working thread', async () => {
    const r = rig({ notebooks: { nbk_pumps: 'Pumps' } });
    r.answers.push({ text: 'Pump 3 was replaced.' });
    const a = await r.make({ output: { kind: 'notebook_note', notebook_id: 'nbk_pumps' } });
    const v = await r.run(a.id);
    expect(r.notes).toEqual([
      { notebook_id: 'nbk_pumps', title: `Morning brief, ${TODAY}`, content_md: 'Pump 3 was replaced.' },
    ]);
    expect(v?.last_detail).toBe(`Added the note "Morning brief, ${TODAY}" to Pumps.`);
    expect(v?.last_href).toBe('/n/nbk_pumps');
    expect(r.allThreads()[0]?.archived_at).not.toBeNull();
  });

  it('runs inside the notebook that holds the note, so a private notebook keeps its limits', async () => {
    const r = rig({ notebooks: { nbk_private: 'Clients' } });
    r.answers.push({ text: 'Summary.' });
    // Grounded in another notebook by the automation's own setting: the note's notebook wins.
    const a = await r.make({
      notebook_id: 'nbk_public',
      output: { kind: 'notebook_note', notebook_id: 'nbk_private' },
    });
    r.notebooks.nbk_public = 'Public';
    await r.run(a.id);
    expect(r.allThreads()).toHaveLength(1);
    expect(r.allThreads()[0]?.notebook_id).toBe('nbk_private');
  });

  it('says so and answers in a new thread when the notebook was deleted', async () => {
    const r = rig({ notebooks: {} });
    const a = await r.make({ output: { kind: 'notebook_note', notebook_id: 'nbk_gone' } });
    const v = await r.run(a.id);
    expect(v?.last_status).toBe('succeeded');
    expect(v?.last_detail).toContain('The notebook it writes to is gone, so the answer is in a new thread.');
    expect(r.notes).toHaveLength(0);
    expect(r.allThreads()).toHaveLength(1);
    expect(r.allThreads()[0]?.archived_at ?? null).toBeNull();
  });
});

describe('Only tell me if it changed', () => {
  it('reports the first answer, stays quiet for the same one, and reports a different one', async () => {
    const r = rig();
    const a = await r.make({ only_if_changed: true });
    r.answers.push(
      { text: 'Two sources changed.' },
      { text: 'two   sources CHANGED.' },
      { text: 'Three sources changed.' },
    );
    const first = await r.run(a.id);
    expect(first?.last_detail).toContain('It changed.');
    expect(r.allThreads()).toHaveLength(1);

    const same = await r.run(a.id);
    expect(same?.last_status).toBe('succeeded');
    expect(same?.last_detail).toBe('Nothing changed since the last run, so nothing was added.');
    expect(same?.last_href).toBeNull();
    // The run's own thread was taken back: still one thread, from the first run.
    expect(r.allThreads()).toHaveLength(1);

    const changed = await r.run(a.id);
    expect(changed?.last_detail).toContain('It changed.');
    expect(r.allThreads()).toHaveLength(2);
    const row = (await r.store.list()).find((x) => x.id === a.id);
    expect(row?.state.last_hash).toBe(fingerprint('Three sources changed.'));
  });

  it('takes back what an unchanged run wrote in a shared thread, and puts the thread back where it was', async () => {
    const r = rig();
    const a = await r.make({ only_if_changed: true, output: { kind: 'one_thread', thread_id: null } });
    r.answers.push({ text: 'Same.' }, { text: 'Same.' });
    await r.run(a.id);
    const thread = r.allThreads()[0];
    const headAfterFirst = (await r.repo.getThread(thread?.id ?? ''))?.active_head_id;
    const live = () => [...r.repo.msgs.values()].filter((m) => !m.deleted_at).length;
    const before = live();
    const same = await r.run(a.id);
    expect(same?.last_detail).toContain('Nothing changed');
    expect(live()).toBe(before);
    expect((await r.repo.getThread(thread?.id ?? ''))?.active_head_id).toBe(headAfterFirst);
  });

  it('compares nothing for an automation that does not ask for it', async () => {
    const r = rig();
    const a = await r.make({});
    r.answers.push({ text: 'Same.' }, { text: 'Same.' });
    await r.run(a.id);
    for (const run of r.runs.runs.values()) run.status = 'succeeded';
    await r.run(a.id);
    expect(r.allThreads()).toHaveLength(2);
  });

  it('fingerprints ignore spacing and capitals only', () => {
    expect(fingerprint(' A  b\nc ')).toBe(fingerprint('a b c'));
    expect(fingerprint('a b c')).not.toBe(fingerprint('a b d'));
  });
});

describe('an approval still waiting from the last run', () => {
  it('makes the next run wait and say so, and never stacks another beside it', async () => {
    const r = rig();
    const a = await r.make({ only_if_changed: true });
    r.answers.push({ text: 'Wants to write a file.', status: 'waiting_approval' }, { text: 'Fine.' });
    const first = await r.run(a.id);
    expect(first?.last_detail).toContain(
      `Waiting for your approval in "Morning brief, ${TODAY}". The next run waits for it.`,
    );
    const threadsAfterFirst = r.allThreads().length;

    const second = await r.run(a.id);
    expect(second?.last_status).toBe('skipped');
    expect(second?.last_detail).toContain('still waiting for your approval');
    expect(second?.last_detail).toContain('This run did not start');
    expect(r.allThreads()).toHaveLength(threadsAfterFirst);
    expect(r.answers).toHaveLength(1); // the model was not asked

    // Answered: the run finishes, and the next run starts as usual.
    for (const run of r.runs.runs.values()) run.status = 'succeeded';
    const third = await r.run(a.id);
    expect(third?.last_status).toBe('succeeded');
    expect(r.answers).toHaveLength(0);
  });

  it('also holds when the run was not awaited (a plain new thread each time)', async () => {
    const r = rig();
    const a = await r.make({});
    await r.run(a.id);
    const only = [...r.runs.runs.values()][0];
    if (only) only.status = 'waiting_approval';
    const second = await r.run(a.id);
    expect(second?.last_status).toBe('skipped');
    expect(second?.last_detail).toContain('waiting for your approval');
    expect(r.allThreads()).toHaveLength(1);
    if (only) only.status = 'running';
    const third = await r.run(a.id);
    expect(third?.last_detail).toContain('still going');
  });
});

describe('waiting for an answer', () => {
  async function started() {
    const repo = new MemoryThreadRepo();
    const runs = new MemoryRunStore();
    const thread = await repo.createThread({ id: 'thr_w', workspace_id: 'wsp_test', title: 'T' });
    await repo.insertMessage({
      id: 'msg_a',
      thread_id: thread.id,
      parent_id: null,
      role: 'assistant',
      parts: [{ type: 'text', text: 'The answer.' }],
      status: 'complete',
      trace_id: 'trc_w',
    });
    await runs.create({
      id: 'run_w',
      kind: 'chat_turn',
      traceId: 'trc_w',
      threadId: thread.id,
      messageId: 'msg_a',
      checkpoint: {},
    });
    const s = { run_id: 'run_w', user_message_id: 'msg_u', assistant_message_id: 'msg_a', stream_url: '' };
    return { repo, runs, s };
  }

  it('reads the answer once the run is done, polling without a real clock', async () => {
    const { repo, runs, s } = await started();
    let polls = 0;
    const finish = awaitAnswer(
      { repo, runs },
      {
        pollMs: 1_000,
        sleep: async () => {
          polls++;
          if (polls === 2) {
            const r = runs.runs.get('run_w');
            if (r) r.status = 'succeeded';
          }
        },
      },
    );
    expect(await finish(s, new AbortController().signal)).toEqual({
      status: 'succeeded',
      text: 'The answer.',
    });
    expect(polls).toBe(2);
  });

  it('stops at an approval straight away', async () => {
    const { repo, runs, s } = await started();
    const r = runs.runs.get('run_w');
    if (r) r.status = 'waiting_approval';
    const finish = awaitAnswer(
      { repo, runs },
      {
        sleep: async () => {
          throw new Error('should not wait');
        },
      },
    );
    expect((await finish(s, new AbortController().signal)).status).toBe('waiting_approval');
  });

  it('gives up waiting after its limit, so one slow answer does not hold up the other jobs', async () => {
    const { repo, runs, s } = await started();
    let slept = 0;
    const finish = awaitAnswer(
      { repo, runs },
      {
        pollMs: 1_000,
        maxWaitMs: 5_000,
        sleep: async (ms) => {
          slept += ms;
        },
      },
    );
    expect((await finish(s, new AbortController().signal)).status).toBe('running');
    expect(slept).toBe(5_000);
  });
});
