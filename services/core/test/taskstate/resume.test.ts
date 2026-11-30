/**
 * ------------------------------------------------------------------
 *  Title    |  The resume check
 *  Ref      |  spec RL1 (3.8, 7, 8) · services/core/src/taskstate/resume.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  no-authority-in-state: Resume puts every step that would
 *           |  run again through the gate on its real arguments, and a
 *           |  grant or approval in the record never skips it.
 *           |  reality-wins: each mismatch is a line that says what to
 *           |  do, and nothing in the record or on disk is patched.
 *           |  GR14: a run interrupted after it caused something is
 *           |  never retried without the person, and the person's
 *           |  review is the resume check.
 * ------------------------------------------------------------------
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ResumeCheck } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { DecisionResult } from '../../src/permissions/decide';
import type { GateRequest } from '../../src/permissions/gate';
import type { RunHandler } from '../../src/runs/engine';
import { sweep } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { RunWorker } from '../../src/runs/worker';
import { hashContent } from '../../src/taskstate/recorder';
import {
  makeStepRegater,
  type ResumeDeps,
  type ResumeRun,
  ResumeService,
  type ResumeStepRecord,
} from '../../src/taskstate/resume';
import { MemoryTaskBackend, type RunStateContext, TaskStateLog } from '../../src/taskstate/store';

let dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
  dirs = [];
});
const tmp = async () => {
  const d = await mkdtemp(join(tmpdir(), 'ancile-resume-'));
  dirs.push(d);
  return d;
};

const CTX: RunStateContext = {
  runId: 'run_1',
  threadId: 'thr_1',
  notebookId: 'nb_1',
  private: false,
  baseRunId: null,
  title: 'Fix the login',
};
const RUN: ResumeRun = {
  id: 'run_1',
  status: 'interrupted',
  kind: 'chat_turn',
  threadId: 'thr_1',
  traceId: 't'.repeat(32),
};

type Ev = { kind: string; payload: unknown };
const FOLDER = 'C:/work/app';

async function build(o: {
  events?: Ev[];
  run?: Partial<ResumeRun>;
  deps?: Partial<ResumeDeps>;
  steps?: ResumeStepRecord[];
}) {
  const log = new TaskStateLog(new MemoryTaskBackend());
  for (const e of o.events ?? []) await log.append(CTX, e);
  const deps: ResumeDeps = {
    log,
    run: async () => ({ ...RUN, ...o.run }),
    context: async () => CTX,
    otherLiveRuns: async () => 0,
    openApprovals: async () => 0,
    folderNow: async () => ({ path: FOLDER, ready: true, git_root: null }),
    notebookOf: async () => 'nb_1',
    engineVersion: async () => undefined,
    roots: async () => [],
    readFile: async () => null,
    noteHead: async () => null,
    modelsMissing: async () => [],
    steps: async () => o.steps ?? [],
    regate: async () => ({ outcome: 'allow', reason: null }),
    retry: async () => true,
    ...o.deps,
  };
  return { log, svc: new ResumeService(deps), deps };
}

const env = (
  extra: Partial<{ folder: string | null; version: string | null; models: string[] }> = {},
): Ev => ({
  kind: 'env.recorded',
  payload: {
    folder_path: extra.folder === undefined ? FOLDER : extra.folder,
    git_root: null,
    engine: 'claude_code',
    engine_version: extra.version === undefined ? '2.1.0' : extra.version,
    models: extra.models ?? ['claude-haiku'],
  },
});
const goal: Ev = { kind: 'goal.set', payload: { text: 'Fix the login', source: 'model' } };
const file = (path: string, after: string): Ev => ({
  kind: 'file.touched',
  payload: { path, hash_before: null, hash_after: after, status: 'applied', call_id: null },
});
const codes = (c: ResumeCheck) => c.lines.map((l) => l.code);

describe('reality-wins', () => {
  it('is clear when nothing differs, and says the run can resume', async () => {
    const dir = await tmp();
    await mkdir(join(dir, 'src'), { recursive: true });
    await writeFile(join(dir, 'src', 'a.ts'), 'left by the run');
    const { svc } = await build({
      events: [goal, env(), file('src/a.ts', hashContent('left by the run'))],
      deps: {
        roots: async () => [dir],
        readFile: async (abs) =>
          readFile(abs)
            .then((b) => new Uint8Array(b))
            .catch(() => null),
        engineVersion: async () => '2.1.0',
      },
    });
    const c = await svc.check('run_1');
    expect(c.lines).toEqual([]);
    expect(c.clear).toBe(true);
    expect(c.can_resume).toBe(true);
  });

  it('shows every mismatch as a line with what to do, and patches nothing', async () => {
    const dir = await tmp();
    await mkdir(join(dir, 'src'), { recursive: true });
    await writeFile(join(dir, 'src', 'edited.ts'), 'you changed it after the run');
    const { svc, log } = await build({
      events: [
        goal,
        env(),
        file('src/edited.ts', hashContent('the run left this')),
        file('src/gone.ts', hashContent('was here')),
        { kind: 'note.touched', payload: { note_id: 'notes/login.md', ref: 'aaaaaaaa11111111' } },
        { kind: 'step.starting', payload: { step: 2, key: 'run_1:2', tool: 'tool_call' } },
      ],
      deps: {
        roots: async () => [dir],
        readFile: async (abs) =>
          readFile(abs)
            .then((b) => new Uint8Array(b))
            .catch(() => null),
        folderNow: async () => ({ path: 'C:/work/other', ready: true, git_root: null }),
        engineVersion: async () => '2.2.0',
        noteHead: async () => 'bbbbbbbb22222222',
        modelsMissing: async (m) => m,
        openApprovals: async () => 1,
        otherLiveRuns: async () => 1,
      },
    });
    const before = JSON.stringify((await log.get('run_1'))?.state.files);
    const c = await svc.check('run_1');
    expect(codes(c).sort()).toEqual(
      [
        'approval_open',
        'engine_version',
        'file_changed',
        'file_gone',
        'folder_moved',
        'may_have_run',
        'model_gone',
        'note_head',
        'thread_busy',
      ].sort(),
    );
    // Every line says what to do, and what blocks is marked.
    for (const l of c.lines) expect(l.todo.length).toBeGreaterThan(10);
    expect(c.lines.find((l) => l.code === 'folder_moved')?.severity).toBe('blocks');
    expect(c.lines.find((l) => l.code === 'file_changed')?.severity).toBe('asks');
    expect(c.clear).toBe(false);
    expect(c.can_resume).toBe(false);
    expect(c.needs_folder).toBe(true);
    // Reality wins: the file on disk is untouched, and the record's hashes are the ones the run left.
    expect(await readFile(join(dir, 'src', 'edited.ts'), 'utf8')).toBe('you changed it after the run');
    expect(JSON.stringify((await log.get('run_1'))?.state.files)).toBe(before);
    // The result is written to the record.
    const resume = (await log.get('run_1'))?.state.resume;
    expect(resume?.mismatches.map((m) => m.code).sort()).toEqual(codes(c).sort());
  });

  it('says a folder that is gone or renamed asks for the folder and does not guess', async () => {
    const gone = await build({
      events: [goal, env()],
      deps: { folderNow: async () => ({ path: FOLDER, ready: false, git_root: null }) },
    });
    const g = await gone.svc.check('run_1');
    expect(codes(g)).toContain('folder_gone');
    expect(g.needs_folder).toBe(true);
    expect(g.can_resume).toBe(false);
    expect(g.lines.find((l) => l.code === 'folder_gone')?.text).toContain(FOLDER);

    const none = await build({ events: [goal, env()], deps: { folderNow: async () => null } });
    expect(codes(await none.svc.check('run_1'))).toContain('folder_gone');

    // The thread was moved to another notebook: it is not the folder the run used.
    const moved = await build({ events: [goal, env()], deps: { notebookOf: async () => 'nb_2' } });
    expect(codes(await moved.svc.check('run_1'))).toContain('folder_changed');
  });

  it('compares a full commit with its short form as the same commit', async () => {
    const { svc } = await build({
      events: [goal, { kind: 'note.touched', payload: { note_id: 'n.md', ref: 'abcdef1' } }],
      deps: { noteHead: async () => 'abcdef1234567890' },
    });
    expect(codes(await svc.check('run_1'))).not.toContain('note_head');
  });

  it('says a question it could not ask was not checked, never that it passed', async () => {
    const { svc } = await build({
      events: [goal, env()],
      deps: {
        folderNow: async () => {
          throw new Error('the disk is not answering');
        },
      },
    });
    const c = await svc.check('run_1');
    expect(c.clear).toBe(false);
    expect(c.lines[0]?.text).toContain('could not be checked');
  });

  it('checks a run with no record only as far as the thread, and says so', async () => {
    const { svc } = await build({ events: [], deps: { context: async () => null } });
    const c = await svc.check('run_1');
    expect(codes(c)).toEqual(['no_record']);
  });
});

describe('no-authority-in-state', () => {
  const step = (seq: number, status: string, tool: string, args: unknown): ResumeStepRecord => ({
    seq,
    kind: 'tool_call',
    status,
    input: { tool, args },
  });

  function gateSpy(answer: (req: GateRequest) => DecisionResult) {
    const calls: GateRequest[] = [];
    return {
      calls,
      gate: {
        async check(req: GateRequest) {
          calls.push(req);
          return answer(req);
        },
      },
    };
  }
  const specs = {
    fs_write: {
      action: 'fs.write',
      tier: 'gated' as const,
      destructive: false,
      resource: (a: unknown) => `file:${(a as { path: string }).path}`,
    },
    sh_run: {
      action: 'shell.run',
      tier: 'gated' as const,
      destructive: true,
      resource: (a: unknown) => `shell:${(a as { cmd: string }).cmd}`,
    },
  };

  it('puts every step that would run again through the gate on its real arguments, whatever the record says was allowed', async () => {
    const spy = gateSpy((req) =>
      req.tool === 'sh_run'
        ? {
            outcome: 'deny',
            via: 'policy',
            tier: 'gated',
            resource: req.resource,
            reason: 'A policy forbids this',
          }
        : { outcome: 'ask', tier: 'gated', resource: req.resource, suggestions: [] },
    );
    const { svc } = await build({
      events: [
        goal,
        // The record says both were approved and granted: history, not permission.
        { kind: 'approval.opened', payload: { id: 'apr_1', what: 'fs_write src/a.ts' } },
        { kind: 'approval.settled', payload: { id: 'apr_1', outcome: 'allowed' } },
        { kind: 'step.starting', payload: { step: 1, key: 'run_1:1', tool: 'tool_call' } },
        { kind: 'step.settled', payload: { step: 1, key: 'run_1:1', outcome: 'ok' } },
        { kind: 'step.starting', payload: { step: 2, key: 'run_1:2', tool: 'tool_call' } },
        { kind: 'step.starting', payload: { step: 3, key: 'run_1:3', tool: 'tool_call' } },
      ],
      steps: [
        step(1, 'succeeded', 'fs_write', { path: 'src/done.ts' }),
        step(2, 'in_progress', 'fs_write', { path: 'src/a.ts' }),
        step(3, 'uncertain', 'sh_run', { cmd: 'rm -rf build' }),
      ],
      deps: {
        regate: makeStepRegater({
          gate: spy.gate,
          tool: (n) => specs[n as keyof typeof specs],
          userId: 'u1',
          principal: 'agent:default',
          scopeOf: async () => ({ threadId: 'thr_1', notebookId: 'nb_1', workspaceId: 'ws_1' }),
        }),
      },
    });
    const c = await svc.check('run_1');
    // The finished step is replayed from its record and never runs again, so it is not asked about; the others are.
    expect(spy.calls.map((r) => [r.tool, r.resource, r.args])).toEqual([
      ['fs_write', 'file:src/a.ts', { path: 'src/a.ts' }],
      ['sh_run', 'shell:rm -rf build', { cmd: 'rm -rf build' }],
    ]);
    expect(spy.calls.every((r) => r.runId === 'run_1' && r.principal === 'agent:default')).toBe(true);
    expect(c.regated).toEqual([
      { step: 2, tool: 'fs_write', outcome: 'ask', reason: null },
      { step: 3, tool: 'sh_run', outcome: 'deny', reason: 'A policy forbids this' },
    ]);
    // An earlier yes did not let step 2 through: it would ask again. Step 3 is refused now.
    expect(c.lines.find((l) => l.code === 'step_asks')?.text).toContain('would ask you again');
    expect(c.lines.find((l) => l.code === 'step_denied')?.text).toContain('A policy forbids this');
    // And the two that may have run are shown as that.
    expect(c.may_have_run.map((m) => m.step)).toEqual([2, 3]);
  });

  it('refuses a tool that is gone rather than running it unchecked', async () => {
    const spy = gateSpy(() => ({ outcome: 'allow', via: 'auto', tier: 'auto', resource: 'x' }));
    const regate = makeStepRegater({
      gate: spy.gate,
      tool: () => undefined,
      userId: 'u1',
      principal: 'agent:default',
      scopeOf: async () => ({ workspaceId: 'ws_1' }),
    });
    expect(await regate({ run: RUN, tool: 'old_tool', args: {}, seq: 1 })).toMatchObject({ outcome: 'deny' });
    expect(spy.calls).toHaveLength(0);
  });

  it('keeps the record free of anything that could be read as a grant', async () => {
    const src = await readFile(join(__dirname, '../../src/taskstate/resume.ts'), 'utf8');
    // Resume asks the gate; it never reads a grant or an approval's outcome to decide a step.
    expect(src).not.toMatch(/state\.approvals/);
    expect(src).not.toMatch(/from '\.\.\/permissions\/store'/);
  });
});

describe('GR14: a run cut off after it caused something never retries on its own', () => {
  const effect = {
    kind: 'file' as const,
    label: 'Wrote notes.md',
    tool: 'fs_write',
    step: 1,
    state: 'done' as const,
    approved: true,
  };

  it('waits as interrupted through every poll and sweep, and only the person resuming puts it back', async () => {
    const store = new MemoryRunStore();
    const events = new MemoryRunEventLog();
    let writes = 0;
    let crash = true;
    const handler: RunHandler = {
      effects: async () => ({ effects: [effect], total: 1 }),
      interrupted: async () => undefined,
      async execute(ctx) {
        await ctx.once(1, 'tool_call', {}, async () => {
          writes += 1;
          return 'written';
        });
        if (crash) return new Promise(() => undefined);
        return { kind: 'done' };
      },
    };
    const mk = () =>
      new RunWorker({
        store,
        events,
        handlers: { chat_turn: handler },
        pollMs: 10,
        sweepMs: 40,
        leaseMs: 1_000,
      });
    await store.create({
      id: 'run_1',
      kind: 'chat_turn',
      traceId: 't'.repeat(32),
      threadId: 'thr_1',
      messageId: null,
      checkpoint: {},
    });
    const first = mk();
    await first.start();
    const until = async (f: () => Promise<boolean> | boolean) => {
      const end = Date.now() + 3_000;
      while (!(await f())) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise((r) => setTimeout(r, 5));
      }
    };
    await until(() => writes === 1);
    first.stop();
    (store.runs.get('run_1') as { leaseUntil: number }).leaseUntil = Date.now() - 1;
    const worker = mk();
    await worker.start();
    await until(async () => (await store.get('run_1'))?.status === 'interrupted');
    // Many polls and sweeps later it is still waiting, and nothing ran again.
    await new Promise((r) => setTimeout(r, 300));
    expect((await store.get('run_1'))?.status).toBe('interrupted');
    expect(writes).toBe(1);

    // The review: the check lists what may have changed. A line that asks is not read yet, so nothing resumes.
    const log = new TaskStateLog(new MemoryTaskBackend());
    await log.append(CTX, goal);
    await log.append(CTX, { kind: 'step.starting', payload: { step: 2, key: 'run_1:2', tool: 'tool_call' } });
    const svc = new ResumeService({
      log,
      run: async (id) => {
        const r = await store.get(id);
        return r
          ? { id: r.id, status: r.status, kind: r.kind, threadId: r.threadId, traceId: r.traceId }
          : undefined;
      },
      context: async () => CTX,
      otherLiveRuns: async () => 0,
      openApprovals: async () => 0,
      folderNow: async () => null,
      notebookOf: async () => 'nb_1',
      engineVersion: async () => undefined,
      roots: async () => [],
      readFile: async () => null,
      noteHead: async () => null,
      modelsMissing: async () => [],
      steps: async () => [],
      regate: async () => ({ outcome: 'allow', reason: null }),
      retry: (id) => worker.retry(id),
    });
    const unread = await svc.resume('run_1', { acknowledged: false });
    expect(unread.resumed).toBe(false);
    expect(unread.check.lines.map((l) => l.code)).toContain('may_have_run');
    expect((await store.get('run_1'))?.status).toBe('interrupted');

    crash = false;
    const done = await svc.resume('run_1', { acknowledged: true });
    expect(done.resumed).toBe(true);
    await until(async () => (await store.get('run_1'))?.status === 'succeeded');
    // The step that had finished was replayed from its record, not run a second time.
    expect(writes).toBe(1);
    worker.stop();
  });

  it('does not resume while something blocks, even when the person has read the lines', async () => {
    const { svc } = await build({ events: [goal], deps: { openApprovals: async () => 1 } });
    const r = await svc.resume('run_1', { acknowledged: true });
    expect(r.resumed).toBe(false);
    expect(r.check.can_resume).toBe(false);
  });

  it('refuses to resume a run that is not interrupted', async () => {
    const { svc } = await build({ events: [goal], run: { status: 'succeeded' } });
    await expect(svc.resume('run_1', { acknowledged: true })).rejects.toMatchObject({
      code: 'run.resume_mismatch',
    });
  });

  it('is what the sweep leaves behind: an interrupted run, not a queued one', async () => {
    const store = new MemoryRunStore();
    await store.create({
      id: 'run_9',
      kind: 'chat_turn',
      traceId: 't'.repeat(32),
      threadId: null,
      messageId: null,
      checkpoint: {},
    });
    await store.claim('wkr_a', 1_000);
    const out = await sweep(store, new Date(Date.now() + 60_000), {
      effectsOf: () => async () => ({ effects: [effect], total: 1 }),
    });
    expect(out.requeued).toEqual([]);
    expect(out.interrupted.map((r) => r.id)).toEqual(['run_9']);
  });
});

describe('SB16: Core checks before it puts a run back by itself', () => {
  /** A run that caused nothing loses its worker; the next worker's sweep decides whether it goes back. */
  async function restart(left: string) {
    const dir = await tmp();
    await mkdir(join(dir, 'src'), { recursive: true });
    await writeFile(join(dir, 'src', 'a.ts'), left);
    const store = new MemoryRunStore();
    const events = new MemoryRunEventLog();
    let started = 0;
    const handler: RunHandler = {
      effects: async () => ({ effects: [], total: 0 }),
      interrupted: async () => undefined,
      async execute() {
        started += 1;
        return new Promise(() => undefined);
      },
    };
    const mk = (beforeRequeue?: (r: { id: string }) => Promise<number>) =>
      new RunWorker({
        store,
        events,
        handlers: { chat_turn: handler },
        pollMs: 10,
        sweepMs: 40,
        leaseMs: 1_000,
        ...(beforeRequeue && { beforeRequeue }),
      });
    await store.create({
      id: 'run_1',
      kind: 'chat_turn',
      traceId: 't'.repeat(32),
      threadId: 'thr_1',
      messageId: null,
      checkpoint: {},
    });
    const first = mk();
    await first.start();
    const until = async (f: () => Promise<boolean> | boolean) => {
      const end = Date.now() + 3_000;
      while (!(await f())) {
        if (Date.now() > end) throw new Error('timed out');
        await new Promise((r) => setTimeout(r, 5));
      }
    };
    await until(() => started === 1);
    first.stop();
    (store.runs.get('run_1') as { leaseUntil: number }).leaseUntil = Date.now() - 1;
    // The run's record says it left `src/a.ts` with these bytes.
    const { svc, log } = await build({
      events: [goal, env(), file('src/a.ts', hashContent('as the run left it'))],
      deps: {
        run: async (id) => {
          const r = await store.get(id);
          return r
            ? { id: r.id, status: r.status, kind: r.kind, threadId: r.threadId, traceId: r.traceId }
            : undefined;
        },
        roots: async () => [dir],
        readFile: async (abs) =>
          readFile(abs)
            .then((b) => new Uint8Array(b))
            .catch(() => null),
        engineVersion: async () => '2.1.0',
      },
    });
    const worker = mk((r) => svc.precheck(r.id));
    await worker.start();
    return { store, log, worker, until, started: () => started };
  }

  it('leaves the run interrupted, with the lines, when a file changed while Core was down', async () => {
    const t = await restart('someone edited this while Core was down');
    await t.until(async () => (await t.store.get('run_1'))?.status === 'interrupted');
    await new Promise((r) => setTimeout(r, 200));
    const run = await t.store.get('run_1');
    expect(run?.status).toBe('interrupted');
    expect(run?.interruption?.held).toBeGreaterThan(0);
    expect(t.started()).toBe(1);
    // The lines are in the record, for the person to read.
    const written = (await t.log.get('run_1'))?.state.resume;
    expect(written?.mismatches.map((m) => m.code)).toContain('file_changed');
    t.worker.stop();
  });

  it('puts the run back as before when nothing differs', async () => {
    const t = await restart('as the run left it');
    await t.until(() => t.started() === 2);
    expect(['queued', 'running']).toContain((await t.store.get('run_1'))?.status);
    t.worker.stop();
  });
});
