/**
 * RP1a item 5: compare two branches: commits ahead and behind, and the files changed between them.
 */
import type { BranchCompare } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Fixture, fixture, sh } from './rp1a-helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await fixture();
  await fx.add();
});
afterEach(() => fx.cleanup());

const compare = async (base: string, head: string) => {
  const res = await fx
    .app()
    .request(`/repos/${fx.id}/compare?base=${encodeURIComponent(base)}&head=${encodeURIComponent(head)}`);
  return { status: res.status, body: (await res.json()) as BranchCompare & { error?: { code: string } } };
};

describe('compare branches', { timeout: 60_000 }, () => {
  it('counts commits each way and lists the files the head branch changed since it left the base', async () => {
    await fx.commit('keep.txt', 'a\nb\nc\n', 'adds keep');
    await fx.commit('old name.txt', 'one\ntwo\nthree\nfour\nfive\nsix\n', 'adds old name');
    sh(fx.work, 'switch', '-q', '-c', 'feature');
    await fx.commit('keep.txt', 'a\nB\nc\nd\n', 'edits keep');
    await fx.commit('new.txt', 'n\n', 'adds new');
    sh(fx.work, 'mv', 'old name.txt', 'renamed.txt');
    sh(fx.work, 'commit', '-q', '-m', 'renames the old file');
    sh(fx.work, 'switch', '-q', 'main');
    await fx.commit('main-only.txt', 'm\n', 'main moves on');

    const { status, body } = await compare('main', 'feature');
    expect(status).toBe(200);
    expect(body).toMatchObject({ base: 'main', head: 'feature', ahead: 3, behind: 1 });
    expect(body.commits_ahead.map((c) => c.subject)).toEqual([
      'renames the old file',
      'adds new',
      'edits keep',
    ]);
    expect(body.commits_behind.map((c) => c.subject)).toEqual(['main moves on']);

    const files = Object.fromEntries(body.files.map((f) => [f.path, f]));
    expect(Object.keys(files).sort()).toEqual(['keep.txt', 'new.txt', 'renamed.txt']);
    expect(files['keep.txt']).toMatchObject({ status: 'M', additions: 2, deletions: 1 });
    expect(files['new.txt']).toMatchObject({ status: 'A', additions: 1, deletions: 0 });
    expect(files['renamed.txt']).toMatchObject({ status: 'R', from: 'old name.txt' });
    // main's own file is not "changed by feature".
    expect(files['main-only.txt']).toBeUndefined();
  });

  it('works against a remote branch and says so when the two are the same', async () => {
    await fx.repos.act(fx.id, { op: 'push' });
    const same = await compare('main', 'origin/main');
    expect(same.body).toMatchObject({
      ahead: 0,
      behind: 0,
      files: [],
      commits_ahead: [],
      commits_behind: [],
    });
  });

  it('refuses names git could read as options, and branches that do not exist', async () => {
    expect((await compare('--stat', 'main')).status).toBe(400);
    const missing = await compare('main', 'nope');
    expect(missing.status).toBe(404);
    expect(missing.body.error?.code).toBe('repo.no_such_branch');
  });

  it('caps a huge comparison and says it was cut short', async () => {
    sh(fx.work, 'switch', '-q', '-c', 'big');
    for (let i = 0; i < 12; i++) await fx.write(`f${i}.txt`, `${i}\n`);
    sh(fx.work, 'add', '.');
    sh(fx.work, 'commit', '-q', '-m', 'many files');
    const res = await fx.repos.compare(fx.id, 'main', 'big', { maxFiles: 5, maxCommits: 5 });
    expect(res.files).toHaveLength(5);
    expect(res.truncated).toBe(true);
  });
});
