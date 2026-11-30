/**
 * RP2c item 3: Merge goes into the branch the run started from. The base branch is recorded at the start; when the
 * project folder is on another branch now, the card asks which to merge into; a merge, rebase, cherry-pick or revert
 * half done in the folder refuses with the reason. Real git in temporary folders, through the routes.
 */
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorktreeActionResult, WorktreeCard, WorktreeMergePreview } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Fixture, fixture, post, sh } from './helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await fixture();
});
afterEach(() => fx.cleanup());

const req = (runId: string) => ({
  runId,
  engine: 'claude-code',
  model: null,
  projectDir: fx.work,
  slug: 'login fix',
});

/** Bravo finished with one new file, started while the folder was on main; then the person moved to feature-x. */
async function finished(moveTo: string | null = 'feature-x') {
  fx.runs.set('run_alpha1', 'live');
  fx.runs.set('run_bravo2', 'live');
  await fx.service.acquire(req('run_alpha1'));
  const b = await fx.service.acquire(req('run_bravo2'));
  await writeFile(join(b.folder, 'bravo.txt'), 'from bravo\n');
  fx.runs.set('run_bravo2', 'completed');
  fx.runs.set('run_alpha1', 'completed');
  if (moveTo) sh(fx.work, 'switch', '-q', '-c', moveTo);
  return b.worktree_id as string;
}
const act = (id: string, body: unknown) => fx.app().request(`/worktrees/${id}/actions`, post(body));
const card = async (id: string) =>
  (await (await fx.app().request(`/worktrees/${id}`)).json()) as WorktreeCard;
const preview = async (id: string, into?: string) =>
  (await (
    await fx.app().request(`/worktrees/${id}/merge-preview${into ? `?into=${encodeURIComponent(into)}` : ''}`)
  ).json()) as WorktreeMergePreview;
const errorOf = async (r: Response) =>
  ((await r.json()) as { error: { code: string; hint: string; title: string } }).error;
const branchesList = () =>
  sh(fx.work, 'worktree', 'list', '--porcelain')
    .split('\n')
    .filter((l) => l.startsWith('worktree '));

describe('the base branch is recorded, and the card asks when the folder moved', { timeout: 120_000 }, () => {
  it('the card says where it started and where the folder is now', async () => {
    const id = await finished();
    const c = await card(id);
    expect(c.base_branch).toBe('main');
    expect(c.merge_target).toEqual({ started_on: 'main', now_on: 'feature-x' });
    expect(c.merge_blocked).toBeNull();
  });

  it('with the folder where the run started there is nothing to ask', async () => {
    const id = await finished(null);
    expect((await card(id)).merge_target).toBeNull();
    const done = (await (await act(id, { op: 'merge' })).json()) as WorktreeActionResult;
    expect(done.card.status).toBe('merged');
    expect(sh(fx.work, 'show', 'main:bravo.txt')).toBe('from bravo\n');
  });

  it('a merge that does not say where is not guessed: it asks which, in words', async () => {
    const id = await finished();
    const r = await act(id, { op: 'merge' });
    expect(r.status).toBe(409);
    const e = await errorOf(r);
    expect(e.code).toBe('worktree.choose_target');
    expect(e.title).toMatch(/main.*where it started.*feature-x.*where you are now/s);
    expect((await card(id)).status).toBe('finished');
  });

  it('merging into where it started changes that branch only: the folder stays on its own branch, untouched', async () => {
    const id = await finished();
    await writeFile(join(fx.work, 'mine.txt'), 'my work in progress\n');
    const featureTip = sh(fx.work, 'rev-parse', 'feature-x').trim();
    const done = (await (await act(id, { op: 'merge', into: 'main' })).json()) as WorktreeActionResult;
    expect(done.card.status).toBe('merged');
    expect(done.merge?.conflicts).toEqual([]);
    expect(sh(fx.work, 'show', 'main:bravo.txt')).toBe('from bravo\n');
    expect(sh(fx.work, 'rev-parse', 'feature-x').trim()).toBe(featureTip);
    expect(sh(fx.work, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('feature-x');
    expect(await readFile(join(fx.work, 'mine.txt'), 'utf8')).toBe('my work in progress\n');
    await expect(stat(join(fx.work, 'bravo.txt'))).rejects.toThrow();
    // No folder was left behind for the merge: only the project and the run's own.
    expect(branchesList()).toHaveLength(2);
  });

  it('merging into where you are now is the old merge', async () => {
    const id = await finished();
    const done = (await (await act(id, { op: 'merge', into: 'feature-x' })).json()) as WorktreeActionResult;
    expect(done.card.status).toBe('merged');
    expect(await readFile(join(fx.work, 'bravo.txt'), 'utf8')).toBe('from bravo\n');
    expect(sh(fx.work, 'rev-parse', 'main').trim()).not.toBe(sh(fx.work, 'rev-parse', 'feature-x').trim());
  });

  it('a branch it was not offered is refused, the same way', async () => {
    const id = await finished();
    sh(fx.work, 'branch', 'other');
    const r = await act(id, { op: 'merge', into: 'other' });
    expect((await errorOf(r)).code).toBe('worktree.choose_target');
  });

  it('a conflict in the branch it started on stops cleanly: nothing changes there, and nothing is left half done', async () => {
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1'));
    const b = await fx.service.acquire(req('run_bravo2'));
    await writeFile(join(b.folder, 'a.txt'), 'bravo line\ntwo\nthree\nfour\nfive\nsix\nseven\n');
    fx.runs.set('run_bravo2', 'completed');
    fx.runs.set('run_alpha1', 'completed');
    await fx.commit('a.txt', 'main line\ntwo\nthree\nfour\nfive\nsix\nseven\n', 'main changes a');
    sh(fx.work, 'switch', '-q', '-c', 'feature-x');
    const mainTip = sh(fx.work, 'rev-parse', 'main').trim();
    const done = (await (
      await act(b.worktree_id as string, { op: 'merge', into: 'main', acknowledge_overlap: true })
    ).json()) as WorktreeActionResult;
    expect(done.merge?.conflicts).toEqual(['a.txt']);
    expect(done.card.status).not.toBe('merged');
    expect(sh(fx.work, 'rev-parse', 'main').trim()).toBe(mainTip);
    expect(branchesList()).toHaveLength(2);
    expect(sh(fx.work, 'status', '--porcelain').trim()).toBe('');
  });

  it('the preview can be asked for either branch', async () => {
    const id = await finished();
    const there = await preview(id, 'main');
    expect(there).toMatchObject({ into: 'main', state: 'fast_forward', commits: 1 });
    const here = await preview(id, 'feature-x');
    expect(here.into).toBe('feature-x');
    // Without a choice it says where it would go and why it needs one.
    const none = await preview(id);
    expect(none.message).toMatch(/started on main.*feature-x/);
  });

  it('when the branch it started on is gone there is nothing to choose: it merges where you are, and says so', async () => {
    const id = await finished();
    sh(fx.work, 'branch', '-q', '-D', 'main');
    const c = await card(id);
    expect(c.merge_target).toBeNull();
    const done = (await (await act(id, { op: 'merge' })).json()) as WorktreeActionResult;
    expect(done.card.status).toBe('merged');
  });

  it('a detached folder can still send it to the branch it started on', async () => {
    const id = await finished(null);
    sh(fx.work, 'checkout', '-q', '--detach');
    const c = await card(id);
    expect(c.merge_target).toEqual({ started_on: 'main', now_on: null });
    const plain = await act(id, { op: 'merge' });
    expect((await errorOf(plain)).code).toBe('worktree.no_branch');
    const done = (await (await act(id, { op: 'merge', into: 'main' })).json()) as WorktreeActionResult;
    expect(done.card.status).toBe('merged');
    expect(sh(fx.work, 'show', 'main:bravo.txt')).toBe('from bravo\n');
  });
});

describe('a merge, rebase, cherry-pick or revert half done in the folder', { timeout: 120_000 }, () => {
  /** Leaves the folder in the middle of a merge that stopped on a conflict. */
  async function midMerge() {
    await fx.commit('a.txt', 'on main\ntwo\nthree\nfour\nfive\nsix\nseven\n', 'main edit');
    sh(fx.work, 'switch', '-q', '-c', 'side', 'HEAD~1');
    await fx.commit('a.txt', 'on side\ntwo\nthree\nfour\nfive\nsix\nseven\n', 'side edit');
    try {
      sh(fx.work, 'merge', 'main');
    } catch {
      /* the conflict is the point */
    }
  }

  it('refuses with the reason, in every way it can be asked, and offers nothing', async () => {
    const id = await finished(null);
    await midMerge();
    const c = await card(id);
    expect(c.merge_blocked).toMatch(/merge is half done in your folder/);
    const r = await act(id, { op: 'merge', into: 'main' });
    expect(r.status).toBe(409);
    const e = await errorOf(r);
    expect(e.code).toBe('worktree.busy');
    expect(e.title).toMatch(/merge is half done/);
    expect(e.hint).toMatch(/Finish or abort/);
    expect((await preview(id)).message).toMatch(/merge is half done/);
    expect((await card(id)).status).toBe('finished');
  });

  it('a revert half done says its own name', async () => {
    const id = await finished(null);
    await fx.commit('a.txt', 'second\ntwo\nthree\nfour\nfive\nsix\nseven\n', 'second');
    const early = sh(fx.work, 'rev-parse', 'HEAD~1').trim();
    try {
      sh(fx.work, 'revert', '--no-edit', early);
    } catch {
      /* conflict */
    }
    expect((await card(id)).merge_blocked).toMatch(/revert is half done/);
    sh(fx.work, 'revert', '--abort');
    expect((await card(id)).merge_blocked).toBeNull();
  });
});
