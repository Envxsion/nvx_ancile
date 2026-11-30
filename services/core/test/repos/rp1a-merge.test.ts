/**
 * RP1a item 2: merge one branch into the current one, with the conflicting files listed before you start;
 * a merge that stops on conflicts leaves a clear state with Abort. Real git in temporary folders.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { MergePreview } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RepoService } from '../../src/repos/service';
import { MemorySettings } from '../../src/settings';
import { type Fixture, fixture, post, sh } from './rp1a-helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await fixture();
  await fx.add();
});
afterEach(() => fx.cleanup());

const preview = async (branch: string) =>
  (await (
    await fx.app().request(`/repos/${fx.id}/merge-preview?branch=${encodeURIComponent(branch)}`)
  ).json()) as MergePreview;
const act = (body: unknown) => fx.app().request(`/repos/${fx.id}/actions`, post(body));

/** main and `side` both change a.txt and b.txt; only a.txt clashes. */
async function conflictingBranches() {
  await fx.commit('a.txt', 'base\n', 'base a');
  await fx.commit('b.txt', 'base b\n', 'base b');
  sh(fx.work, 'switch', '-q', '-c', 'side');
  await fx.commit('a.txt', 'side\n', 'side edits a');
  await fx.commit('c.txt', 'only on side\n', 'side adds c');
  sh(fx.work, 'switch', '-q', 'main');
  await fx.commit('a.txt', 'main\n', 'main edits a');
}

describe('the merge preview', { timeout: 60_000 }, () => {
  it('lists the conflicting files before anything is touched', async () => {
    await conflictingBranches();
    const before = sh(fx.work, 'rev-parse', 'HEAD').trim();
    const p = await preview('side');
    expect(p).toMatchObject({
      supported: true,
      state: 'conflicts',
      conflicts: ['a.txt'],
      commits: 2,
      into: 'main',
    });
    // Nothing moved: same commit, clean work tree, no merge in progress.
    expect(sh(fx.work, 'rev-parse', 'HEAD').trim()).toBe(before);
    expect(sh(fx.work, 'status', '--porcelain').trim()).toBe('');
    expect((await fx.repos.status(fx.id)).operation).toBeNull();
  });

  it('says clean, fast-forward and already merged', async () => {
    sh(fx.work, 'switch', '-q', '-c', 'clean');
    await fx.commit('x.txt', 'x\n', 'adds x');
    sh(fx.work, 'switch', '-q', 'main');
    // main has not moved: a fast-forward.
    expect(await preview('clean')).toMatchObject({ state: 'fast_forward', conflicts: [], commits: 1 });
    // main moves in another file: a clean merge.
    await fx.commit('y.txt', 'y\n', 'adds y');
    expect(await preview('clean')).toMatchObject({ state: 'clean', conflicts: [], commits: 1 });
    // Merged already.
    expect((await act({ op: 'merge', branch: 'clean' })).status).toBe(200);
    expect(await preview('clean')).toMatchObject({ state: 'up_to_date', commits: 0 });
  });

  it('with Git older than 2.38 says "Update Git to preview conflicts" and still lets the merge run', async () => {
    await conflictingBranches();
    const old = new RepoService({
      settings: new MemorySettings(),
      pollMs: 0,
      gitVersion: async () => ({ major: 2, minor: 37, text: '2.37.1' }),
    });
    const { id } = await old.add(fx.work);
    const p = await old.mergePreview(id, 'side');
    expect(p).toMatchObject({
      supported: false,
      message: 'Update Git to preview conflicts',
      git_version: '2.37.1',
      conflicts: [],
    });
    await expect(old.act(id, { op: 'merge', branch: 'side' })).resolves.toMatchObject({
      ok: true,
      conflicts: ['a.txt'],
    });
  });

  it('refuses a branch that does not exist and a branch name git could read as an option', async () => {
    expect((await fx.app().request(`/repos/${fx.id}/merge-preview?branch=nope`)).status).toBe(404);
    expect((await fx.app().request(`/repos/${fx.id}/merge-preview?branch=--abort`)).status).toBe(400);
    expect((await act({ op: 'merge', branch: '--squash' })).status).toBe(400);
  });
});

describe('a merge that stops on conflicts', { timeout: 60_000 }, () => {
  it('leaves a clear state, disables Sync, and Abort puts everything back', async () => {
    await conflictingBranches();
    const before = sh(fx.work, 'rev-parse', 'HEAD').trim();
    const res = await act({ op: 'merge', branch: 'side' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; conflicts: string[] };
    expect(body.conflicts).toEqual(['a.txt']);

    const status = await fx.repos.status(fx.id);
    expect(status.operation).toBe('merge');
    expect(status.files.some((f) => f.path === 'a.txt' && f.staged === 'U')).toBe(true);
    expect(await readFile(join(fx.work, 'a.txt'), 'utf8')).toContain('<<<<<<<');
    // The non-conflicting file from the other branch came in already.
    expect(await readFile(join(fx.work, 'c.txt'), 'utf8')).toBe('only on side\n');

    const sync = (await (await fx.app().request(`/repos/${fx.id}/sync`)).json()) as {
      action: string;
      disabled_reason: string;
    };
    expect(sync).toMatchObject({ action: 'none' });
    expect(sync.disabled_reason).toMatch(/merge/);

    expect((await act({ op: 'merge_abort' })).status).toBe(200);
    expect(sh(fx.work, 'rev-parse', 'HEAD').trim()).toBe(before);
    expect(await readFile(join(fx.work, 'a.txt'), 'utf8')).toBe('main\n');
    expect((await fx.repos.status(fx.id)).operation).toBeNull();
  });

  it('Abort with nothing to abort says so, and a clean merge makes a merge commit', async () => {
    const none = await act({ op: 'merge_abort' });
    expect(none.status).toBe(409);
    expect(((await none.json()) as { error: { code: string } }).error.code).toBe('repo.no_merge');

    sh(fx.work, 'switch', '-q', '-c', 'feature');
    await fx.commit('f.txt', 'f\n', 'adds f');
    sh(fx.work, 'switch', '-q', 'main');
    await fx.commit('m.txt', 'm\n', 'adds m');
    const ok = await act({ op: 'merge', branch: 'feature' });
    expect(((await ok.json()) as { conflicts?: string[] }).conflicts).toBeUndefined();
    expect(sh(fx.work, 'log', '-1', '--format=%P').trim().split(' ')).toHaveLength(2);
  });
});
