/**
 * RP2c item 8: Discard and the daily tidy stop what the run started. Processes started in the worktree (found through
 * guard/strays.ts: the ones NVX Ancile started there, and what they started) are stopped before the folder goes; if
 * Windows still holds files, the removal is tried again on the next daily pass and the card says it will finish later.
 * The processes are harmless `node -e "setTimeout(...)"` started here in the test's own temporary folder; nothing
 * that this test did not start is touched.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorktreeCard } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OwnedProcesses, stopIn, trackProcess } from '../../src/guard/strays';
import { type Fixture, fixture, post, sh } from './helpers';

const HOLD = 'setTimeout(()=>{},60000)';
const started: ChildProcess[] = [];
let owned: OwnedProcesses;
let fx: Fixture;
let removeFails = 0;

const alive = (c: ChildProcess) => c.exitCode === null && c.signalCode === null;
const pidAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (fn: () => boolean | Promise<boolean>, ms = 8_000) => {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return fn();
};
/** A process this test starts in `cwd`, known to the registry as started there (as a spawn site would). */
function begin(cwd: string, folder: string | undefined, script = HOLD) {
  const child = spawn(process.execPath, ['-e', script], { cwd, stdio: 'ignore', windowsHide: true });
  started.push(child);
  owned.track(child, {
    name: 'node',
    owner: 'test:rp2c',
    ownerLabel: 'A test process',
    ...(folder && { folder }),
  });
  return child;
}

beforeEach(async () => {
  owned = new OwnedProcesses();
  removeFails = 0;
  fx = await fixture({
    deps: {
      stopProcesses: (folder: string) => stopIn(folder, { owned, waitMs: 5_000 }),
      removeTree: async (dir: string) => {
        const { rm, mkdir } = await import('node:fs/promises');
        if (removeFails > 0) {
          removeFails -= 1;
          // What Windows does when a program holds a file: the rest is gone, that file stays, the call fails.
          await mkdir(dir, { recursive: true });
          await writeFile(join(dir, 'held.log'), 'held');
          throw Object.assign(new Error(`EBUSY: resource busy or locked, rmdir '${dir}'`), { code: 'EBUSY' });
        }
        await rm(dir, { recursive: true, force: true, maxRetries: 3 });
      },
    },
  });
});
afterEach(async () => {
  for (const c of started.splice(0)) if (alive(c)) c.kill();
  await fx.cleanup();
});

/** Alpha holds the folder; bravo gets a copy and does some work. */
async function bravo() {
  fx.runs.set('run_alpha1', 'live');
  fx.runs.set('run_bravo2', 'live');
  await fx.service.acquire({ runId: 'run_alpha1', engine: 'builtin', projectDir: fx.work });
  const b = await fx.service.acquire({
    runId: 'run_bravo2',
    engine: 'builtin',
    projectDir: fx.work,
    slug: 'dev server',
  });
  await writeFile(join(b.folder, 'work.txt'), 'work\n');
  return { id: b.worktree_id as string, folder: b.folder };
}
const finish = async (id: string) => {
  fx.runs.set('run_bravo2', 'completed');
  return (await (await fx.app().request(`/worktrees/${id}`)).json()) as WorktreeCard;
};
const act = (id: string, body: unknown) => fx.app().request(`/worktrees/${id}/actions`, post(body));
const gone = (p: string) =>
  stat(p).then(
    () => false,
    () => true,
  );

describe('stopIn, through the stray guard', { timeout: 90_000 }, () => {
  it('stops what was started in the folder, and what that started, and nothing else', async () => {
    const dir = fx.work;
    const inside = begin(dir, dir);
    const other = begin(fx.root, fx.root);
    const noFolder = begin(fx.root, undefined);
    // The one in the folder starts a child of its own, which writes its number down.
    const parent = begin(
      dir,
      dir,
      `const c=require('child_process').spawn(process.execPath,['-e','${HOLD}'],{stdio:'ignore'});require('fs').writeFileSync('child.pid',String(c.pid));${HOLD}`,
    );
    expect(
      await until(async () => (await readFile(join(dir, 'child.pid'), 'utf8').catch(() => '')) !== ''),
    ).toBe(true);
    const grandchild = Number(await readFile(join(dir, 'child.pid'), 'utf8'));
    expect(pidAlive(grandchild)).toBe(true);

    const r = await stopIn(dir, { owned, waitMs: 5_000 });
    expect(r.stopped).toBeGreaterThanOrEqual(3);
    expect(r.left).toBe(0);
    expect(await until(() => !alive(inside) && !alive(parent))).toBe(true);
    expect(await until(() => !pidAlive(grandchild))).toBe(true);
    // A process started somewhere else, or not known to have started in a folder, is left alone.
    expect(alive(other)).toBe(true);
    expect(alive(noFolder)).toBe(true);
  });

  it('a folder named in other capitals or with a sub-folder is the same folder; a sibling with the same start is not', async () => {
    const dir = fx.work;
    const sub = begin(dir, join(dir, 'src'));
    const sibling = begin(fx.root, `${dir}-2`);
    await stopIn(dir.toUpperCase(), { owned, waitMs: 5_000 });
    // (case folds only where the disk does: on Windows the upper-case name finds it)
    if (process.platform === 'win32') expect(await until(() => !alive(sub))).toBe(true);
    else await stopIn(dir, { owned, waitMs: 5_000 });
    expect(await until(() => !alive(sub))).toBe(true);
    expect(alive(sibling)).toBe(true);
  });

  it('with nothing started there it does nothing, and does not read the process table', async () => {
    let reads = 0;
    const r = await stopIn(fx.work, {
      owned,
      readTable: async () => {
        reads += 1;
        return [];
      },
    });
    expect(r).toEqual({ stopped: 0, left: 0 });
    expect(reads).toBe(0);
  });

  it('trackProcess takes the folder a spawn site gives', () => {
    const child = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' });
    started.push(child);
    expect(() =>
      trackProcess(child, { name: 'node', owner: 'x', ownerLabel: 'x', folder: fx.work }),
    ).not.toThrow();
  });
});

describe('Discard and the daily tidy', { timeout: 120_000 }, () => {
  it('Discard stops what the run started in its folder first, then removes the folder', async () => {
    const { id, folder } = await bravo();
    const server = begin(folder, folder);
    expect(alive(server)).toBe(true);
    await finish(id);
    const res = await act(id, { op: 'discard', confirm_unmerged: true });
    expect(res.status).toBe(200);
    expect(await until(() => !alive(server))).toBe(true);
    expect(await gone(folder)).toBe(true);
    const card = (await res.json()) as { card: WorktreeCard };
    expect(card.card.status).toBe('discarded');
    expect(card.card.finishing_later ?? null).toBeNull();
  });

  it('the daily tidy stops them too, before it removes a merged run’s folder', async () => {
    const f = await fixture({
      deps: { tidyAfterDays: 0, stopProcesses: (folder: string) => stopIn(folder, { owned, waitMs: 5_000 }) },
    });
    try {
      f.runs.set('run_alpha1', 'live');
      f.runs.set('run_bravo2', 'live');
      await f.service.acquire({ runId: 'run_alpha1', engine: 'builtin', projectDir: f.work });
      const b = await f.service.acquire({ runId: 'run_bravo2', engine: 'builtin', projectDir: f.work });
      await writeFile(join(b.folder, 'm.txt'), 'm\n');
      const server = begin(b.folder, b.folder);
      f.runs.set('run_bravo2', 'completed');
      await f.service.act(b.worktree_id as string, { op: 'merge' });
      const out = await f.service.tidy();
      expect(out.removed).toBe(1);
      expect(await until(() => !alive(server))).toBe(true);
      expect(await gone(b.folder)).toBe(true);
    } finally {
      await f.cleanup();
    }
  });

  it('a process of another run in another folder is not touched by this run’s Discard', async () => {
    const { id, folder } = await bravo();
    const mine = begin(folder, folder);
    const theirs = begin(fx.work, fx.work);
    await finish(id);
    await act(id, { op: 'discard', confirm_unmerged: true });
    expect(await until(() => !alive(mine))).toBe(true);
    expect(alive(theirs)).toBe(true);
  });
});

describe('when the files are still held', { timeout: 120_000 }, () => {
  it('Discard does not fail: the card says it will finish later, the branch waits, and the next daily pass finishes it', async () => {
    const { id, folder } = await bravo();
    const branch = (await fx.service.card(id)).branch as string;
    await finish(id);
    removeFails = 5;
    const res = await act(id, { op: 'discard', confirm_unmerged: true });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { card: WorktreeCard };
    expect(body.card.status).toBe('discarded');
    expect(body.card.finishing_later).toMatch(/still in use/);
    expect(body.card.finishing_later).toMatch(/next daily pass/);
    // The work is not lost: the branch is still there until the folder is.
    expect(sh(fx.work, 'branch', '--list', branch).trim()).not.toBe('');
    // The next daily pass tries again, and this time it can.
    removeFails = 0;
    const out = await fx.service.tidy();
    expect(out.removed).toBeGreaterThanOrEqual(1);
    expect(await gone(folder)).toBe(true);
    expect(sh(fx.work, 'branch', '--list', branch).trim()).toBe('');
    expect(((await fx.service.card(id)) as WorktreeCard).finishing_later ?? null).toBeNull();
  });

  it('a pass that still cannot keeps trying on the next, and never throws', async () => {
    const { id } = await bravo();
    await finish(id);
    removeFails = 100;
    await act(id, { op: 'discard', confirm_unmerged: true });
    await expect(fx.service.tidy()).resolves.toBeDefined();
    expect((await fx.service.card(id)).finishing_later).toMatch(/daily pass/);
    removeFails = 0;
    await fx.service.tidy();
    expect((await fx.service.card(id)).finishing_later ?? null).toBeNull();
  });

  it.runIf(process.platform === 'win32')(
    'on Windows, a process that was not started by NVX Ancile and holds the folder is left alone, and the removal finishes once it lets go',
    async () => {
      const { id, folder } = await bravo();
      // Not registered: NVX Ancile did not start it, so it is never stopped (it holds the folder as its working folder).
      const stranger = spawn(process.execPath, ['-e', HOLD], {
        cwd: folder,
        stdio: 'ignore',
        windowsHide: true,
      });
      started.push(stranger);
      await finish(id);
      const res = await act(id, { op: 'discard', confirm_unmerged: true });
      expect(res.status).toBe(200);
      expect(alive(stranger)).toBe(true);
      stranger.kill();
      expect(await until(() => !alive(stranger))).toBe(true);
      await fx.service.tidy();
      expect(await gone(folder)).toBe(true);
    },
  );
});
