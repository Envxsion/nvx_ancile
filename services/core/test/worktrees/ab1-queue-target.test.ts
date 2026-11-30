/**
 * AB1 follow-up (product decision 4 of RP2c): the merge queue merges into the branch the run started from, as the card's
 * Merge already does, and asks when the folder has moved to another branch. Real git in temporary folders.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { WorktreeAction } from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { type Fixture, fixture, sh } from './helpers';

let fx: Fixture;
let ran: { command: string; cwd: string }[] = [];

async function start() {
  ran = [];
  fx = await fixture({
    deps: {
      runCommand: async (c) => {
        ran.push(c);
        return { code: 0, output: 'ok' };
      },
    },
  });
  await fx.commit('.ancile/worktree.json', JSON.stringify({ checks: ['npm test'] }), 'list');
}
afterEach(() => fx?.cleanup());

/** A run that worked in its own folder, wrote one file (or what `work` does) and finished. */
async function finishedRun(id = 'run_q1', work?: (folder: string) => Promise<void>) {
  fx.runs.set(id, 'live');
  const got = await fx.service.acquire({
    runId: id,
    engine: 'builtin',
    model: null,
    projectDir: fx.work,
    slug: id,
    parallel: true,
  });
  await (work ?? ((f) => writeFile(join(f, 'feature.txt'), 'from the run\n')))(got.folder);
  fx.runs.set(id, 'completed');
  await fx.service.card(got.worktree_id as string);
  return got;
}
const branchOf = (dir: string) => sh(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
const has = (dir: string, branch: string, file: string) => {
  try {
    return sh(dir, 'cat-file', '-e', `${branch}:${file}`) !== null;
  } catch {
    return false;
  }
};
const queue = (id: string | null, into?: string) =>
  fx.service.act(id as string, { op: 'queue', ...(into && { into }) });

describe('the merge queue goes where the run started', { timeout: 120_000 }, () => {
  it('the queue action takes the branch to merge into', () => {
    expect(WorktreeAction.safeParse({ op: 'queue', into: 'main' }).success).toBe(true);
    expect(WorktreeAction.safeParse({ op: 'queue' }).success).toBe(true);
    expect(WorktreeAction.safeParse({ op: 'queue', into: '' }).success).toBe(false);
  });

  it('a folder that has not moved: the queue merges into that branch, as before', async () => {
    await start();
    const got = await finishedRun();
    const out = await queue(got.worktree_id);
    expect(out.card.queue?.state).toBe('merged');
    expect(has(fx.work, 'main', 'feature.txt')).toBe(true);
  });

  it('the folder moved to another branch: it asks which, and nothing is merged anywhere', async () => {
    await start();
    const got = await finishedRun();
    sh(fx.work, 'switch', '-c', 'feature-x');
    const out = await queue(got.worktree_id);
    expect(out.card.queue?.state).toBe('needs_resolution');
    expect(out.card.queue?.note).toContain('main');
    expect(out.card.queue?.note).toContain('feature-x');
    expect(out.card.queue?.note).toMatch(/where it started/);
    // The card says the same through the fields it already has, so its buttons can offer both.
    expect(out.card.merge_target).toEqual({ started_on: 'main', now_on: 'feature-x' });
    expect(has(fx.work, 'main', 'feature.txt')).toBe(false);
    expect(has(fx.work, 'feature-x', 'feature.txt')).toBe(false);
    expect(branchOf(fx.work)).toBe('feature-x');
  });

  it('into the branch it started from while the folder is on another: merged there, the folder untouched', async () => {
    await start();
    const got = await finishedRun();
    sh(fx.work, 'switch', '-c', 'feature-x');
    await writeFile(join(fx.work, 'uncommitted.txt'), 'mine\n');
    const out = await queue(got.worktree_id, 'main');
    expect(out.card.queue?.state).toBe('merged');
    expect(out.card.queue?.note).toContain('Merged into main');
    expect(has(fx.work, 'main', 'feature.txt')).toBe(true);
    expect(has(fx.work, 'feature-x', 'feature.txt')).toBe(false);
    // The person's folder stays on its branch, with its own uncommitted file, and no folder is left behind.
    expect(branchOf(fx.work)).toBe('feature-x');
    expect(await readFile(join(fx.work, 'uncommitted.txt'), 'utf8')).toBe('mine\n');
    expect(await readFile(join(fx.work, 'feature.txt'), 'utf8').catch(() => null)).toBeNull();
    expect(sh(fx.work, 'worktree', 'list')).not.toMatch(/merge-/);
    // The checks ran before the merge, and again on the merged result (in the run's own folder).
    expect(ran.length).toBeGreaterThanOrEqual(2);
    expect(ran.every((c) => c.cwd !== fx.work)).toBe(true);
    expect((await readdir(join(fx.service.store.root))).filter((n) => n.startsWith('merge-'))).toEqual([]);
  });

  it('into the branch the folder is on now, when that is what the person chose', async () => {
    await start();
    const got = await finishedRun();
    sh(fx.work, 'switch', '-c', 'feature-x');
    const out = await queue(got.worktree_id, 'feature-x');
    expect(out.card.queue?.state).toBe('merged');
    expect(has(fx.work, 'feature-x', 'feature.txt')).toBe(true);
    expect(has(fx.work, 'main', 'feature.txt')).toBe(false);
  });

  it('a branch that is neither where it started nor where the folder is now is refused, in words', async () => {
    await start();
    const got = await finishedRun();
    sh(fx.work, 'switch', '-c', 'feature-x');
    sh(fx.work, 'branch', 'release');
    await expect(queue(got.worktree_id, 'release')).rejects.toThrow(/where it started/);
    expect(has(fx.work, 'release', 'feature.txt')).toBe(false);
  });

  it('the branch it started from is gone: it goes where the folder is, and the card has nothing to ask', async () => {
    await start();
    const got = await finishedRun();
    sh(fx.work, 'switch', '-c', 'feature-x');
    sh(fx.work, 'branch', '-D', 'main');
    const out = await queue(got.worktree_id);
    expect(out.card.queue?.state).toBe('merged');
    expect(has(fx.work, 'feature-x', 'feature.txt')).toBe(true);
  });

  it('a folder on no branch (detached) asks too, and merging into where it started still works', async () => {
    await start();
    const got = await finishedRun();
    sh(fx.work, 'switch', '--detach');
    const asked = await queue(got.worktree_id);
    expect(asked.card.queue?.state).toBe('needs_resolution');
    expect(asked.card.queue?.note).toContain('main');
    const out = await queue(got.worktree_id, 'main');
    expect(out.card.queue?.state).toBe('merged');
    expect(has(fx.work, 'main', 'feature.txt')).toBe(true);
  });

  it('a conflict with the branch it started from stops cleanly: nothing is half done in the folder or the target', async () => {
    await start();
    const edited = 'RUN\ntwo\nthree\nfour\nfive\nsix\nseven\n';
    const got = await finishedRun('run_q2', (f) => writeFile(join(f, 'a.txt'), edited));
    // main changes the same line after the run started.
    await fx.commit('a.txt', 'MAIN\ntwo\nthree\nfour\nfive\nsix\nseven\n', 'main edits a');
    sh(fx.work, 'switch', '-c', 'feature-x');
    const out = await queue(got.worktree_id, 'main');
    expect(out.card.queue?.state).toBe('needs_resolution');
    expect(out.card.queue?.conflicts).toContain('a.txt');
    expect(branchOf(fx.work)).toBe('feature-x');
    expect(sh(fx.work, 'status', '--porcelain').trim()).toBe('');
    expect(sh(fx.work, 'show', 'main:a.txt')).toContain('MAIN');
  });
});
