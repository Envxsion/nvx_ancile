/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: the invariants that can fail
 *  Ref      |  spec RL1 (HO2a) · services/core/src/taskstate
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  fold-determinism, write-ahead, reality of "may have
 *           |  run", no authority in state, no privacy widening, a
 *           |  second window refused, and the edge cases of the fold.
 *           |  Memory backend only; the Postgres half is in
 *           |  taskstate.pg.test.ts.
 * ------------------------------------------------------------------
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  AncileError,
  STATE_CAPS,
  STATE_EVENT_FIXTURES,
  type StateEventBody,
  TaskState,
  upcastStateEvent,
} from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { emptyState, foldEvents, openSteps } from '../../src/taskstate/fold';
import { hashContent, relativeToFolder, TaskRecorder } from '../../src/taskstate/recorder';
import { MemoryTaskBackend, type RunStateContext, TaskStateLog } from '../../src/taskstate/store';

const clock = () => {
  let t = Date.UTC(2026, 10, 3, 9, 0, 0);
  return () => {
    t += 1000;
    return new Date(t);
  };
};

function setup() {
  const backend = new MemoryTaskBackend();
  const log = new TaskStateLog(backend, clock());
  const ctxs = new Map<string, RunStateContext>();
  const recorder = new TaskRecorder(log, async (id) => ctxs.get(id) ?? null);
  const run = (id: string, over: Partial<RunStateContext> = {}): RunStateContext => {
    const c: RunStateContext = {
      runId: id,
      threadId: 'thr_1',
      notebookId: null,
      private: false,
      baseRunId: null,
      title: 'Fix the login bug',
      ...over,
    };
    ctxs.set(id, c);
    return c;
  };
  return { backend, log, recorder, run };
}

const stateOf = async (log: TaskStateLog, id: string): Promise<TaskState> => {
  const r = await log.get(id);
  if (!r) throw new Error(`no state for ${id}`);
  return r.state;
};

const fileTouch = (path: string, before: string | null, after: string | null, status = 'applied') => ({
  kind: 'file.touched',
  payload: { path, hash_before: before, hash_after: after, status, call_id: null },
});

describe('fold-determinism', () => {
  it('folds the same log to the same state twice, and the cache equals a rebuild', async () => {
    const { log, run } = setup();
    const c = run('run_1');
    await log.append(c, { kind: 'goal.set', payload: { text: 'Fix login', source: 'model' } });
    await log.append(c, {
      kind: 'decision.made',
      payload: { what: 'Keep the cookie', why: 'Other apps read it' },
    });
    await log.append(c, fileTouch('src/a.ts', 'sha256:aaaaaa', 'sha256:bbbbbb'));
    await log.append(c, {
      kind: 'item.opened',
      payload: { item_id: 'q1', item_kind: 'question', text: 'Which port?' },
    });
    await log.append(c, { kind: 'next.set', payload: { text: 'Run the tests' } });
    const events = await log.events('run_1');
    const a = foldEvents(null, events);
    const b = foldEvents(null, [...events].reverse());
    expect(a).toEqual(b);
    expect((await log.get('run_1'))?.state).toEqual(a);
    expect(await log.rebuild('run_1')).toEqual(a);
    expect(TaskState.safeParse(a).success).toBe(true);
  });

  it('folds each version’s fixture log after reading it through its upcaster', () => {
    for (const f of STATE_EVENT_FIXTURES) {
      const events = f.events.map((e, i) => {
        const up = upcastStateEvent({ v: f.v, body: { kind: e.kind, payload: e.payload } });
        return { seq: i + 1, body: up?.body as StateEventBody };
      });
      expect(foldEvents(null, events)).toEqual(foldEvents(null, events));
      const s = foldEvents(null, events);
      expect(s.goal?.text).toBe('Fix the login bug');
      expect(s.files[0]?.path).toBe('src/login.ts');
      expect(openSteps(s)).toEqual([]);
    }
  });

  it('a run starts from the run before it, and numbering carries on', async () => {
    const { log, run } = setup();
    const a = run('run_a');
    await log.append(a, { kind: 'decision.made', payload: { what: 'Use Postgres', why: 'Already there' } });
    await log.append(a, fileTouch('db/schema.sql', 'sha256:111111', 'sha256:222222'));
    const b = run('run_b', { baseRunId: 'run_a' });
    const r = await log.append(b, { kind: 'next.set', payload: { text: 'Migrate' } });
    const row = await log.get('run_b');
    expect(row?.state.decisions).toHaveLength(1);
    expect(row?.state.files).toHaveLength(1);
    expect(r.seq).toBeGreaterThan((await log.get('run_a'))?.last_seq ?? 99);
    expect(await log.rebuild('run_b')).toEqual(row?.state);
  });
});

describe('the goal', () => {
  it('is the thread title, marked, until the first refresh', async () => {
    const { log, run } = setup();
    await log.append(run('run_1'), { kind: 'next.set', payload: { text: 'Look at the bug' } });
    expect((await log.get('run_1'))?.state.goal).toEqual({ text: 'Fix the login bug', source: 'title' });
  });
  it('is replaced by a refresh, and a refresh never replaces what the person wrote', async () => {
    const { log, run } = setup();
    const c = run('run_1');
    await log.append(c, { kind: 'goal.set', payload: { text: 'Make login work offline', source: 'model' } });
    expect((await log.get('run_1'))?.state.goal?.source).toBe('model');
    await log.append(c, {
      kind: 'goal.set',
      payload: { text: 'Ship login by Friday', source: 'person', trust: 'person' },
      trust: 'person',
    });
    await log.append(c, { kind: 'goal.set', payload: { text: 'Something else', source: 'model' } });
    expect((await log.get('run_1'))?.state.goal).toEqual({
      text: 'Ship login by Friday',
      source: 'person',
      trust: 'person',
    });
  });
  it('has no goal line when the thread has no title and nothing was said', async () => {
    const { log, run } = setup();
    await log.append(run('run_1', { title: '' }), { kind: 'next.set', payload: { text: 'x' } });
    expect((await log.get('run_1'))?.state.goal).toBeNull();
  });
});

describe('files: reality is recorded as it happened', () => {
  it('keeps what the file was before the run first changed it', async () => {
    const { log, run } = setup();
    const c = run('run_1');
    await log.append(c, fileTouch('src/a.ts', 'sha256:origin', 'sha256:first'));
    await log.append(c, fileTouch('src/a.ts', 'sha256:first', 'sha256:second'));
    const f = (await log.get('run_1'))?.state.files;
    expect(f).toHaveLength(1);
    expect(f?.[0]).toMatchObject({
      hash_before: 'sha256:origin',
      hash_after: 'sha256:second',
      status: 'applied',
    });
  });
  it('shows a declined or proposed edit as such, and a revert as reverted', async () => {
    const { log, run } = setup();
    const c = run('run_1');
    await log.append(c, fileTouch('a.ts', 'sha256:aaaaaa', null, 'proposed'));
    await log.append(c, fileTouch('b.ts', 'sha256:bbbbbb', null, 'declined'));
    await log.append(c, fileTouch('c.ts', 'sha256:cccccc', 'sha256:dddddd', 'applied'));
    await log.append(c, fileTouch('c.ts', 'sha256:dddddd', 'sha256:cccccc', 'reverted'));
    const by = Object.fromEntries(
      ((await log.get('run_1'))?.state.files ?? []).map((f) => [f.path, f.status]),
    );
    expect(by).toEqual({ 'a.ts': 'proposed', 'b.ts': 'declined', 'c.ts': 'reverted' });
  });
  it('turns an absolute or outside path into nothing recorded, and a hash helper never stores bytes', async () => {
    const { log, run } = setup();
    await expect(
      log.append(run('run_1'), fileTouch('/etc/passwd', null, 'sha256:aaaaaa')),
    ).rejects.toMatchObject({
      code: 'run_state.invalid_event',
    });
    expect(await log.events('run_1')).toEqual([]);
    expect(hashContent('hello')).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(relativeToFolder('C:\\Work\\proj', 'C:\\Work\\proj\\src\\a.ts')).toBe('src/a.ts');
    expect(relativeToFolder('/work/proj', '/work/other/a.ts')).toBeNull();
    expect(relativeToFolder('/work/proj', '/work/proj/../x.ts')).toBeNull();
  });
});

describe('approvals and open items', () => {
  it('turns a cancelled approval into an open item, and a later decision closes it', async () => {
    const { log, run } = setup();
    const c = run('run_1');
    await log.append(c, { kind: 'approval.opened', payload: { id: 'apr_1', what: 'Write src/a.ts' } });
    await log.append(c, { kind: 'approval.settled', payload: { id: 'apr_1', outcome: 'cancelled' } });
    let s = (await log.get('run_1'))?.state as TaskState;
    expect(s.items.filter((i) => i.open).map((i) => i.text)).toEqual(['Write src/a.ts was cancelled']);
    await log.append(c, { kind: 'approval.settled', payload: { id: 'apr_1', outcome: 'allowed' } });
    s = (await log.get('run_1'))?.state as TaskState;
    expect(s.items.filter((i) => i.open)).toEqual([]);
    expect(s.approvals[0]?.state).toBe('allowed');
  });
  it('syncs approvals from approval_records once, however often it is called', async () => {
    const { log, recorder, run } = setup();
    run('run_1');
    const recs = [
      { approvalId: 'apr_1', decision: 'approved', what: 'write_file src/a.ts' },
      { approvalId: 'apr_2', decision: 'cancelled', what: 'run_shell' },
      { approvalId: 'apr_3', decision: 'unknown-word', what: 'x' },
    ];
    // Two approvals opened and settled, and the one you allowed is also a decision you made.
    expect(await recorder.syncApprovals('run_1', recs)).toBe(5);
    expect(await recorder.syncApprovals('run_1', recs)).toBe(0);
    const s = (await log.get('run_1'))?.state as TaskState;
    expect(s.approvals.map((a) => [a.id, a.state])).toEqual([
      ['apr_1', 'allowed'],
      ['apr_2', 'cancelled'],
    ]);
    expect(s.decisions.map((d) => d.what)).toEqual(['Approved: write_file src/a.ts']);
  });
  it('caps closed items and decisions, oldest first, and says how many fell off; open items stay', () => {
    let s = emptyState();
    let seq = 0;
    const ap = (body: StateEventBody) => {
      s = foldEvents(s, [{ seq: ++seq, body }]);
    };
    ap({ kind: 'item.opened', payload: { item_id: 'keep', item_kind: 'todo', text: 'Still open' } });
    for (let i = 0; i < STATE_CAPS.closed_items + 5; i++) {
      ap({ kind: 'item.opened', payload: { item_id: `i${i}`, item_kind: 'todo', text: `t${i}` } });
      ap({ kind: 'item.closed', payload: { item_id: `i${i}` } });
    }
    for (let i = 0; i < STATE_CAPS.decisions + 3; i++)
      ap({ kind: 'decision.made', payload: { what: `d${i}`, why: 'r' } });
    expect(s.items.filter((i) => !i.open)).toHaveLength(STATE_CAPS.closed_items);
    expect(s.items.some((i) => i.item_id === 'keep' && i.open)).toBe(true);
    expect(s.folded.closed_items).toBe(5);
    expect(s.decisions).toHaveLength(STATE_CAPS.decisions);
    expect(s.folded.decisions).toBe(3);
    expect(s.decisions[0]?.what).toBe('d3');
  });
});

describe('write-ahead', () => {
  it('has the starting mark durable before the effect runs, and settles after', async () => {
    const { log, recorder, run } = setup();
    run('run_1');
    let seenInside: string[] = [];
    const r = await recorder.step('run_1', { step: 1, key: 'run_1:1', tool: 'write_file' }, async () => {
      seenInside = (await log.events('run_1')).map((e) => e.body.kind);
      return 42;
    });
    expect(r).toEqual({ status: 'ran', value: 42 });
    expect(seenInside).toContain('step.starting');
    expect(seenInside).not.toContain('step.settled');
    const s = (await log.get('run_1'))?.state as TaskState;
    expect(s.steps[0]).toMatchObject({ key: 'run_1:1', state: 'settled', outcome: 'ok' });
  });

  it('after a crash between start and effect settling, the step may have run and is not run again', async () => {
    const { backend, log, recorder, run } = setup();
    run('run_1');
    let effects = 0;
    // The crash: the process dies inside the effect, so "settled" is never written.
    const real = backend.withRun.bind(backend);
    let dead = false;
    backend.withRun = (async (id: string, fn: never) => {
      if (dead) throw new Error('process died');
      return real(id, fn);
    }) as typeof backend.withRun;
    await expect(
      recorder.step('run_1', { step: 2, key: 'run_1:2', tool: 'shell' }, async () => {
        effects++;
        dead = true;
        return 'x';
      }),
    ).rejects.toThrow('process died');
    backend.withRun = real as typeof backend.withRun;
    const s = (await log.get('run_1'))?.state as TaskState;
    expect(openSteps(s).map((x) => x.key)).toEqual(['run_1:2']);
    expect((await recorder.mayHaveRun('run_1')).map((x) => x.key)).toEqual(['run_1:2']);
    // A resume asks instead of running it again.
    const again = await recorder.step('run_1', { step: 2, key: 'run_1:2', tool: 'shell' }, async () => {
      effects++;
      return 'again';
    });
    expect(again.status).toBe('may_have_run');
    expect(effects).toBe(1);
  });

  it('does not run the effect when the starting mark cannot be written', async () => {
    const { backend, recorder, run } = setup();
    run('run_1');
    backend.withRun = (async () => {
      throw new Error('disk full');
    }) as typeof backend.withRun;
    let ran = false;
    await expect(
      recorder.step('run_1', { step: 1, key: 'k', tool: null }, async () => {
        ran = true;
      }),
    ).rejects.toThrow('disk full');
    expect(ran).toBe(false);
  });

  it('replays a step that settled, and marks a failed effect failed (and may be tried again)', async () => {
    const { log, recorder, run } = setup();
    run('run_1');
    let n = 0;
    const eff = async () => ++n;
    await recorder.step('run_1', { step: 1, key: 'k1' }, eff);
    expect((await recorder.step('run_1', { step: 1, key: 'k1' }, eff)).status).toBe('replayed');
    expect(n).toBe(1);
    await expect(
      recorder.step('run_1', { step: 2, key: 'k2' }, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect((await stateOf(log, 'run_1')).steps.find((x) => x.key === 'k2')).toMatchObject({
      state: 'settled',
      outcome: 'failed',
    });
    expect((await recorder.step('run_1', { step: 2, key: 'k2' }, eff)).status).toBe('ran');
  });

  it('never throws into a run from a mirror, and says so to the fault hook', async () => {
    const { backend, log } = setup();
    const faults: string[] = [];
    const rec = new TaskRecorder(
      log,
      async () => null,
      (id) => faults.push(id),
    );
    expect(await rec.mirrorStepStarting('run_x', 1, 'k', 'tool')).toBe(false);
    backend.withRun = (async () => {
      throw new Error('down');
    }) as typeof backend.withRun;
    const rec2 = new TaskRecorder(
      log,
      async () => ({ runId: 'r', threadId: 't', notebookId: null, private: false, baseRunId: null }),
      (id) => faults.push(id),
    );
    expect(await rec2.mirrorSource('r', 's', null)).toBe(false);
    expect(faults).toEqual(['run_x', 'r']);
  });
});

describe('a second window', () => {
  it('is refused with both versions when the revision moved', async () => {
    const { log, run } = setup();
    const c = run('run_1');
    const first = await log.append(c, { kind: 'next.set', payload: { text: 'a' } });
    await log.append(c, { kind: 'next.set', payload: { text: 'b' } }); // the other window
    const err = await log
      .append(c, { kind: 'next.set', payload: { text: 'mine' }, expectedRev: first.rev })
      .catch((e) => e);
    expect(err).toBeInstanceOf(AncileError);
    expect(err).toMatchObject({ code: 'task_state.changed_since', status: 409 });
    expect(err.context.state.next).toBe('b');
    expect((await stateOf(log, 'run_1')).next).toBe('b');
  });
});

describe('extensions', () => {
  it('refuses an undeclared field and records nothing', async () => {
    const { log, run } = setup();
    await expect(
      log.append(run('run_1'), { kind: 'ext:acme/plan', payload: { anything: 1 } }),
    ).rejects.toMatchObject({ code: 'run_state.undeclared_field' });
    expect(await log.events('run_1')).toEqual([]);
    expect(await log.get('run_1')).toBeNull();
  });
});

describe('no-privacy-widening on read', () => {
  it('hands a thread’s state only to a reader at least as private, in the same notebook', async () => {
    const { log, run } = setup();
    await log.append(run('run_p', { threadId: 'thr_p', notebookId: 'nb_a', private: true }), {
      kind: 'next.set',
      payload: { text: 'secret plan' },
    });
    await log.append(run('run_n', { threadId: 'thr_n', notebookId: 'nb_a' }), {
      kind: 'next.set',
      payload: { text: 'notebook plan' },
    });
    const open = { level: 'workspace', notebook_id: null } as const;
    const nbA = { level: 'notebook', notebook_id: 'nb_a' } as const;
    const nbB = { level: 'notebook', notebook_id: 'nb_b' } as const;
    const privA = { level: 'private', notebook_id: 'nb_a' } as const;
    expect(await log.forThread(open, 'thr_p')).toBeNull();
    expect(await log.forThread(nbA, 'thr_p')).toBeNull();
    expect(await log.forThread(privA, 'thr_p')).not.toBeNull();
    expect(await log.forThread(open, 'thr_n')).toBeNull();
    expect(await log.forThread(nbB, 'thr_n')).toBeNull();
    expect(await log.forThread(nbA, 'thr_n')).not.toBeNull();
    expect(await log.forThread(privA, 'thr_none')).toBeNull();
  });
});

describe('no-authority-in-state', () => {
  it('records an approval as an outcome only: no grant, pattern or scope can be in the state', async () => {
    const { log, recorder, run } = setup();
    run('run_1');
    await recorder.syncApprovals('run_1', [
      { approvalId: 'apr_1', decision: 'approved', what: 'write_file a.ts' },
    ]);
    const json = JSON.stringify((await log.get('run_1'))?.state);
    expect(json).not.toMatch(/grant|pattern|scope|permission/i);
    expect(Object.keys(TaskState.shape)).not.toContain('grants');
  });
  it('the task-state code imports nothing that decides permission (Resume goes back through permissions/decide)', () => {
    const dir = fileURLToPath(new URL('../../src/taskstate/', import.meta.url));
    for (const f of ['fold.ts', 'store.ts', 'recorder.ts']) {
      const src = readFileSync(`${dir}${f}`, 'utf8');
      expect(src, f).not.toMatch(/from '\.\.\/permissions/);
      expect(src, f).not.toMatch(/decide\(/);
    }
  });
});
