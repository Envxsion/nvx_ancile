/**
 * RP1a item 4: switching branch with changes asks: bring my changes, or leave them on this branch (a tagged
 * stash, offered back when you return). Real git, through the routes the Cockpit uses.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { StashEntry } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Fixture, fixture, post, sh } from './rp1a-helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await fixture();
  await fx.add();
  await fx.commit('shared.txt', 'one\ntwo\nthree\n', 'adds shared');
  sh(fx.work, 'branch', 'other');
});
afterEach(() => fx.cleanup());

const act = (body: unknown) => fx.app().request(`/repos/${fx.id}/actions`, post(body));
const stashes = async (branch?: string) =>
  (await (await fx.app().request(`/repos/${fx.id}/stashes${branch ? `?branch=${branch}` : ''}`)).json()) as {
    items: StashEntry[];
  };
const dirty = async () => {
  await fx.write('README.md', '# Hello\nedited\n');
  await fx.write('new.txt', 'brand new\n');
};

describe('leave my changes on this branch', { timeout: 60_000 }, () => {
  it('stashes them with a tag, switches, and offers them back when you return', async () => {
    await dirty();
    const res = await act({ op: 'switch', branch: 'other', changes: 'leave' });
    expect(res.status).toBe(200);
    const s = await fx.repos.status(fx.id);
    expect(s.branch).toBe('other');
    expect(s.files).toEqual([]);
    expect(await readFile(join(fx.work, 'README.md'), 'utf8')).toBe('# Hello\n');

    // Not offered on the branch it was not left on.
    expect((await stashes()).items).toEqual([]);

    // Back on main: the changes are offered, with the files they hold.
    expect((await act({ op: 'switch', branch: 'main' })).status).toBe(200);
    const back = (await stashes()).items;
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ branch: 'main' });
    expect([...(back[0]?.files ?? [])].sort()).toEqual(['README.md', 'new.txt']);

    const applied = await act({ op: 'stash_apply', sha: back[0]?.sha });
    expect(applied.status).toBe(200);
    expect(await readFile(join(fx.work, 'README.md'), 'utf8')).toBe('# Hello\nedited\n');
    expect(await readFile(join(fx.work, 'new.txt'), 'utf8')).toBe('brand new\n');
    expect((await stashes()).items).toEqual([]);
    expect(sh(fx.work, 'stash', 'list').trim()).toBe('');
  });

  it('keeps one tag per branch: what was left on another branch is not offered here', async () => {
    await dirty();
    await act({ op: 'switch', branch: 'other', changes: 'leave' });
    await fx.write('other-only.txt', 'x\n');
    await act({ op: 'switch', branch: 'main', changes: 'leave' });
    const onMain = (await stashes('main')).items;
    expect(onMain).toHaveLength(1);
    expect([...(onMain[0]?.files ?? [])].sort()).toEqual(['README.md', 'new.txt']);
    const onOther = (await stashes('other')).items;
    expect(onOther).toHaveLength(1);
    expect(onOther[0]?.files).toEqual(['other-only.txt']);
  });

  it('a clean work tree makes no stash, and the person own stashes are never touched or listed', async () => {
    sh(fx.work, 'stash', 'list');
    await fx.write('mine.txt', 'my own stash\n');
    sh(fx.work, 'add', '-A');
    sh(fx.work, 'stash', 'push', '-q', '-m', 'mine');
    expect((await act({ op: 'switch', branch: 'other', changes: 'leave' })).status).toBe(200);
    expect(sh(fx.work, 'stash', 'list').trim().split('\n')).toHaveLength(1);
    expect((await stashes('main')).items).toEqual([]);
  });
});

describe('bring my changes along', { timeout: 60_000 }, () => {
  it('carries changes that do not clash, and leaves no stash behind', async () => {
    sh(fx.work, 'switch', '-q', 'other');
    await fx.commit('other.txt', 'on other\n', 'other file');
    sh(fx.work, 'switch', '-q', 'main');
    await dirty();
    expect((await act({ op: 'switch', branch: 'other', changes: 'bring' })).status).toBe(200);
    const s = await fx.repos.status(fx.id);
    expect(s.branch).toBe('other');
    expect(s.files.map((f) => f.path).sort()).toEqual(['README.md', 'new.txt']);
    expect(sh(fx.work, 'stash', 'list').trim()).toBe('');
  });

  it('puts everything back and says so when the changes would clash with the other branch', async () => {
    sh(fx.work, 'switch', '-q', 'other');
    await fx.commit('shared.txt', 'one\nTWO ON OTHER\nthree\n', 'other edits shared');
    sh(fx.work, 'switch', '-q', 'main');
    await fx.write('shared.txt', 'one\nTWO ON MAIN\nthree\n');
    await fx.write('new.txt', 'untracked\n');

    const res = await act({ op: 'switch', branch: 'other', changes: 'bring' });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('repo.switch_conflict');
    // Still on main, with the changes exactly as they were and no stash left over.
    const s = await fx.repos.status(fx.id);
    expect(s.branch).toBe('main');
    expect(s.operation).toBeNull();
    expect(await readFile(join(fx.work, 'shared.txt'), 'utf8')).toBe('one\nTWO ON MAIN\nthree\n');
    expect(await readFile(join(fx.work, 'new.txt'), 'utf8')).toBe('untracked\n');
    expect(sh(fx.work, 'stash', 'list').trim()).toBe('');
  });

  it('with no choice made it is still plain git: it carries what it can and refuses what it cannot', async () => {
    sh(fx.work, 'switch', '-q', 'other');
    await fx.commit('shared.txt', 'one\nTWO ON OTHER\nthree\n', 'other edits shared');
    sh(fx.work, 'switch', '-q', 'main');
    await fx.write('shared.txt', 'one\nTWO ON MAIN\nthree\n');
    const res = await act({ op: 'switch', branch: 'other' });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { hint: string } }).error.hint).toMatch(/changes/i);
  });
});
