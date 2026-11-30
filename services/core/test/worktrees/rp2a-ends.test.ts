/**
 * RP2a items 3 (trailers), 4 (when a run ends: review, merge with the base check, keep, discard, interrupted)
 * and 5 (clean-up), through the service and its routes. Real git in temporary folders.
 */
import { lstat, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorktreeActionResult, WorktreeCard } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Fixture, fixture, post, sh } from './helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await fixture();
});
afterEach(() => fx.cleanup());

const req = (runId: string, extra: Record<string, unknown> = {}) => ({
  runId,
  engine: 'claude-code',
  model: null,
  projectDir: fx.work,
  slug: 'login fix',
  ...extra,
});

/** Run alpha holds the folder in place; bravo gets a worktree. Returns bravo's. */
async function second() {
  fx.runs.set('run_alpha1', 'live');
  fx.runs.set('run_bravo2', 'live');
  await fx.service.acquire(req('run_alpha1'));
  return fx.service.acquire(req('run_bravo2'));
}
const act = (id: string, body: unknown) => fx.app().request(`/worktrees/${id}/actions`, post(body));
const card = async (id: string) =>
  (await (await fx.app().request(`/worktrees/${id}`)).json()) as WorktreeCard;

describe('a run that ends', { timeout: 90_000 }, () => {
  it('saves what it left as a commit with run, engine and model trailers; the card is Finished', async () => {
    const b = await second();
    expect((await card(b.worktree_id as string)).status).toBe('running');
    await writeFile(join(b.folder, 'b.txt'), 'changed by bravo\n');
    await writeFile(join(b.folder, 'new.txt'), 'new\n');
    fx.runs.set('run_bravo2', 'completed');

    const c = await card(b.worktree_id as string);
    expect(c.status).toBe('finished');
    expect(c.changes).toMatchObject({ commits: 1, files: 2, uncommitted: false, unmerged: true });
    expect(c.offers).toEqual(['review', 'merge', 'keep', 'discard', 'queue']);
    expect(c.not_sandbox).toMatch(/not a sandbox/);
    const message = sh(fx.work, 'log', '-1', '--format=%B', c.branch as string);
    expect(message).toMatch(/^Ancile-Run: run_bravo2$/m);
    expect(message).toMatch(/^Ancile-Author: agent:run_bravo2$/m);
    expect(message).toMatch(/^Ancile-Model: anthropic\/claude-test$/m);
    expect(message).toMatch(/^Ancile-Engine: claude-code$/m);
  });

  it('a link in the folder is never committed as a file', async () => {
    await fx.write('node_modules/dep/i.js', 'x\n');
    const b = await second();
    await writeFile(join(b.folder, 'b.txt'), 'x\n');
    fx.runs.set('run_bravo2', 'completed');
    const c = await card(b.worktree_id as string);
    const tree = sh(fx.work, 'ls-tree', '-r', '--name-only', c.branch as string);
    expect(tree).not.toMatch(/node_modules/);
    expect(sh(fx.work, 'show', `${c.branch}:b.txt`)).toBe('x\n');
    expect((await lstat(join(b.folder, 'node_modules'))).isSymbolicLink()).toBe(true);
  });

  it('review lists the files and the commit, who made it', async () => {
    const b = await second();
    await writeFile(join(b.folder, 'b.txt'), 'bravo\n');
    fx.runs.set('run_bravo2', 'completed');
    const res = (await (await act(b.worktree_id as string, { op: 'review' })).json()) as WorktreeActionResult;
    expect(res.review?.files).toEqual([expect.objectContaining({ path: 'b.txt', status: 'M' })]);
    expect(res.review?.commits).toEqual([expect.objectContaining({ who: 'agent:run_bravo2' })]);
  });

  it('a run stopped mid-write is Interrupted, its partial work saved on the branch and nothing removed', async () => {
    const b = await second();
    await writeFile(join(b.folder, 'half.txt'), 'half writ');
    fx.runs.set('run_bravo2', 'ended');
    const c = await card(b.worktree_id as string);
    expect(c.status).toBe('interrupted');
    expect(c.offers).toContain('review');
    expect(sh(fx.work, 'show', `${c.branch}:half.txt`)).toBe('half writ');
    expect(await readFile(join(b.folder, 'half.txt'), 'utf8')).toBe('half writ');
  });

  it('a run Core lost track of (a restart) is Interrupted too', async () => {
    const b = await second();
    await writeFile(join(b.folder, 'half.txt'), 'x');
    fx.runs.delete('run_bravo2');
    expect((await card(b.worktree_id as string)).status).toBe('interrupted');
  });
});

describe('merge', { timeout: 90_000 }, () => {
  it('merges a clean run into the branch the folder is on; the card says Merged', async () => {
    const b = await second();
    await writeFile(join(b.folder, 'only-bravo.txt'), 'x\n');
    fx.runs.set('run_bravo2', 'completed');
    const res = (await (await act(b.worktree_id as string, { op: 'merge' })).json()) as WorktreeActionResult;
    expect(res.card.status).toBe('merged');
    expect(res.merge?.conflicts).toEqual([]);
    expect(await fx.read('only-bravo.txt')).toBe('x\n');
    expect(sh(fx.work, 'branch', '--merged', 'main')).toMatch(/ancile\/bravo2-login-fix/);
  });

  it('refuses while the run is still working', async () => {
    const b = await second();
    const r = await act(b.worktree_id as string, { op: 'merge' });
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe('worktree.running');
  });

  it('the base check: two runs that touched one file need an acknowledgement, and git still catches a real conflict', async () => {
    const b = await second();
    await writeFile(join(b.folder, 'a.txt'), 'ONE\ntwo\nthree\nfour\nfive\nsix\nseven\n');
    fx.runs.set('run_bravo2', 'completed');
    // Meanwhile the first run's work (or the person) lands on main and touches the same file, far away.
    await fx.commit('a.txt', 'one\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n', 'someone else edits a.txt');

    const preview = (await (await fx.app().request(`/worktrees/${b.worktree_id}/merge-preview`)).json()) as {
      overlap: string[];
      state: string;
      conflicts: string[];
    };
    expect(preview).toMatchObject({ overlap: ['a.txt'], state: 'clean', conflicts: [] });

    const refused = await act(b.worktree_id as string, { op: 'merge' });
    expect(refused.status).toBe(409);
    const body = (await refused.json()) as { error: { code: string; detail?: string } };
    expect(body.error.code).toBe('worktree.overlap');
    expect(body.error.detail).toContain('a.txt');
    expect(await fx.read('a.txt')).toContain('SEVEN');
    expect(await fx.read('a.txt')).not.toContain('ONE');

    const done = (await (
      await act(b.worktree_id as string, { op: 'merge', acknowledge_overlap: true })
    ).json()) as WorktreeActionResult;
    expect(done.card.status).toBe('merged');
    expect(await fx.read('a.txt')).toBe('ONE\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n');
  });

  it('a real conflict is previewed by file, and the merge stops half way for the resolver, not hidden', async () => {
    const b = await second();
    await writeFile(join(b.folder, 'a.txt'), 'bravo\n');
    fx.runs.set('run_bravo2', 'completed');
    await fx.commit('a.txt', 'main\n', 'main edits a.txt');
    const preview = (await (await fx.app().request(`/worktrees/${b.worktree_id}/merge-preview`)).json()) as {
      state: string;
      conflicts: string[];
    };
    expect(preview).toMatchObject({ state: 'conflicts', conflicts: ['a.txt'] });
    const done = (await (
      await act(b.worktree_id as string, { op: 'merge', acknowledge_overlap: true })
    ).json()) as WorktreeActionResult;
    expect(done.merge?.conflicts).toEqual(['a.txt']);
    expect(done.card.status).not.toBe('merged');
    expect(sh(fx.work, 'status', '--porcelain')).toMatch(/UU a\.txt/);
  });

  it('a merge finished by hand afterwards is noticed: the card says Merged', async () => {
    const b = await second();
    await writeFile(join(b.folder, 'x.txt'), 'x\n');
    fx.runs.set('run_bravo2', 'completed');
    const first = await card(b.worktree_id as string);
    sh(fx.work, 'merge', '--no-edit', first.branch as string);
    expect((await card(b.worktree_id as string)).status).toBe('merged');
  });
});

describe('keep and discard', { timeout: 90_000 }, () => {
  it('Keep leaves the branch and the folder as they are', async () => {
    const b = await second();
    await writeFile(join(b.folder, 'x.txt'), 'x\n');
    fx.runs.set('run_bravo2', 'completed');
    const res = (await (await act(b.worktree_id as string, { op: 'keep' })).json()) as WorktreeActionResult;
    expect(res.card.status).toBe('kept');
    expect(sh(fx.work, 'branch', '--list', 'ancile/*')).toMatch(/bravo2/);
    await expect(stat(b.folder)).resolves.toBeTruthy();
  });

  it('Discard refuses to drop work that is in no other branch, without a word from the person', async () => {
    const b = await second();
    await writeFile(join(b.folder, 'x.txt'), 'x\n');
    fx.runs.set('run_bravo2', 'completed');
    const refused = await act(b.worktree_id as string, { op: 'discard' });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('worktree.unmerged');
    await expect(stat(b.folder)).resolves.toBeTruthy();
    expect(sh(fx.work, 'branch', '--list', 'ancile/*')).toMatch(/bravo2/);
  });

  it('uncommitted work in a folder counts as work too (a run that ended before it could be saved)', async () => {
    const b = await second();
    fx.runs.set('run_bravo2', 'completed');
    await card(b.worktree_id as string);
    await writeFile(join(b.folder, 'late.txt'), 'late\n');
    const refused = await act(b.worktree_id as string, { op: 'discard' });
    expect(refused.status).toBe(409);
  });

  it("with confirmation it goes: the folder, the branch, and a link never takes the project's own folder with it", async () => {
    await fx.write('node_modules/dep/i.js', 'precious\n');
    const b = await second();
    await writeFile(join(b.folder, 'x.txt'), 'x\n');
    fx.runs.set('run_bravo2', 'completed');
    const tip = (await card(b.worktree_id as string)).branch as string;
    expect(sh(fx.work, 'show', `${tip}:x.txt`)).toBe('x\n');
    const res = (await (
      await act(b.worktree_id as string, { op: 'discard', confirm_unmerged: true })
    ).json()) as WorktreeActionResult;
    expect(res.card.status).toBe('discarded');
    await expect(stat(b.folder)).rejects.toThrow();
    expect(sh(fx.work, 'branch', '--list', tip).trim()).toBe('');
    expect(await readFile(join(fx.work, 'node_modules', 'dep', 'i.js'), 'utf8')).toBe('precious\n');
    expect(sh(fx.work, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
  });

  it('a run with nothing changed is discarded without asking', async () => {
    const b = await second();
    fx.runs.set('run_bravo2', 'completed');
    const c = await card(b.worktree_id as string);
    expect(c.changes).toMatchObject({ commits: 0, files: 0, unmerged: false });
    expect(c.offers).toEqual(['review', 'discard']);
    const res = (await (
      await act(b.worktree_id as string, { op: 'discard' })
    ).json()) as WorktreeActionResult;
    expect(res.card.status).toBe('discarded');
  });

  it('an unknown id is a plain not-found', async () => {
    const r = await fx.app().request('/worktrees/wt_nothere000');
    expect(r.status).toBe(404);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe('worktree.not_found');
  });
});

describe('a folder without git', { timeout: 90_000 }, () => {
  const startPlain = async () => {
    const plain = await fx.plain();
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1', { projectDir: plain }));
    const b = await fx.service.acquire(req('run_bravo2', { projectDir: plain }));
    return { plain, b };
  };

  it('gets a copy through the undo store, says so, and the two runs do not see each other', async () => {
    const { plain, b } = await startPlain();
    expect(b.mode).toBe('snapshot');
    expect(fx.checkpoints).toEqual([expect.objectContaining({ folder: plain, runId: 'run_bravo2' })]);
    const c = await card(b.worktree_id as string);
    expect(c.mode).toBe('snapshot');
    expect(c.notes.join(' ')).toMatch(/no git, so the run works on a copy/);
    await writeFile(join(b.folder, 'notes.txt'), 'bravo notes\n');
    expect(await readFile(join(plain, 'notes.txt'), 'utf8')).toBe('notes\n');
  });

  it('merge copies the changes back after a checkpoint; a file changed in the original meanwhile needs a yes', async () => {
    const { plain, b } = await startPlain();
    await writeFile(join(b.folder, 'src', 'app.txt'), 'bravo app\n');
    await writeFile(join(b.folder, 'added.txt'), 'added\n');
    fx.runs.set('run_bravo2', 'completed');
    const c = await card(b.worktree_id as string);
    expect(c.changes).toMatchObject({ files: 2, unmerged: true, overlap: [] });
    await new Promise((r) => setTimeout(r, 20));
    await writeFile(join(plain, 'src', 'app.txt'), 'someone else\n');
    const refused = await act(b.worktree_id as string, { op: 'merge' });
    expect(refused.status).toBe(409);
    const before = fx.checkpoints.length;
    const done = (await (
      await act(b.worktree_id as string, { op: 'merge', acknowledge_overlap: true })
    ).json()) as WorktreeActionResult;
    expect(done.card.status).toBe('merged');
    expect(fx.checkpoints.length).toBe(before + 1);
    expect(await readFile(join(plain, 'src', 'app.txt'), 'utf8')).toBe('bravo app\n');
    expect(await readFile(join(plain, 'added.txt'), 'utf8')).toBe('added\n');
  });

  it('discard asks first when there are changes, and removes the copy', async () => {
    const { plain, b } = await startPlain();
    await writeFile(join(b.folder, 'added.txt'), 'added\n');
    fx.runs.set('run_bravo2', 'completed');
    expect((await act(b.worktree_id as string, { op: 'discard' })).status).toBe(409);
    expect((await act(b.worktree_id as string, { op: 'discard', confirm_unmerged: true })).status).toBe(200);
    await expect(stat(b.folder)).rejects.toThrow();
    await expect(stat(join(plain, 'notes.txt'))).resolves.toBeTruthy();
  });

  it('a copy never takes secret files', async () => {
    const plain = await fx.plain();
    await writeFile(join(plain, '.env'), 'KEY=secret\n');
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1', { projectDir: plain }));
    const b = await fx.service.acquire(req('run_bravo2', { projectDir: plain }));
    await expect(stat(join(b.folder, '.env'))).rejects.toThrow();
  });
});

describe('clean-up on the daily pass', { timeout: 90_000 }, () => {
  const DAY = 86_400_000;

  it('merged and kept folders go after the period; nothing with unmerged work is removed', async () => {
    let now = Date.parse('2026-11-23T00:00:00Z');
    const f = await fixture({ deps: { now: () => now, tidyAfterDays: 7 } });
    try {
      const mk = async (id: string) => {
        f.runs.set(id, 'live');
        return f.service.acquire({ runId: id, engine: 'builtin', model: null, projectDir: f.work, slug: id });
      };
      await mk('run_hold01');
      const merged = await mk('run_merge1');
      const kept = await mk('run_keep01');
      const unmerged = await mk('run_open01');
      await writeFile(join(merged.folder, 'm.txt'), 'm\n');
      await writeFile(join(kept.folder, 'k.txt'), 'k\n');
      await writeFile(join(unmerged.folder, 'u.txt'), 'u\n');
      for (const id of ['run_merge1', 'run_keep01', 'run_open01']) f.runs.set(id, 'completed');
      await f.service.act(merged.worktree_id as string, { op: 'merge' });
      await f.service.act(kept.worktree_id as string, { op: 'keep' });
      await f.service.card(unmerged.worktree_id as string);

      // Too early: nothing moves.
      expect(await f.service.tidy()).toMatchObject({ removed: 0 });
      now += 8 * DAY;
      const done = await f.service.tidy();
      expect(done.removed).toBe(2);
      await expect(stat(merged.folder)).rejects.toThrow();
      await expect(stat(kept.folder)).rejects.toThrow();
      // The kept branch stays (its work is only there); the merged one is deleted; the unmerged run is untouched.
      const branches = sh(f.work, 'branch', '--list', 'ancile/*');
      expect(branches).toMatch(/keep01/);
      expect(branches).toMatch(/open01/);
      expect(branches).not.toMatch(/merge1/);
      await expect(stat(unmerged.folder)).resolves.toBeTruthy();
    } finally {
      await f.cleanup();
    }
  });

  it('a kept run with changes still in its folder is not tidied', async () => {
    let now = Date.parse('2026-11-23T00:00:00Z');
    const f = await fixture({ deps: { now: () => now, tidyAfterDays: 1 } });
    try {
      f.runs.set('run_hold01', 'live');
      f.runs.set('run_keep01', 'live');
      await f.service.acquire({ runId: 'run_hold01', engine: 'builtin', model: null, projectDir: f.work });
      const k = await f.service.acquire({
        runId: 'run_keep01',
        engine: 'builtin',
        model: null,
        projectDir: f.work,
      });
      await writeFile(join(k.folder, 'k.txt'), 'k\n');
      f.runs.set('run_keep01', 'completed');
      await f.service.act(k.worktree_id as string, { op: 'keep' });
      await writeFile(join(k.folder, 'later.txt'), 'edited after keeping\n');
      now += 3 * DAY;
      expect((await f.service.tidy()).removed).toBe(0);
      await expect(stat(join(k.folder, 'later.txt'))).resolves.toBeTruthy();
    } finally {
      await f.cleanup();
    }
  });
});

describe('edges', { timeout: 90_000 }, () => {
  it('a project with submodules says they are not set up in the separate folder', async () => {
    await fx.commit(
      '.gitmodules',
      '[submodule "vendor/x"]\n\tpath = vendor/x\n\turl = ./x\n',
      'a submodule list',
    );
    const b = await second();
    expect((await card(b.worktree_id as string)).notes.join(' ')).toMatch(/submodules/i);
  });

  it('a folder that vanished (a drive taken away) does not lose the branch: merge and discard still work', async () => {
    const b = await second();
    await writeFile(join(b.folder, 'x.txt'), 'x\n');
    fx.runs.set('run_bravo2', 'completed');
    const c = await card(b.worktree_id as string);
    await rm(b.folder, { recursive: true, force: true });
    const res = (await (await act(b.worktree_id as string, { op: 'merge' })).json()) as WorktreeActionResult;
    expect(res.card.status).toBe('merged');
    expect(await fx.read('x.txt')).toBe('x\n');
    const gone = (await (
      await act(b.worktree_id as string, { op: 'discard' })
    ).json()) as WorktreeActionResult;
    expect(gone.card.status).toBe('discarded');
    expect(sh(fx.work, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
    expect(c.branch).toMatch(/bravo2/);
  });

  it.runIf(process.platform === 'win32')('the same folder in other capitals is the same folder', async () => {
    fx.runs.set('run_alpha1', 'live');
    fx.runs.set('run_bravo2', 'live');
    await fx.service.acquire(req('run_alpha1'));
    const b = await fx.service.acquire(req('run_bravo2', { projectDir: fx.work.toUpperCase() }));
    expect(b.mode).toBe('worktree');
  });
});
