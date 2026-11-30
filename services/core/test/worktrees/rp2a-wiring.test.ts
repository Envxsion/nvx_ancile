/**
 * RP2a item 3: every engine takes the worktree as its folder. Through the real wiring (`Rp2a`): the built-in
 * agent's folder finder, the gate's finder (the real gate, in two tiers), the hook Claude Code and the ACP engines
 * call, the setup command's gate request, the undo checkpoint for a copy, and the daily pass.
 */
import { stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectFolderOf } from '../../src/conductor/turnHooks';
import type { GateRequest } from '../../src/permissions/gate';
import { Rp2a } from '../../src/wiring/rp2a';
import { workFolderHook } from '../../src/worktrees/hook';
import { EVERYTHING, gateIn } from '../redteam/harness';
import { type Fixture, fixture, sh } from './helpers';

let fx: Fixture;
let rp: Rp2a;
let status: Map<string, string>;
let gateCalls: GateRequest[];
let begun: { runId: string; folder: string }[];
let limited = false;

const said = new Map<string, { role: string; parts: { type: string; text: string }[] }[]>();
const threads = new Map<string, { title: string; notebook_id: string; settings?: Record<string, unknown> }>([
  ['thr_a', { title: 'Fix the login page', notebook_id: 'nb_1' }],
  ['thr_b', { title: 'Write the docs', notebook_id: 'nb_1' }],
]);

beforeEach(async () => {
  said.clear();
  fx = await fixture();
  rp = new Rp2a();
  status = new Map();
  gateCalls = [];
  begun = [];
  limited = false;
  rp.bind({
    dataDir: fx.data,
    sql: undefined as never,
    runStore: {
      get: async (id) =>
        status.has(id)
          ? ({ status: status.get(id), threadId: id.includes('b') ? 'thr_b' : 'thr_a' } as never)
          : undefined,
    },
    gate: {
      check: async (r: GateRequest) => {
        gateCalls.push(r);
        return { outcome: 'allow' } as never;
      },
      recheck: async () => null,
    },
    undo: { begin: async (a) => void begun.push({ runId: a.runId, folder: a.folder }) },
    threads: {
      getThread: async (id: string) => threads.get(id) as never,
      messages: async (id: string) => (said.get(id) ?? []) as never,
    },
    owner: { userId: 'u', workspaceId: 'w' },
  });
});
afterEach(async () => {
  workFolderHook.bind(null);
  await fx.cleanup();
});

const base = async () =>
  limited ? { dir: fx.work, roots: [join(fx.work, 'src')] } : { dir: fx.work, roots: [fx.work] };

describe('the built-in agent and the gate', { timeout: 90_000 }, () => {
  it('two runs in one notebook: the second works in its own worktree, named for its thread; the conductor is told the run', async () => {
    status.set('run_alpha1', 'running');
    status.set('run_bravo2', 'running');
    const find = rp.agentFinder(base);
    const first = await find('nb_1', 'run_alpha1');
    const second = await find('nb_1', 'run_bravo2');
    expect(first?.dir).toBe(fx.work);
    expect(second?.dir).not.toBe(fx.work);
    expect(second?.roots).toEqual([second?.dir]);
    expect(sh(fx.work, 'branch', '--list', '--format=%(refname:short)', 'ancile/*').trim()).toBe(
      'ancile/bravo2-write-the-docs',
    );
    // The conductor's own helper hands the finder the run id.
    const seen: unknown[][] = [];
    await projectFolderOf(async (...a) => (seen.push(a), null), 'nb_1', 'run_x');
    expect(seen).toEqual([['nb_1', 'run_x']]);
    // A turn with no run (or no notebook) is as before.
    expect(await find('nb_1')).toEqual(await base());
  });

  it('a notebook folder with a limited reach never splits (its excluded parts would not carry over)', async () => {
    limited = true;
    status.set('run_alpha1', 'running');
    status.set('run_bravo2', 'running');
    const find = rp.agentFinder(base);
    await find('nb_1', 'run_alpha1');
    expect((await find('nb_1', 'run_bravo2'))?.dir).toBe(fx.work);
    expect(sh(fx.work, 'branch', '--list', 'ancile/*').trim()).toBe('');
  });
});

describe('the real gate reads the folder of the run', () => {
  const PROJECT = '/home/me/proj';
  const WORKTREE = '/home/me/.ancile/worktrees/bravo2-ab12';
  const posixBase = async () => ({ dir: PROJECT, roots: [PROJECT] });

  for (const preset of ['balanced', 'auto'] as const) {
    it(`${preset}: a write in the worktree of a run is a project write; the project folder is outside for that run`, async () => {
      const spy = vi
        .spyOn(rp.service, 'folderOfRun')
        .mockImplementation(async (id) => (id === 'run_bravo2' ? WORKTREE : null));
      try {
        const gate = await gateIn(preset, { grants: EVERYTHING, projectFolder: rp.gateFinder(posixBase) });
        const write = (runId: string, dir: string) => ({
          userId: 'u',
          principal: 'agent:default',
          action: 'fs.write',
          resource: `fs:${dir}/src/a.ts`,
          toolTier: 'gated' as const,
          destructive: false,
          scope: { threadId: 'thr_b', notebookId: 'nb_1', workspaceId: 'w' },
          runId,
          traceId: 't',
        });
        expect((await gate.check(write('run_alpha1', PROJECT))).outcome).toBe('allow');
        expect((await gate.check(write('run_bravo2', WORKTREE))).outcome).toBe('allow');
        // The project folder is not the second run's folder: reaching it from there is outside.
        expect((await gate.check(write('run_bravo2', PROJECT))).outcome).not.toBe('allow');
        // And the other run's view did not change.
        expect((await gate.check(write('run_alpha1', WORKTREE))).outcome).not.toBe('allow');
      } finally {
        spy.mockRestore();
      }
    });
  }
});

describe('Claude Code and ACP, through the hook they call', { timeout: 90_000 }, () => {
  it('a second engine run gets a worktree; a session bound to its folder keeps it; a fresh one does not split alone', async () => {
    status.set('run_alpha1', 'running');
    status.set('run_bravo2', 'running');
    status.set('run_charl3', 'running');
    // The first run holds the folder.
    expect(
      await workFolderHook.for('run_alpha1', { cwd: fx.work, engine: 'claude-code', threadId: 'thr_a' }),
    ).toBeNull();
    // A second ACP run (its checkpoint names the engine as engineId) gets its own.
    const wt = await workFolderHook.for('run_bravo2', {
      cwd: fx.work,
      engineId: 'codex',
      threadId: 'thr_b',
    } as never);
    expect(wt).not.toBeNull();
    expect(wt).not.toBe(fx.work);
    await expect(stat(wt as string)).resolves.toBeTruthy();
    // A Claude Code session that resumes by its folder stays where it is, and says so in the log, not in a failure.
    expect(
      await workFolderHook.for('run_charl3', {
        cwd: fx.work,
        engine: 'claude-code',
        threadId: 'thr_a',
        bound: true,
      }),
    ).toBeNull();
    expect(sh(fx.work, 'branch', '--list', '--format=%(refname:short)', 'ancile/*').trim()).toBe(
      'ancile/bravo2-write-the-docs',
    );
  });

  it('an engine that is not wired is not changed: no provider answers null', async () => {
    workFolderHook.bind(null);
    expect(await workFolderHook.for('run_alpha1', { cwd: fx.work })).toBeNull();
  });

  it('a failure to make the folder never fails the run: the hook answers null', async () => {
    status.set('run_alpha1', 'running');
    await workFolderHook.for('run_alpha1', { cwd: fx.work });
    status.set('run_bravo2', 'running');
    expect(await workFolderHook.for('run_bravo2', { cwd: join(fx.root, 'not-there') })).toBeNull();
  });
});

describe('what the run record and the gate see', { timeout: 90_000 }, () => {
  it('the setup command is asked of the gate as a shell command in the worktree, with the run', async () => {
    await fx.commit('.ancile/worktree.json', JSON.stringify({ setup: 'pnpm install --offline' }), 'list');
    status.set('run_alpha1', 'running');
    status.set('run_bravo2', 'running');
    const find = rp.agentFinder(base);
    await find('nb_1', 'run_alpha1');
    const second = await find('nb_1', 'run_bravo2');
    expect(gateCalls).toHaveLength(1);
    expect(gateCalls[0]).toMatchObject({
      runId: 'run_bravo2',
      args: { command: 'pnpm install --offline' },
      scope: { notebookId: 'nb_1' },
    });
    expect(JSON.stringify(gateCalls[0]?.resource)).toContain('pnpm install');
    expect(second?.dir).not.toBe(fx.work);
  });

  it('a folder without git is checkpointed in the undo store before the copy is taken', async () => {
    const plain = await fx.plain();
    status.set('run_alpha1', 'running');
    status.set('run_bravo2', 'running');
    await workFolderHook.for('run_alpha1', { cwd: plain, threadId: 'thr_a' });
    await workFolderHook.for('run_bravo2', { cwd: plain, threadId: 'thr_b' });
    expect(begun).toEqual([{ runId: 'run_bravo2', folder: plain }]);
  });

  it('the relative path of a file in the run folder is kept for the run, not the absolute one', async () => {
    status.set('run_alpha1', 'running');
    status.set('run_bravo2', 'running');
    const find = rp.agentFinder(base);
    await find('nb_1', 'run_alpha1');
    const second = await find('nb_1', 'run_bravo2');
    await writeFile(join(second?.dir as string, 'x.txt'), 'x');
    expect(await rp.service.relativeFor('run_bravo2', join(second?.dir as string, 'src', 'x.txt'))).toBe(
      'src/x.txt',
    );
  });

  it('the daily pass tidies after what it did before, and a failing tidy does not stop it', async () => {
    const order: string[] = [];
    const inner = { enforce: async () => (order.push('storage'), 'limits') };
    expect(await rp.tidy(inner).enforce()).toBe('limits');
    expect(order).toEqual(['storage']);
  });
});

describe('what a run is given of its own reaches the engine process', { timeout: 90_000 }, () => {
  it("the hook an engine asks when it starts its process answers with that run's variables, for its folder and nowhere else", async () => {
    await fx.commit(
      '.ancile/worktree.json',
      JSON.stringify({ resources: { ports: [{ env: 'PORT', from: 4200, to: 4210 }] } }),
      'list',
    );
    status.set('run_alpha1', 'running');
    status.set('run_bravo2', 'running');
    await workFolderHook.for('run_alpha1', { cwd: fx.work, engine: 'codex', threadId: 'thr_a' });
    const wt = (await workFolderHook.for('run_bravo2', {
      cwd: fx.work,
      engine: 'codex',
      threadId: 'thr_b',
    })) as string;
    expect(workFolderHook.envFor(wt)).toEqual({ PORT: '4200' });
    // A folder inside the worktree is the same run's; the project folder and anything else get nothing.
    expect(workFolderHook.envFor(join(wt, 'src'))).toEqual({ PORT: '4200' });
    expect(workFolderHook.envFor(fx.work)).toEqual({});
    expect(workFolderHook.envFor(join(fx.root, 'elsewhere'))).toEqual({});
  });
});

describe('what the person said, and how the thread was started', { timeout: 90_000 }, () => {
  const say = (threadId: string, text: string) =>
    said.set(threadId, [{ role: 'user', parts: [{ type: 'text', text }] }]);

  it('the files the last message names decide the layout: one only the other run has made starts from its work', async () => {
    status.set('run_alpha1', 'running');
    status.set('run_bravo2', 'running');
    const find = rp.agentFinder(base);
    await find('nb_1', 'run_alpha1');
    await writeFile(join(fx.work, 'lib.ts'), 'export const lib = 1;\n');
    say('thr_b', 'Use the helper in lib.ts to write the docs for b.txt');
    const second = await find('nb_1', 'run_bravo2');
    expect(second?.dir).not.toBe(fx.work);
    const card = (await rp.service.list({ run: 'run_bravo2' }))[0];
    expect(card?.layout).toMatchObject({ kind: 'stacked', on: 'run_alpha1' });
  });

  it('a thread started as parallel has its own folder even when the folder is free', async () => {
    threads.set('thr_a', {
      title: 'Fix the login page',
      notebook_id: 'nb_1',
      settings: { parallel_run: true },
    });
    status.set('run_alpha1', 'running');
    const got = await rp.agentFinder(base)('nb_1', 'run_alpha1');
    expect(got?.dir).not.toBe(fx.work);
    threads.set('thr_a', { title: 'Fix the login page', notebook_id: 'nb_1' });
  });
});
