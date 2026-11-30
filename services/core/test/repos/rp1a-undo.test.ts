/**
 * RP1a item 3: undo the last commit. Only the top commit not yet pushed; its message goes back to the
 * composer and its changes stay in the folder. Real git, a bare temporary remote.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { UndoCommitInfo } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Fixture, fixture, post, sh } from './rp1a-helpers';

let fx: Fixture;
beforeEach(async () => {
  fx = await fixture();
  await fx.add();
  await fx.repos.act(fx.id, { op: 'push' });
});
afterEach(() => fx.cleanup());

const info = async () =>
  (await (await fx.app().request(`/repos/${fx.id}/undo-commit`)).json()) as UndoCommitInfo;
const act = (body: unknown) => fx.app().request(`/repos/${fx.id}/actions`, post(body));
const MESSAGE = 'feat: add the parser\n\nIt reads the header first.\nThen the rows.';

describe('undo the last commit', { timeout: 60_000 }, () => {
  it('undoes the top commit that is not pushed: message back, changes stay in the folder', async () => {
    await fx.commit('parser.ts', 'export const parse = () => 1;\n', MESSAGE);
    expect(await info()).toMatchObject({ available: true, subject: 'feat: add the parser' });
    const before = sh(fx.work, 'rev-parse', 'HEAD~1').trim();

    const res = await act({ op: 'undo_commit' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      undone: { sha: string; subject: string; message: string };
    };
    expect(body.undone.message).toBe(MESSAGE);
    expect(body.undone.subject).toBe('feat: add the parser');

    // HEAD went back one commit; the file is still there, as a change you can commit again.
    expect(sh(fx.work, 'rev-parse', 'HEAD').trim()).toBe(before);
    expect(await readFile(join(fx.work, 'parser.ts'), 'utf8')).toContain('parse');
    const s = await fx.repos.status(fx.id);
    expect(s.files).toEqual([{ path: 'parser.ts', staged: '?', unstaged: '?' }]);
    expect(s.ahead).toBe(0);
    // The undone commit is not lost: git still has it.
    expect(sh(fx.work, 'cat-file', '-t', body.undone.sha).trim()).toBe('commit');
  });

  it('only the top commit: a second undo takes the one below, never a pushed one', async () => {
    await fx.commit('a.ts', 'a\n', 'one');
    await fx.commit('b.ts', 'b\n', 'two');
    expect((await act({ op: 'undo_commit' })).status).toBe(200);
    expect(await info()).toMatchObject({ available: true, subject: 'one' });
    expect((await act({ op: 'undo_commit' })).status).toBe(200);
    // Now the top commit is the pushed one.
    const pushed = await info();
    expect(pushed.available).toBe(false);
    expect(pushed.reason).toMatch(/pushed/i);
    const refused = await act({ op: 'undo_commit' });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('repo.undo_unavailable');
    expect(sh(fx.work, 'log', '-1', '--format=%s').trim()).toBe('feat: first');
  });

  it('a branch with no upstream counts as unpushed until a remote has the commit', async () => {
    sh(fx.work, 'switch', '-q', '-c', 'topic');
    await fx.commit('t.ts', 't\n', 'topic work');
    expect(await info()).toMatchObject({ available: true, subject: 'topic work' });
    sh(fx.work, 'push', '-q', 'origin', 'topic');
    expect((await info()).available).toBe(false);
  });

  it('is not offered in the middle of a merge, on a detached head, on a merge commit, or on the first commit', async () => {
    // First commit of a repository: nothing to go back to.
    const solo = join(fx.dir, 'solo');
    sh(fx.dir, 'init', '-q', '-b', 'main', solo);
    await fx.write('../solo/x.txt', 'x\n');
    sh(solo, 'add', '.');
    sh(solo, 'commit', '-q', '-m', 'the very first');
    const soloId = (await fx.repos.add(solo)).id;
    expect(await fx.repos.undoInfo(soloId)).toMatchObject({
      available: false,
      reason: expect.stringMatching(/first commit/i),
    });

    sh(fx.work, 'switch', '-q', '-c', 'side');
    await fx.commit('s.ts', 's\n', 'side');
    sh(fx.work, 'switch', '-q', 'main');
    await fx.commit('m.ts', 'm\n', 'main');
    await fx.repos.act(fx.id, { op: 'merge', branch: 'side' });
    // A clean merge commit on top, unpushed: refused, with a reason.
    const merge = await info();
    expect(merge.available).toBe(false);
    expect(merge.reason).toMatch(/merge commit/i);

    sh(fx.work, 'checkout', '-q', '--detach');
    expect((await info()).reason).toMatch(/branch/i);
  });

  it('is refused while a merge is stopped on conflicts', async () => {
    await fx.commit('a.txt', 'base\n', 'base');
    sh(fx.work, 'switch', '-q', '-c', 'side');
    await fx.commit('a.txt', 'side\n', 'side');
    sh(fx.work, 'switch', '-q', 'main');
    await fx.commit('a.txt', 'main\n', 'main');
    await fx.repos.act(fx.id, { op: 'merge', branch: 'side' });
    const i = await info();
    expect(i.available).toBe(false);
    expect(i.reason).toMatch(/merge/i);
    expect((await act({ op: 'undo_commit' })).status).toBe(409);
  });

  it('puts back the message without the Ancile trailers, so they are not carried to a commit they were not made for', async () => {
    await fx.write('agent.ts', 'x\n');
    sh(fx.work, 'add', '.');
    sh(
      fx.work,
      'commit',
      '-q',
      '-m',
      'fix: thing\n\nWhy.\n\nAncile-Author: agent:run_abc123\nAncile-Run: run_abc123',
    );
    const body = (await (await act({ op: 'undo_commit' })).json()) as { undone: { message: string } };
    expect(body.undone.message).toBe('fix: thing\n\nWhy.');
  });
});
