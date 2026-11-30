/**
 * RP2c item 7: lockfiles are regenerated, never text-merged. In the merge queue, a conflict in a known lockfile takes
 * the target's lockfile, merges the manifest, runs the package manager's lock command through the gate in the run's
 * worktree, and runs the checks before the merge completes. Real git in temporary folders; the package manager is a
 * recorder that writes what a lock command would.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { GateRequest } from '../../src/permissions/gate';
import { Rp2a } from '../../src/wiring/rp2a';
import { lockCommand } from '../../src/worktrees/lockfile';
import { gateIn } from '../redteam/harness';
import { type Fixture, fixture, sh } from './helpers';

let fx: Fixture;
let ran: { command: string; cwd: string }[] = [];
let lockExit = 0;

const PACKAGE = (extra = '', dev = '') =>
  `{\n  "name": "app",\n  "dependencies": {\n    "alpha": "1.0.0"${extra}\n  },\n  "devDependencies": {\n    "beta": "1.0.0"${dev}\n  },\n  "scripts": {\n    "test": "vitest"\n  }\n}\n`;
const LOCK = (mark = '') => `lockfileVersion: 9${mark}\npackages:\n  alpha: 1.0.0\n  beta: 1.0.0\n`;
const REGEN =
  'lockfileVersion: 9\npackages:\n  alpha: 1.0.0\n  beta: 1.0.0\n  left-pad: 1.0.0\n  right-pad: 1.0.0\n';

async function start(config: Record<string, unknown> = { checks: ['npm test'] }) {
  ran = [];
  lockExit = 0;
  fx = await fixture({
    deps: {
      runCommand: async (c) => {
        ran.push(c);
        if (/lock/.test(c.command) || /--lockfile-only/.test(c.command)) {
          if (lockExit !== 0) return { code: lockExit, output: 'ERR_PNPM: could not resolve left-pad' };
          await writeFile(join(c.cwd, 'pnpm-lock.yaml'), REGEN);
        }
        return { code: 0, output: 'ok' };
      },
    },
  });
  await fx.commit('package.json', PACKAGE(), 'manifest');
  await fx.commit('pnpm-lock.yaml', LOCK(), 'lock');
  await fx.commit('src/a.ts', 'export const a = 1;\n', 'source');
  await fx.commit('.ancile/worktree.json', JSON.stringify(config), 'list');
}
afterEach(() => fx?.cleanup());

const run = async (id: string, work: (folder: string) => Promise<void>) => {
  fx.runs.set(id, 'live');
  const got = await fx.service.acquire({
    runId: id,
    engine: 'builtin',
    model: null,
    projectDir: fx.work,
    slug: id,
    parallel: true,
  });
  await work(got.folder);
  fx.runs.set(id, 'completed');
  await fx.service.card(got.worktree_id as string);
  return got;
};
const queue = (id: string | null) => fx.service.act(id as string, { op: 'queue' });
const confirm = (id: string | null) => fx.service.act(id as string, { op: 'confirm' });

/** Two runs that each add a dependency and each rewrite the lockfile's first line differently. */
async function twoRuns(extra: (folder: string) => Promise<void> = async () => undefined) {
  const a = await run('run_alpha1', async (d) => {
    await writeFile(join(d, 'package.json'), PACKAGE(',\n    "left-pad": "1.0.0"'));
    await writeFile(join(d, 'pnpm-lock.yaml'), LOCK(' # alpha'));
  });
  const b = await run('run_bravo2', async (d) => {
    await writeFile(join(d, 'package.json'), PACKAGE('', ',\n    "right-pad": "1.0.0"'));
    await writeFile(join(d, 'pnpm-lock.yaml'), LOCK(' # bravo'));
    await extra(d);
  });
  await queue(a.worktree_id);
  return { a, b };
}

describe('which command regenerates which lockfile', () => {
  it.each([
    ['pnpm-lock.yaml', 'pnpm install --lockfile-only'],
    ['package-lock.json', 'npm install --package-lock-only'],
    ['yarn.lock', 'yarn install --mode update-lockfile'],
    ['bun.lock', 'bun install --lockfile-only'],
    ['uv.lock', 'uv lock'],
    ['poetry.lock', 'poetry lock'],
    ['Cargo.lock', 'cargo update --workspace'],
    ['go.sum', 'go mod tidy'],
  ])('%s is regenerated with %s', (file, command) => {
    expect(lockCommand(file)).toEqual({ command, dir: '' });
    expect(lockCommand(`apps/web/${file}`)).toEqual({ command, dir: 'apps/web' });
  });
  it('anything else is not a lockfile it knows', () => {
    for (const f of ['custom.lock', 'package.json', 'src/a.ts', 'Gemfile.lock', 'pnpm-lock.yaml.bak'])
      expect(lockCommand(f)).toBeNull();
  });
});

describe('the queue and a lockfile that conflicts', { timeout: 180_000 }, () => {
  it('takes the target’s lockfile, merges the manifest, regenerates the lock in the run’s own folder, checks, and merges', async () => {
    await start();
    const { b } = await twoRuns();
    const done = await queue(b.worktree_id);
    expect(done.card.queue?.state).toBe('merged');
    // The lock command went through the gate on its real text, in the run's own folder.
    const lockCall = fx.gateCalls.find((c) => c.command === 'pnpm install --lockfile-only');
    expect(lockCall?.cwd).toBe(b.folder);
    expect(ran.find((c) => c.command === 'pnpm install --lockfile-only')?.cwd).toBe(b.folder);
    // Before the checks, which run in that folder and then again on the merged result.
    const at = (cmd: string) => ran.map((r) => r.command).lastIndexOf(cmd);
    expect(ran.map((r) => r.command).indexOf('pnpm install --lockfile-only')).toBeLessThan(at('npm test'));
    // main has the regenerated lock and both dependencies; no conflict markers anywhere.
    expect(sh(fx.work, 'show', 'main:pnpm-lock.yaml')).toBe(REGEN);
    const pkg = sh(fx.work, 'show', 'main:package.json');
    expect(pkg).toContain('left-pad');
    expect(pkg).toContain('right-pad');
    for (const f of ['pnpm-lock.yaml', 'package.json'])
      expect(await readFile(join(fx.work, f), 'utf8')).not.toMatch(/^(<<<<<<<|>>>>>>>)/m);
    expect(done.card.queue?.note).toMatch(/Merged into main/);
    // The history says what was done, and by whom.
    const msg = sh(fx.work, 'log', '--format=%B', '-n', '5', 'main');
    expect(msg).toMatch(/Regenerated pnpm-lock\.yaml/);
  });

  it('a conflict in something else as well stops as before: nothing is half merged, and no command ran', async () => {
    await start();
    const a = await run('run_alpha1', async (d) => {
      await writeFile(join(d, 'pnpm-lock.yaml'), LOCK(' # alpha'));
      await writeFile(join(d, 'src', 'a.ts'), 'export const a = 2;\n');
    });
    const b = await run('run_bravo2', async (d) => {
      await writeFile(join(d, 'pnpm-lock.yaml'), LOCK(' # bravo'));
      await writeFile(join(d, 'src', 'a.ts'), 'export const a = 3;\n');
    });
    await queue(a.worktree_id);
    ran = [];
    const done = await queue(b.worktree_id);
    expect(done.card.queue?.state).toBe('needs_resolution');
    expect(done.card.queue?.conflicts).toContain('src/a.ts');
    expect(ran.some((c) => /lock/.test(c.command))).toBe(false);
    expect(sh(b.folder, 'status', '--porcelain').trim()).toBe('');
    await expect(readFile(join(b.folder, '.git'), 'utf8')).resolves.toBeTruthy();
    expect(sh(b.folder, 'show', 'HEAD:pnpm-lock.yaml')).toBe(LOCK(' # bravo'));
  });

  it('a file it does not know the lock command of is still left for the person', async () => {
    await start();
    await fx.commit('custom.lock', 'x\ny\n', 'a lock it does not know');
    const a = await run('run_alpha1', (d) => writeFile(join(d, 'custom.lock'), 'x\nalpha\n'));
    const b = await run('run_bravo2', (d) => writeFile(join(d, 'custom.lock'), 'x\nbravo\n'));
    await queue(a.worktree_id);
    const done = await queue(b.worktree_id);
    expect(done.card.queue?.state).toBe('needs_resolution');
    expect(done.card.queue?.conflicts).toEqual(['custom.lock']);
  });

  it('a lock command the gate refuses stops the queue with the gate’s words, and the merge is put back', async () => {
    await start();
    const { b } = await twoRuns();
    const before = sh(b.folder, 'rev-parse', 'HEAD').trim();
    fx.gateAnswer = { outcome: 'deny', reason: 'Installing is not allowed here.' };
    const done = await queue(b.worktree_id);
    expect(done.card.queue?.state).toBe('checks_failed');
    expect(done.card.queue?.note).toMatch(/Installing is not allowed here/);
    expect(sh(b.folder, 'rev-parse', 'HEAD').trim()).toBe(before);
    expect(sh(b.folder, 'status', '--porcelain').trim()).toBe('');
    expect(ran.some((c) => /lockfile-only/.test(c.command))).toBe(false);
  });

  it('a lock command the gate asks about waits for a yes, then goes on', async () => {
    await start();
    const { b } = await twoRuns();
    fx.gateAnswer = { outcome: 'ask' };
    const asked = await queue(b.worktree_id);
    expect(asked.card.queue?.state).toBe('needs_confirm');
    expect(asked.card.queue?.approval).toBe('pnpm install --lockfile-only');
    expect(ran.some((c) => /lockfile-only/.test(c.command))).toBe(false);
    const done = await confirm(b.worktree_id);
    expect(done.card.queue?.state).toBe('merged');
    expect(sh(fx.work, 'show', 'main:pnpm-lock.yaml')).toBe(REGEN);
  });

  it('a lock command that fails stops the queue with the end of its output, and nothing is merged', async () => {
    await start();
    const { b } = await twoRuns();
    const mainBefore = sh(fx.work, 'rev-parse', 'main').trim();
    lockExit = 1;
    const done = await queue(b.worktree_id);
    expect(done.card.queue?.state).toBe('checks_failed');
    expect(done.card.queue?.output_tail).toMatch(/could not resolve left-pad/);
    expect(sh(fx.work, 'rev-parse', 'main').trim()).toBe(mainBefore);
    expect(sh(b.folder, 'status', '--porcelain').trim()).toBe('');
  });
});

describe('the lock command through the real gate, in the presets', { timeout: 180_000 }, () => {
  for (const preset of ['balanced', 'auto'] as const) {
    it(`${preset}: the queue does what the gate decides about the lock command, on its real text and folder`, async () => {
      // No checks listed: the only thing the gate is asked about here is the lock command.
      await start({});
      const real = await gateIn(preset);
      const asked: { req: GateRequest; outcome: string }[] = [];
      const runs = new Map<string, string>();
      const rp = new Rp2a();
      rp.bind({
        dataDir: fx.data,
        sql: undefined as never,
        runStore: {
          get: async (id) =>
            runs.has(id) ? ({ status: runs.get(id), threadId: 'thr_a' } as never) : undefined,
        },
        gate: {
          check: async (r: GateRequest) => {
            const d = await real.check(r);
            asked.push({ req: r, outcome: d.outcome });
            return d;
          },
          recheck: (r: GateRequest) => real.recheck(r),
        },
        undo: { begin: async () => undefined },
        threads: {
          getThread: async () => ({ title: 'T', notebook_id: 'nb_1' }) as never,
          messages: async () => [],
        },
        owner: { userId: 'u', workspaceId: 'w' },
      });
      // The shell is a recorder: the package manager is not run here.
      (rp.service.deps as { runCommand?: unknown }).runCommand = async (c: {
        command: string;
        cwd: string;
      }) => {
        ran.push(c);
        if (/lockfile-only/.test(c.command)) await writeFile(join(c.cwd, 'pnpm-lock.yaml'), REGEN);
        return { code: 0, output: 'ok' };
      };
      const make = async (id: string, work: (d: string) => Promise<void>) => {
        runs.set(id, 'running');
        const got = await rp.service.acquire({
          runId: id,
          engine: 'builtin',
          projectDir: fx.work,
          slug: id,
          parallel: true,
        });
        await work(got.folder);
        runs.set(id, 'succeeded');
        await rp.service.card(got.worktree_id as string);
        return got;
      };
      const a = await make('run_alpha1', async (d) => {
        await writeFile(join(d, 'package.json'), PACKAGE(',\n    "left-pad": "1.0.0"'));
        await writeFile(join(d, 'pnpm-lock.yaml'), LOCK(' # alpha'));
      });
      const b = await make('run_bravo2', async (d) => {
        await writeFile(join(d, 'package.json'), PACKAGE('', ',\n    "right-pad": "1.0.0"'));
        await writeFile(join(d, 'pnpm-lock.yaml'), LOCK(' # bravo'));
      });
      await rp.service.act(a.worktree_id as string, { op: 'queue' });
      asked.length = 0;
      ran = [];
      const done = await rp.service.act(b.worktree_id as string, { op: 'queue' });
      const lock = asked.find(
        (x) => (x.req.args as { command?: string })?.command === 'pnpm install --lockfile-only',
      );
      // The gate was asked about the lock command itself, as the worktree's principal, with the run, and said something.
      expect(lock?.req).toMatchObject({
        principal: 'agent:worktree',
        runId: 'run_bravo2',
        action: 'shell.exec',
      });
      expect(JSON.stringify(lock?.req.resource)).toContain('pnpm install --lockfile-only');
      const expected: Record<string, string> = {
        allow: 'merged',
        ask: 'needs_confirm',
        deny: 'checks_failed',
      };
      expect(done.card.queue?.state).toBe(expected[lock?.outcome as string]);
      // Whatever it said, a lock command that was not allowed never ran, and a half done merge is never left behind.
      if (lock?.outcome !== 'allow') expect(ran.some((c) => /lockfile-only/.test(c.command))).toBe(false);
      expect(sh(b.folder, 'status', '--porcelain').trim()).toBe('');
      if (lock?.outcome === 'ask') {
        // A yes is the person's own click: it is decided again on the real text, so a floor still refuses.
        const yes = await rp.service.act(b.worktree_id as string, { op: 'confirm' });
        expect(['merged', 'checks_failed']).toContain(yes.card.queue?.state);
      }
    });
  }
});
