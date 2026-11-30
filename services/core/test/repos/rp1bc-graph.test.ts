/**
 * RP1bc item 1 (Core side): the branch tree's data. Ranges of the history in git's topological order with each
 * commit's parents and the branches, remote heads and tags that point at it; one commit's files. Real git in
 * temporary folders.
 */
import { execFileSync } from 'node:child_process';
import type { CommitDetail, GraphPage } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Fixture, fixture, sh } from './rp1a-helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await fixture();
  await fx.add();
});
afterEach(() => fx.cleanup());

const graph = async (q = '') => {
  const res = await fx.app().request(`/repos/${fx.id}/graph${q}`);
  return { status: res.status, body: (await res.json()) as GraphPage & { error?: { code: string } } };
};

/** main: first, a, b; side: s1, s2 branched from a; side merged into main; a tag; pushed so origin/main exists. */
async function forked() {
  await fx.commit('a.txt', 'a\n', 'add a');
  sh(fx.work, 'switch', '-q', '-c', 'side');
  await fx.commit('s1.txt', 's1\n', 'side one');
  await fx.commit('s2.txt', 's2\n', 'side two');
  sh(fx.work, 'switch', '-q', 'main');
  await fx.commit('b.txt', 'b\n', 'add b');
  sh(fx.work, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side');
  sh(fx.work, 'tag', 'v1');
  sh(fx.work, 'push', '-q', 'origin', 'main');
}

describe('the tree as data', { timeout: 60_000 }, () => {
  it('lists commits children first, with their parents and what points at them', async () => {
    await forked();
    const { status, body } = await graph();
    expect(status).toBe(200);
    // first, a, s1, s2, b, merge
    expect(body.total).toBe(6);
    expect(body.next).toBeNull();
    const subjects = body.commits.map((c) => c.subject);
    expect(subjects[0]).toBe('merge side');
    // A parent always comes after its children.
    const at = new Map(body.commits.map((c, i) => [c.sha, i]));
    for (const c of body.commits)
      for (const p of c.parents) expect(at.get(p) as number).toBeGreaterThan(at.get(c.sha) as number);
    const merge = body.commits[0];
    expect(merge?.parents).toHaveLength(2);
    // main is current and sits on the merge with its remote head and the tag.
    expect(merge?.refs).toEqual(
      expect.arrayContaining([
        { name: 'main', kind: 'branch', current: true },
        { name: 'origin/main', kind: 'remote' },
        { name: 'v1', kind: 'tag' },
      ]),
    );
    const sideTip = body.commits.find((c) => c.subject === 'side two');
    expect(sideTip?.refs).toEqual([{ name: 'side', kind: 'branch' }]);
    expect(body.head).toBe(merge?.sha);
    expect(body.detached).toBe(false);
    // Nothing was written to the folder.
    expect(sh(fx.work, 'status', '--porcelain').trim()).toBe('');
  });

  it('answers in ranges: only what was asked for, and says where the next one starts', async () => {
    await forked();
    const first = await graph('?limit=2');
    expect(first.body.commits).toHaveLength(2);
    expect(first.body.next).toBe(2);
    expect(first.body.total).toBe(6);
    const second = await graph(`?skip=2&limit=2&tip=${encodeURIComponent(first.body.tip)}`);
    expect(second.status).toBe(200);
    expect(second.body.total).toBeNull();
    expect(second.body.next).toBe(4);
    const rest = await graph(`?skip=4&limit=10&tip=${encodeURIComponent(first.body.tip)}`);
    expect(rest.body.commits).toHaveLength(2);
    expect(rest.body.next).toBeNull();
    const all = await graph('?limit=500');
    expect([...first.body.commits, ...second.body.commits, ...rest.body.commits].map((c) => c.sha)).toEqual(
      all.body.commits.map((c) => c.sha),
    );
  });

  it('refuses a later range when the branches moved since the first, so a page is never cut from two histories', async () => {
    await forked();
    const first = await graph('?limit=2');
    await fx.commit('c.txt', 'c\n', 'add c');
    const second = await graph(`?skip=2&limit=2&tip=${encodeURIComponent(first.body.tip)}`);
    expect(second.status).toBe(409);
    expect(second.body.error?.code).toBe('repo.graph_changed');
    // Without the fingerprint, or from the start, it just answers.
    expect((await graph('?skip=0&limit=2')).status).toBe(200);
  });

  it('marks a detached HEAD', async () => {
    await forked();
    const head = sh(fx.work, 'rev-parse', 'HEAD~1').trim();
    sh(fx.work, 'checkout', '-q', '--detach', head);
    const { body } = await graph();
    expect(body.detached).toBe(true);
    expect(body.head).toBe(head);
    const at = body.commits.find((c) => c.sha === head);
    expect(at?.refs).toEqual(expect.arrayContaining([{ name: 'HEAD', kind: 'head' }]));
    // The tip of main is still on the tree and is not marked current.
    expect(body.commits[0]?.refs.find((r) => r.name === 'main')).toEqual({ name: 'main', kind: 'branch' });
  });

  it('reads a huge history by range without reading all of it', async () => {
    // 3000 commits made at once with fast-import, so the test stays quick.
    const lines: string[] = [];
    for (let i = 1; i <= 3000; i++) {
      lines.push(
        'commit refs/heads/big',
        `committer T <t@example.com> ${1_700_000_000 + i} +0000`,
        'data 9',
        `commit ${String(i).padStart(2, '0')}`.slice(0, 9).padEnd(9, ' '),
        'M 100644 inline f.txt',
        'data 2',
        `${i % 10}\n`.slice(0, 2),
        '',
      );
    }
    execFileSync('git', ['fast-import', '--quiet'], { cwd: fx.work, input: `${lines.join('\n')}\n` });
    const first = await graph('?limit=200');
    expect(first.status).toBe(200);
    expect(first.body.commits).toHaveLength(200);
    expect(first.body.total).toBe(3000 + 1);
    expect(first.body.next).toBe(200);
    const far = await graph(`?skip=2900&limit=500&tip=${encodeURIComponent(first.body.tip)}`);
    expect(far.body.commits).toHaveLength(101);
    expect(far.body.next).toBeNull();
    // The limit is capped: asking for everything gets one range.
    expect((await graph('?limit=100000')).body.commits.length).toBeLessThanOrEqual(500);
  });

  it('is an empty tree for a repository with no commits', async () => {
    const empty = await fixture();
    try {
      execFileSync('git', ['update-ref', '-d', 'refs/heads/main'], { cwd: empty.work });
      const id = await empty.add();
      const res = await empty.app().request(`/repos/${id}/graph`);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ commits: [], next: null, total: 0, head: null });
    } finally {
      await empty.cleanup();
    }
  });

  it('carries who made a commit, from its trailers', async () => {
    await fx.write('z.txt', 'z\n');
    sh(fx.work, 'add', '.');
    sh(
      fx.work,
      'commit',
      '-q',
      '-m',
      'agent work\n\nAncile-Author: agent:run_abc123\nAncile-Run: run_abc123',
    );
    const { body } = await graph();
    expect(body.commits[0]?.authorship).toMatchObject({ author: 'agent:run_abc123', run: 'run_abc123' });
    expect(body.commits[1]?.authorship ?? null).toBeNull();
  });
});

describe('one commit', { timeout: 60_000 }, () => {
  it('lists its message, parents and the files it changed', async () => {
    await fx.commit('src/x.ts', 'one\ntwo\n', 'feat: add x\n\nThe longer reason.');
    const sha = sh(fx.work, 'rev-parse', 'HEAD').trim();
    const res = await fx.app().request(`/repos/${fx.id}/commits/${sha}`);
    expect(res.status).toBe(200);
    const d = (await res.json()) as CommitDetail;
    expect(d).toMatchObject({ sha, subject: 'feat: add x', body: 'The longer reason.', truncated: false });
    expect(d.parents).toHaveLength(1);
    expect(d.files).toEqual([{ path: 'src/x.ts', status: 'A', additions: 2, deletions: 0 }]);
  });

  it('lists the files of a merge against its first parent, and refuses what is not a commit', async () => {
    await forked();
    const merge = sh(fx.work, 'rev-parse', 'HEAD').trim();
    const d = (await (await fx.app().request(`/repos/${fx.id}/commits/${merge}`)).json()) as CommitDetail;
    expect(d.parents).toHaveLength(2);
    expect(d.files.map((f) => f.path).sort()).toEqual(['s1.txt', 's2.txt']);
    const missing = await fx.app().request(`/repos/${fx.id}/commits/${'0'.repeat(40)}`);
    expect(missing.status).toBe(404);
    const bad = await fx.app().request(`/repos/${fx.id}/commits/--output=x`);
    expect(bad.status).toBe(400);
  });
});
