/**
 * RP1bc item 2 (Core side): ghost commits. An agent's Undo checkpoints (LB5) whose changes are still not
 * committed, and any other uncommitted change, are listed above HEAD; a commit or a reverted file takes them away.
 * A real UndoService over real folders, and real git.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { GhostCommits } from '@nvx/contracts';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { errorHandler } from '../../src/obs/errors';
import { GhCliClient, type Runner } from '../../src/repos/github';
import { repoRoutes } from '../../src/repos/routes';
import { RepoService } from '../../src/repos/service';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';
import { undoGhostSource } from '../../src/wiring/rp1bc';
import { type Harness, harness } from '../undo/harness';

let h: Harness;
let repos: RepoService;
let id: string;
const git = (...args: string[]) =>
  execFileSync('git', args, {
    cwd: h.folder,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'T',
      GIT_AUTHOR_EMAIL: 't@example.com',
      GIT_COMMITTER_NAME: 'T',
      GIT_COMMITTER_EMAIL: 't@example.com',
    },
  });

beforeEach(async () => {
  h = harness();
  execFileSync('git', ['init', '-q', '-b', 'main', h.folder]);
  git('config', 'core.autocrlf', 'false');
  h.put('a.txt', 'one\n');
  h.put('b.txt', 'two\n');
  h.put('gone.txt', 'bye\n');
  git('add', '.');
  git('commit', '-q', '-m', 'first');
  repos = new RepoService({ settings: new MemorySettings(), pollMs: 0 });
  repos.extras.ghosts = undoGhostSource(h.svc);
  id = (await repos.add(h.folder)).id;
});
afterEach(() => h.cleanup());

const ghosts = async (): Promise<GhostCommits> => {
  const a = new Hono<AppEnv>();
  a.onError(errorHandler);
  const fakeRun: Runner = async () => ({ code: 127, stdout: '', stderr: '', truncated: false });
  a.route(
    '/',
    repoRoutes({
      repos,
      github: new GhCliClient(fakeRun),
      secrets: new MemorySecretStore(new SecretBox(Buffer.alloc(32, 7).toString('base64'))),
      run: fakeRun,
    }),
  );
  const res = await a.request(`/repos/${id}/ghosts`);
  expect(res.status).toBe(200);
  return (await res.json()) as GhostCommits;
};

describe('ghost commits', { timeout: 60_000 }, () => {
  it('shows nothing when the folder is clean', async () => {
    const g = await ghosts();
    expect(g.items).toEqual([]);
    expect(g.head).toBe(git('rev-parse', 'HEAD').trim());
  });

  it("shows an agent's uncommitted work as a ghost of its run, with the files it holds", async () => {
    await h.step('run_abc123', 'call_1', () => h.put('a.txt', 'one\nchanged by the agent\n'));
    await h.step('run_abc123', 'call_2', () => {
      h.put('new.txt', 'brand new\n');
      h.del('gone.txt');
    });
    const g = await ghosts();
    expect(g.items).toHaveLength(1);
    const ghost = g.items[0];
    expect(ghost).toMatchObject({
      kind: 'checkpoint',
      run: 'run_abc123',
      engine: 'builtin',
      steps: 2,
      files_total: 3,
    });
    expect(ghost?.files).toEqual(
      expect.arrayContaining([
        { path: 'a.txt', change: 'changed' },
        { path: 'new.txt', change: 'added' },
        { path: 'gone.txt', change: 'deleted' },
      ]),
    );
    expect(Date.parse(ghost?.at ?? '')).not.toBeNaN();
  });

  it('goes away when the work is committed, and when a file is put back by hand', async () => {
    await h.step('run_abc123', 'call_1', () => {
      h.put('a.txt', 'agent\n');
      h.put('b.txt', 'agent too\n');
    });
    expect((await ghosts()).items).toHaveLength(1);
    // The person puts one file back: the ghost holds the other.
    h.put('b.txt', 'two\n');
    const half = await ghosts();
    expect(half.items[0]?.files).toEqual([{ path: 'a.txt', change: 'changed' }]);
    // The person commits: nothing is left above HEAD.
    git('commit', '-q', '-a', '-m', 'take the agent work');
    expect((await ghosts()).items).toEqual([]);
  });

  it("keeps your own changes apart from an agent's, in a ghost of their own", async () => {
    await h.step('run_abc123', 'call_1', () => h.put('a.txt', 'agent\n'));
    h.put('b.txt', 'by hand\n');
    h.put('notes.md', 'untracked\n');
    const g = await ghosts();
    expect(g.items.map((x) => x.kind)).toEqual(['checkpoint', 'work']);
    expect(g.items[0]?.files).toEqual([{ path: 'a.txt', change: 'changed' }]);
    const work = g.items[1];
    expect(work).toMatchObject({ run: null, engine: null, model: null, steps: 0, files_total: 2 });
    expect(work?.files).toEqual(
      expect.arrayContaining([
        { path: 'b.txt', change: 'changed' },
        { path: 'notes.md', change: 'added' },
      ]),
    );
  });

  it('puts a file two runs touched with the later run, once', async () => {
    await h.step('run_first1', 'call_1', () => h.put('a.txt', 'first\n'));
    await h.step('run_second', 'call_1', () => h.put('a.txt', 'second\n'));
    const g = await ghosts();
    expect(g.items).toHaveLength(1);
    expect(g.items[0]).toMatchObject({ run: 'run_second' });
  });

  it('with no Undo service, still shows the uncommitted changes as one ghost', async () => {
    repos.extras.ghosts = null;
    h.put('a.txt', 'by hand\n');
    const g = await ghosts();
    expect(g.items).toHaveLength(1);
    expect(g.items[0]).toMatchObject({ kind: 'work', run: null });
  });

  it('never fails because Undo does: a broken source leaves the plain ghost', async () => {
    repos.extras.ghosts = {
      runs: async () => {
        throw new Error('the store is gone');
      },
    };
    h.put('a.txt', 'by hand\n');
    expect((await ghosts()).items.map((x) => x.kind)).toEqual(['work']);
  });

  it('caps the files a ghost lists and says how many there are', async () => {
    await h.step('run_abc123', 'call_1', () => {
      for (let i = 0; i < 40; i++) h.put(`gen/f${String(i).padStart(2, '0')}.txt`, `${i}\n`);
    });
    const g = await ghosts();
    expect(g.items[0]?.files.length).toBe(20);
    expect(g.items[0]?.files_total).toBe(40);
  });

  it('does not make an Undo store for a repository no run has touched', async () => {
    h.put('a.txt', 'by hand\n');
    await ghosts();
    const undoRoot = join(h.root, 'data', 'undo');
    const made = (() => {
      try {
        return readdirSync(undoRoot);
      } catch {
        return [];
      }
    })();
    expect(made).toEqual([]);
  });
});
