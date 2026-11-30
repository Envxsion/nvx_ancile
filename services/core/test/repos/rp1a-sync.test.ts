/**
 * RP1a item 1: one Sync button that shows the single next action. Real git, a bare temporary remote,
 * through the route the Cockpit uses.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RepoService } from '../../src/repos/service';
import { MemorySettings } from '../../src/settings';
import { type Fixture, fixture, post, sh } from './rp1a-helpers';

let fx: Fixture;
let settings: MemorySettings;
beforeEach(async () => {
  settings = new MemorySettings();
  fx = await fixture({ settings });
  await fx.add();
});
afterEach(() => fx.cleanup());

type Sync = {
  action: 'fetch' | 'pull' | 'push' | 'publish' | 'none';
  label: string;
  detail: string;
  ahead: number;
  behind: number;
  merge_pull: boolean;
  disabled_reason: string | null;
  force: { available: boolean; reason: string | null };
};

const syncOf = async () => (await (await fx.app().request(`/repos/${fx.id}/sync`)).json()) as Sync;
const act = (body: unknown) => fx.app().request(`/repos/${fx.id}/actions`, post(body));

describe('Sync shows one next action', { timeout: 60_000 }, () => {
  it('walks publish, fetch, pull, push, and a diverged branch shows Pull, never a chained pull then push', async () => {
    // A branch with no upstream is published, not pushed.
    let s = await syncOf();
    expect(s).toMatchObject({ action: 'publish', label: 'Publish branch' });
    expect((await act({ op: 'sync' })).status).toBe(200);
    s = await syncOf();
    expect(s).toMatchObject({ action: 'fetch', ahead: 0, behind: 0 });
    expect(sh(fx.remote, 'rev-parse', 'main').trim()).toBe(sh(fx.work, 'rev-parse', 'HEAD').trim());

    // Someone else pushes: after a fetch we are behind, and the button says Pull.
    const other = await fx.other();
    await other.commit('theirs.txt', 'theirs\n', 'theirs');
    other.push();
    expect((await act({ op: 'sync' })).status).toBe(200); // the fetch
    s = await syncOf();
    expect(s).toMatchObject({ action: 'pull', behind: 1, ahead: 0, merge_pull: false });
    expect(s.detail).toMatch(/1 commit/);
    expect((await act({ op: 'sync' })).status).toBe(200); // the pull (fast-forward)
    s = await syncOf();
    expect(s.action).toBe('fetch');

    // A local commit: Push.
    await fx.commit('mine.txt', 'mine\n', 'mine');
    s = await syncOf();
    expect(s).toMatchObject({ action: 'push', ahead: 1, behind: 0 });

    // Now both sides move: diverged. It shows Pull, and one click does the pull only.
    await other.commit('theirs2.txt', 'theirs2\n', 'theirs2');
    other.push();
    sh(fx.work, 'fetch', '-q');
    s = await syncOf();
    expect(s).toMatchObject({ action: 'pull', ahead: 1, behind: 1, merge_pull: true });
    const remoteBefore = sh(fx.remote, 'rev-parse', 'main').trim();
    expect((await act({ op: 'sync' })).status).toBe(200);
    // The pull brought their commit in as a merge and did not push anything.
    expect(sh(fx.remote, 'rev-parse', 'main').trim()).toBe(remoteBefore);
    s = await syncOf();
    expect(s).toMatchObject({ action: 'push', behind: 0 });
    expect(s.ahead).toBeGreaterThanOrEqual(1);
  });

  it('says nothing to do with no remote or a detached head', async () => {
    sh(fx.work, 'remote', 'remove', 'origin');
    expect(await syncOf()).toMatchObject({
      action: 'none',
      disabled_reason: expect.stringMatching(/no remote/i),
    });
    const refused = await act({ op: 'sync' });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('repo.sync_nothing');

    sh(fx.work, 'remote', 'add', 'origin', fx.remote);
    sh(fx.work, 'checkout', '-q', '--detach');
    expect(await syncOf()).toMatchObject({
      action: 'none',
      disabled_reason: expect.stringMatching(/branch/i),
    });
  });
});

describe('force push is offered only when Ancile rewrote the branch', { timeout: 60_000 }, () => {
  const diverge = async () => {
    await fx.repos.act(fx.id, { op: 'push' });
    const other = await fx.other();
    await other.commit('theirs.txt', 'theirs\n', 'theirs');
    other.push();
    await fx.commit('mine.txt', 'mine\n', 'mine');
    sh(fx.work, 'fetch', '-q');
  };

  it('is not offered on a diverged branch Ancile never rewrote, and the action refuses', async () => {
    await diverge();
    const s = await syncOf();
    expect(s.action).toBe('pull');
    expect(s.force.available).toBe(false);
    const res = await act({ op: 'force_push' });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('repo.force_not_offered');
    // The agent's tool is held to the same rule.
    await expect(fx.repos.forcePushWithLease(fx.id)).rejects.toMatchObject({
      code: 'repo.force_not_offered',
    });
  });

  it('is offered once Ancile records a rewrite, works with a lease, and the record clears after the push', async () => {
    await diverge();
    await fx.repos.recordRewrite(fx.id, 'main', 'rebase');
    const s = await syncOf();
    expect(s.action).toBe('pull'); // the primary action stays Pull
    expect(s.force).toMatchObject({ available: true });
    expect((await act({ op: 'force_push' })).status).toBe(200);
    expect(sh(fx.remote, 'rev-parse', 'main').trim()).toBe(sh(fx.work, 'rev-parse', 'HEAD').trim());
    expect((await syncOf()).force.available).toBe(false);
  });

  it('keeps the record across a restart', async () => {
    await diverge();
    await fx.repos.recordRewrite(fx.id, 'main', 'squash');
    const again = new RepoService({ settings, pollMs: 0 });
    await again.load();
    expect((await again.syncOf(fx.id)).force.available).toBe(true);
  });
});
